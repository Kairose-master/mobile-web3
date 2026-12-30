/**
 * BeanBrew Points: a fictional cafe loyalty program that implements `PartnerValueApp`.
 *
 * State is kept in memory so the integration contract stays easy to read. A real issuer would back each method with
 * a database transaction: check the idempotency key, change the balance and store the result atomically.
 *
 * Inside this monorepo we import the built package by path. In your own project, import "@mobile-web3/app2app".
 */
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { OKRW_DECIMALS, ONE_OKRW_WEI } from "../../packages/app2app/dist/index.js";
import type {
  AppConversionTerms,
  ConversionQuote,
  InboundQuote,
  PartnerValueApp,
  ValueAppManifest,
  ValueBalance,
  ValueCredit,
  ValueHold,
} from "../../packages/app2app/dist/index.js";

const APP_ID = "app.beanbrew.points";
const SYMBOL = "BEAN";
const QUOTE_TTL_MS = 60_000;
const TX_HASH = /^0x[0-9a-fA-F]+$/;

interface Account {
  available: bigint;
  bonus: bigint;
  held: bigint;
}

export class BeanBrewPointsApp implements PartnerValueApp {
  readonly manifest: ValueAppManifest = {
    appId: APP_ID,
    displayName: "BeanBrew Points (fictional)",
    fictional: true, // The prototype's type and coordinator accept no other value.
    assetSymbol: SYMBOL,
    assetDecimals: 0,
    okrwDecimals: OKRW_DECIMALS,
    publicKeyPem: generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString(),
    capabilities: ["balance", "quote", "hold", "commit", "release", "credit"],
  };

  /** 1 OKRW -> 10 BEAN (+5% in-app bonus), and 10 BEAN -> 1 OKRW. OKRW amounts are in wei (18 decimals). */
  readonly terms: AppConversionTerms = {
    inboundRateNumerator: 10n,
    inboundRateDenominator: ONE_OKRW_WEI,
    outboundRateNumerator: ONE_OKRW_WEI,
    outboundRateDenominator: 10n,
    inboundBonusBps: 500,
    maxInboundPerTxOkrwMinor: 10_000n * ONE_OKRW_WEI,
    maxOutboundPerTxOkrwMinor: 5_000n * ONE_OKRW_WEI,
    appPoolAddress: `0x${"be".repeat(20)}`, // Placeholder, not a real pool.
  };

  private readonly accounts = new Map<string, Account>();
  private readonly quotes = new Map<string, ConversionQuote>();
  private readonly inboundQuotes = new Map<string, InboundQuote>();
  private readonly holds = new Map<string, ValueHold>();
  private readonly credits = new Map<string, ValueCredit>(); // By idempotency key.
  private readonly finalizeKeys = new Map<string, string>(); // Commit/release key -> holdId.

  constructor(initialBalances: Record<string, bigint> = {}) {
    for (const [userId, available] of Object.entries(initialBalances)) {
      this.accounts.set(userId, { available, bonus: 0n, held: 0n });
    }
  }

  async getBalance(userId: string): Promise<ValueBalance> {
    return { appId: APP_ID, userId, assetSymbol: SYMBOL, ...this.account(userId) };
  }

  // --- Outbound: points -> OKRW -------------------------------------------------------------------------------

  async getQuote(input: { userId: string; amountIn: bigint; now?: number }): Promise<ConversionQuote> {
    if (input.amountIn <= 0n) throw new Error("INVALID_AMOUNT");
    const { outboundRateNumerator, outboundRateDenominator, maxOutboundPerTxOkrwMinor } = this.terms;
    const amountOutOkrwMinor = (input.amountIn * outboundRateNumerator) / outboundRateDenominator;
    if (amountOutOkrwMinor <= 0n) throw new Error("AMOUNT_TOO_SMALL");
    if (amountOutOkrwMinor > maxOutboundPerTxOkrwMinor) throw new Error("OUTBOUND_CAP_EXCEEDED");

    const issuedAt = input.now ?? Date.now();
    const quote: ConversionQuote = {
      quoteId: `bean-out-${randomUUID()}`,
      appId: APP_ID,
      userId: input.userId,
      assetSymbol: SYMBOL,
      amountIn: input.amountIn,
      targetAsset: "OKRW",
      rateNumerator: outboundRateNumerator,
      rateDenominator: outboundRateDenominator,
      amountOutOkrwMinor,
      issuedAt,
      expiresAt: issuedAt + QUOTE_TTL_MS,
    };
    this.quotes.set(quote.quoteId, quote);
    return { ...quote };
  }

  /** Optional in the interface, but `ConversionCoordinator` refuses to convert without it. */
  async getQuoteById(quoteId: string): Promise<ConversionQuote | undefined> {
    const quote = this.quotes.get(quoteId);
    return quote && { ...quote };
  }

  /** Debit, step 1: reserve the points. Only `available` is convertible; `bonus` never is. */
  async hold(input: { quoteId: string; idempotencyKey: string; now?: number }): Promise<ValueHold> {
    requireKey(input.idempotencyKey);
    for (const prior of this.holds.values()) {
      if (prior.idempotencyKey === input.idempotencyKey) {
        if (prior.quoteId !== input.quoteId) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
        return { ...prior };
      }
      if (prior.quoteId === input.quoteId) throw new Error("QUOTE_ALREADY_HELD");
    }

    const now = input.now ?? Date.now();
    const quote = usable(this.quotes.get(input.quoteId), now);
    const account = this.account(quote.userId);
    if (account.available < quote.amountIn) throw new Error("INSUFFICIENT_BALANCE");

    account.available -= quote.amountIn;
    account.held += quote.amountIn;
    const hold: ValueHold = {
      holdId: `hold-${randomUUID()}`,
      quoteId: quote.quoteId,
      appId: APP_ID,
      userId: quote.userId,
      amountIn: quote.amountIn,
      amountOutOkrwMinor: quote.amountOutOkrwMinor,
      status: "held",
      idempotencyKey: input.idempotencyKey,
      createdAt: now,
    };
    this.holds.set(hold.holdId, hold);
    return { ...hold };
  }

  /** Debit, step 2: OKRW was settled, so the held points are spent for good. */
  async commit(input: { holdId: string; settlementTxHash: string; idempotencyKey: string; now?: number }): Promise<ValueHold> {
    if (!TX_HASH.test(input.settlementTxHash)) throw new Error("INVALID_SETTLEMENT_TX_HASH");
    return this.finalize(input, "committed");
  }

  /** Refund: OKRW was not settled, so the held points go back to the user. */
  async release(input: { holdId: string; reason: string; idempotencyKey: string; now?: number }): Promise<ValueHold> {
    if (!input.reason) throw new Error("RELEASE_REASON_REQUIRED");
    return this.finalize(input, "released");
  }

  // --- Inbound: OKRW -> points --------------------------------------------------------------------------------

  async getInboundQuote(input: { userId: string; amountInOkrwMinor: bigint; now?: number }): Promise<InboundQuote> {
    if (input.amountInOkrwMinor <= 0n) throw new Error("INVALID_AMOUNT");
    const { inboundRateNumerator, inboundRateDenominator, inboundBonusBps, maxInboundPerTxOkrwMinor, appPoolAddress } = this.terms;
    if (input.amountInOkrwMinor > maxInboundPerTxOkrwMinor) throw new Error("INBOUND_CAP_EXCEEDED");
    const baseAmountOut = (input.amountInOkrwMinor * inboundRateNumerator) / inboundRateDenominator;
    if (baseAmountOut <= 0n) throw new Error("AMOUNT_TOO_SMALL");
    const bonusAmountOut = (baseAmountOut * BigInt(inboundBonusBps)) / 10_000n;

    const issuedAt = input.now ?? Date.now();
    const quote: InboundQuote = {
      quoteId: `bean-in-${randomUUID()}`,
      direction: "inbound",
      appId: APP_ID,
      userId: input.userId,
      assetSymbol: SYMBOL,
      amountInOkrwMinor: input.amountInOkrwMinor,
      baseAmountOut,
      bonusAmountOut,
      totalAmountOut: baseAmountOut + bonusAmountOut,
      inboundBonusBps,
      rateNumerator: inboundRateNumerator,
      rateDenominator: inboundRateDenominator,
      appPoolAddress,
      issuedAt,
      expiresAt: issuedAt + QUOTE_TTL_MS,
    };
    this.inboundQuotes.set(quote.quoteId, quote);
    return { ...quote };
  }

  /** Optional in the interface, but `ConversionCoordinator` refuses to convert without it. */
  async getInboundQuoteById(quoteId: string): Promise<InboundQuote | undefined> {
    const quote = this.inboundQuotes.get(quoteId);
    return quote && { ...quote };
  }

  /**
   * Credit points after OKRW arrived in the app pool. This demo trusts the coordinator's `paymentTxHash`; a real
   * issuer must verify that payment on-chain (amount, pool, finality, not already used) before crediting.
   */
  async credit(input: { quoteId: string; paymentTxHash: string; idempotencyKey: string; now?: number }): Promise<ValueCredit> {
    requireKey(input.idempotencyKey);
    if (!TX_HASH.test(input.paymentTxHash)) throw new Error("INVALID_PAYMENT_TX_HASH");
    const prior = this.credits.get(input.idempotencyKey);
    if (prior) {
      if (prior.quoteId !== input.quoteId || prior.paymentTxHash !== input.paymentTxHash) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
      return { ...prior };
    }
    for (const other of this.credits.values()) {
      if (other.quoteId === input.quoteId) throw new Error("QUOTE_ALREADY_CREDITED");
    }

    const now = input.now ?? Date.now();
    const quote = usable(this.inboundQuotes.get(input.quoteId), now);
    const account = this.account(quote.userId);
    account.available += quote.baseAmountOut;
    account.bonus += quote.bonusAmountOut;
    const credit: ValueCredit = {
      creditId: `credit-${randomUUID()}`,
      quoteId: quote.quoteId,
      appId: APP_ID,
      userId: quote.userId,
      amountCredited: quote.totalAmountOut,
      paymentTxHash: input.paymentTxHash,
      idempotencyKey: input.idempotencyKey,
      status: "credited",
      createdAt: now,
    };
    this.credits.set(input.idempotencyKey, credit);
    return { ...credit };
  }

  /** Lets the coordinator find out what happened when a `credit` call times out, instead of guessing. */
  async getCreditStatus(idempotencyKey: string): Promise<{ status: "credited" | "not_found"; credit?: ValueCredit }> {
    const credit = this.credits.get(idempotencyKey);
    return credit ? { status: "credited", credit: { ...credit } } : { status: "not_found" };
  }

  // --- Internals ----------------------------------------------------------------------------------------------

  private account(userId: string): Account {
    let account = this.accounts.get(userId);
    if (!account) {
      account = { available: 0n, bonus: 0n, held: 0n };
      this.accounts.set(userId, account);
    }
    return account;
  }

  private finalize(input: { holdId: string; idempotencyKey: string; now?: number }, target: "committed" | "released"): ValueHold {
    requireKey(input.idempotencyKey);
    const hold = this.holds.get(input.holdId);
    if (!hold) throw new Error("HOLD_NOT_FOUND");
    const usedFor = this.finalizeKeys.get(input.idempotencyKey);
    if (usedFor !== undefined && usedFor !== hold.holdId) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
    if (hold.status === target) return { ...hold }; // Replay: nothing moves twice.
    if (hold.status !== "held") throw new Error(`HOLD_ALREADY_${hold.status.toUpperCase()}`);

    const account = this.account(hold.userId);
    account.held -= hold.amountIn;
    if (target === "released") account.available += hold.amountIn;
    hold.status = target;
    hold.finalizedAt = input.now ?? Date.now();
    this.finalizeKeys.set(input.idempotencyKey, hold.holdId);
    return { ...hold };
  }
}

function requireKey(idempotencyKey: string): void {
  if (!idempotencyKey) throw new Error("IDEMPOTENCY_KEY_REQUIRED");
}

function usable<Q extends { expiresAt: number }>(quote: Q | undefined, now: number): Q {
  if (!quote) throw new Error("QUOTE_NOT_FOUND");
  if (now > quote.expiresAt) throw new Error("QUOTE_EXPIRED");
  return quote;
}
