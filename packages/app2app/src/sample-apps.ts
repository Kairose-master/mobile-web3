import { generateKeyPairSync, randomUUID } from "node:crypto";
import { OKRW_DECIMALS, ONE_OKRW_WEI } from "./value-interface.js";
import type { AppConversionTerms, ConversionQuote, InboundQuote, ValueCredit, PartnerValueApp, ValueAppManifest, ValueBalance, ValueHold } from "./value-interface.js";

export interface SampleValueAppConfig {
  appId: string;
  displayName: string;
  assetSymbol: string;
  terms: AppConversionTerms;
  initialBalances: Record<string, bigint>;
  quoteTtlMs?: number;
}

const clone = <T>(h: T): T => ({ ...h });

/** Validates rates and enforces the no-arbitrage invariant (round-trip <= 1.0). */
export function validateConversionTerms(terms: AppConversionTerms): void {
  for (const k of ["inboundRateNumerator", "inboundRateDenominator", "outboundRateNumerator", "outboundRateDenominator"] as const) {
    if (typeof terms[k] !== "bigint" || terms[k] <= 0n) throw new Error(`INVALID_RATE_CONFIG: ${k} must be > 0`);
  }
  if (!Number.isInteger(terms.inboundBonusBps) || terms.inboundBonusBps < 0 || terms.inboundBonusBps > 5000)
    throw new Error("INVALID_BONUS_CONFIG: inboundBonusBps must be an integer in 0..5000");
  if (terms.inboundRateNumerator * terms.outboundRateNumerator > terms.inboundRateDenominator * terms.outboundRateDenominator)
    throw new Error("ARBITRAGE_RATE_CONFIG_REJECTED: round-trip rate exceeds 1.0");
}

/** In-memory fictional partner app implementing the App2App Value Interface. */
export class InMemoryValueApp implements PartnerValueApp {
  readonly manifest: ValueAppManifest;
  readonly terms: AppConversionTerms;
  private readonly inboundQuotes = new Map<string, InboundQuote>();
  private readonly credits = new Map<string, ValueCredit>();
  private readonly creditByQuote = new Map<string, string>();
  private nextCreditFailure?: string;
  private readonly balances = new Map<string, { available: bigint; bonus: bigint; held: bigint }>();
  private readonly quotes = new Map<string, ConversionQuote>();
  private readonly holds = new Map<string, ValueHold>();
  private readonly holdByKey = new Map<string, string>();
  private readonly holdByQuote = new Map<string, string>();
  private readonly finalizeKeys = new Map<string, string>();

  constructor(private readonly cfg: SampleValueAppConfig) {
    validateConversionTerms(cfg.terms);
    this.manifest = {
      appId: cfg.appId,
      displayName: cfg.displayName,
      fictional: true,
      assetSymbol: cfg.assetSymbol,
      assetDecimals: 0,
      okrwDecimals: OKRW_DECIMALS,
      publicKeyPem: generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString(),
      capabilities: ["balance", "quote", "hold", "commit", "release", "credit"],
    };
    this.terms = { ...cfg.terms };
    for (const [u, v] of Object.entries(cfg.initialBalances)) this.balances.set(u, { available: v, bonus: 0n, held: 0n });
  }

  private acct(userId: string) {
    let a = this.balances.get(userId);
    if (!a) { a = { available: 0n, bonus: 0n, held: 0n }; this.balances.set(userId, a); }
    return a;
  }

  async getBalance(userId: string): Promise<ValueBalance> {
    const a = this.acct(userId);
    return { appId: this.cfg.appId, userId, assetSymbol: this.cfg.assetSymbol, available: a.available, bonus: a.bonus, held: a.held };
  }

  async getQuote({ userId, amountIn, now }: { userId: string; amountIn: bigint; now?: number }): Promise<ConversionQuote> {
    if (typeof amountIn !== "bigint" || amountIn <= 0n) throw new Error("INVALID_AMOUNT");
    const t = now ?? Date.now();
    const out = (amountIn * this.terms.outboundRateNumerator) / this.terms.outboundRateDenominator;
    if (out > this.terms.maxOutboundPerTxOkrwMinor) throw new Error("OUTBOUND_CAP_EXCEEDED");
    const q: ConversionQuote = {
      quoteId: `q-${randomUUID()}`, appId: this.cfg.appId, userId, assetSymbol: this.cfg.assetSymbol, amountIn,
      targetAsset: "OKRW", rateNumerator: this.terms.outboundRateNumerator, rateDenominator: this.terms.outboundRateDenominator,
      amountOutOkrwMinor: out,
      issuedAt: t, expiresAt: t + (this.cfg.quoteTtlMs ?? 60_000),
    };
    this.quotes.set(q.quoteId, q);
    return { ...q };
  }

  async getQuoteById(quoteId: string): Promise<ConversionQuote | undefined> {
    const q = this.quotes.get(quoteId);
    return q ? { ...q } : undefined;
  }

  async getInboundQuote({ userId, amountInOkrwMinor, now }: { userId: string; amountInOkrwMinor: bigint; now?: number }): Promise<InboundQuote> {
    if (typeof amountInOkrwMinor !== "bigint" || amountInOkrwMinor <= 0n) throw new Error("INVALID_AMOUNT");
    if (amountInOkrwMinor > this.terms.maxInboundPerTxOkrwMinor) throw new Error("INBOUND_CAP_EXCEEDED");
    const tm = this.terms;
    const base = (amountInOkrwMinor * tm.inboundRateNumerator) / tm.inboundRateDenominator;
    if (base <= 0n) throw new Error("AMOUNT_TOO_SMALL");
    const bonus = (base * BigInt(tm.inboundBonusBps)) / 10_000n;
    const t = now ?? Date.now();
    const q: InboundQuote = {
      quoteId: `iq-${randomUUID()}`, direction: "inbound", appId: this.cfg.appId, userId, assetSymbol: this.cfg.assetSymbol,
      amountInOkrwMinor, baseAmountOut: base, bonusAmountOut: bonus, totalAmountOut: base + bonus, inboundBonusBps: tm.inboundBonusBps,
      rateNumerator: tm.inboundRateNumerator, rateDenominator: tm.inboundRateDenominator, appPoolAddress: tm.appPoolAddress,
      issuedAt: t, expiresAt: t + (this.cfg.quoteTtlMs ?? 60_000),
    };
    this.inboundQuotes.set(q.quoteId, q);
    return { ...q };
  }

  async getInboundQuoteById(quoteId: string): Promise<InboundQuote | undefined> {
    const q = this.inboundQuotes.get(quoteId);
    return q ? { ...q } : undefined;
  }

  /** Test/demo hook: the next credit() call fails with `reason` (after idempotent replay checks). */
  simulateNextCreditFailure(reason: string): void {
    this.nextCreditFailure = reason;
  }

  async credit({ quoteId, paymentTxHash, idempotencyKey, now }: { quoteId: string; paymentTxHash: string; idempotencyKey: string; now?: number }): Promise<ValueCredit> {
    if (!idempotencyKey) throw new Error("IDEMPOTENCY_KEY_REQUIRED");
    const prior = this.credits.get(idempotencyKey);
    if (prior) {
      if (prior.quoteId !== quoteId) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
      return { ...prior };
    }
    if (!/^0x[0-9a-fA-F]+$/.test(paymentTxHash)) throw new Error("INVALID_PAYMENT_TX_HASH");
    const q = this.inboundQuotes.get(quoteId);
    if (!q) throw new Error("QUOTE_NOT_FOUND");
    if (this.creditByQuote.has(quoteId)) throw new Error("QUOTE_ALREADY_CREDITED");
    const t = now ?? Date.now();
    if (t > q.expiresAt) throw new Error("QUOTE_EXPIRED");
    if (this.nextCreditFailure !== undefined) {
      const reason = this.nextCreditFailure;
      this.nextCreditFailure = undefined;
      throw new Error(reason);
    }
    const acct = this.acct(q.userId);
    acct.available += q.baseAmountOut; // convertible
    acct.bonus += q.bonusAmountOut; // non-convertible promotional
    const c: ValueCredit = {
      creditId: `c-${randomUUID()}`, quoteId, appId: q.appId, userId: q.userId, amountCredited: q.totalAmountOut,
      paymentTxHash, idempotencyKey, status: "credited", createdAt: t,
    };
    this.credits.set(idempotencyKey, c);
    this.creditByQuote.set(quoteId, idempotencyKey);
    return { ...c };
  }

  async getCreditStatus(idempotencyKey: string): Promise<{ status: "credited" | "not_found" | "failed" | "unknown"; credit?: ValueCredit }> {
    const c = this.credits.get(idempotencyKey);
    return c ? { status: "credited", credit: { ...c } } : { status: "not_found" };
  }

  /** In-app spend: draws from non-convertible bonus first, then convertible available. */
  async spendInApp({ userId, amount }: { userId: string; amount: bigint }): Promise<{ spentFromBonus: bigint; spentFromAvailable: bigint; balance: ValueBalance }> {
    if (typeof amount !== "bigint" || amount <= 0n) throw new Error("INVALID_AMOUNT");
    const a = this.acct(userId);
    if (a.bonus + a.available < amount) throw new Error("INSUFFICIENT_BALANCE");
    const spentFromBonus = a.bonus < amount ? a.bonus : amount;
    const spentFromAvailable = amount - spentFromBonus;
    a.bonus -= spentFromBonus;
    a.available -= spentFromAvailable;
    return { spentFromBonus, spentFromAvailable, balance: await this.getBalance(userId) };
  }

  async hold({ quoteId, idempotencyKey, now }: { quoteId: string; idempotencyKey: string; now?: number }): Promise<ValueHold> {
    if (!idempotencyKey) throw new Error("IDEMPOTENCY_KEY_REQUIRED");
    const existing = this.holdByKey.get(idempotencyKey);
    if (existing) {
      const h = this.holds.get(existing)!;
      if (h.quoteId !== quoteId) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
      return clone(h);
    }
    const q = this.quotes.get(quoteId);
    if (!q) throw new Error("QUOTE_NOT_FOUND");
    if (this.holdByQuote.has(quoteId)) throw new Error("QUOTE_ALREADY_HELD");
    const t = now ?? Date.now();
    if (t > q.expiresAt) throw new Error("QUOTE_EXPIRED");
    const a = this.acct(q.userId);
    if (a.available < q.amountIn) throw new Error("INSUFFICIENT_BALANCE");
    a.available -= q.amountIn;
    a.held += q.amountIn;
    const h: ValueHold = {
      holdId: `h-${randomUUID()}`, quoteId, appId: q.appId, userId: q.userId, amountIn: q.amountIn,
      amountOutOkrwMinor: q.amountOutOkrwMinor, status: "held", idempotencyKey, createdAt: t,
    };
    this.holds.set(h.holdId, h);
    this.holdByKey.set(idempotencyKey, h.holdId);
    this.holdByQuote.set(quoteId, h.holdId);
    return clone(h);
  }

  private finalize(holdId: string, idempotencyKey: string, target: "committed" | "released", now?: number): ValueHold {
    if (!idempotencyKey) throw new Error("IDEMPOTENCY_KEY_REQUIRED");
    const h = this.holds.get(holdId);
    if (!h) throw new Error("HOLD_NOT_FOUND");
    const prior = this.finalizeKeys.get(`${target}:${idempotencyKey}`);
    if (prior !== undefined) {
      if (prior !== holdId) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
      return clone(h);
    }
    if (h.status === target) return clone(h); // already finalized identically
    if (h.status !== "held") throw new Error(`HOLD_ALREADY_${h.status.toUpperCase()}`);
    const a = this.acct(h.userId);
    a.held -= h.amountIn;
    if (target === "released") a.available += h.amountIn;
    h.status = target;
    h.finalizedAt = now ?? Date.now();
    this.finalizeKeys.set(`${target}:${idempotencyKey}`, holdId);
    return clone(h);
  }

  async commit({ holdId, settlementTxHash, idempotencyKey, now }: { holdId: string; settlementTxHash: string; idempotencyKey: string; now?: number }): Promise<ValueHold> {
    if (!/^0x[0-9a-fA-F]+$/.test(settlementTxHash)) throw new Error("INVALID_SETTLEMENT_TX_HASH");
    return this.finalize(holdId, idempotencyKey, "committed", now);
  }

  async release({ holdId, reason, idempotencyKey, now }: { holdId: string; reason: string; idempotencyKey: string; now?: number }): Promise<ValueHold> {
    if (!reason) throw new Error("RELEASE_REASON_REQUIRED");
    return this.finalize(holdId, idempotencyKey, "released", now);
  }
}

const OKRW = ONE_OKRW_WEI;

/**
 * Fictional RPG "Starlight Quest (별빛 퀘스트)". 18-decimal OKRW wei.
 * Inbound: 1 OKRW -> 100 base GOLD (convertible) + 10% bonus GOLD (non-convertible), cap 100,000 OKRW/tx.
 * Outbound: 100 GOLD -> 1 OKRW, cap 50,000 OKRW/tx. Round-trip on base = 1.0 (no arbitrage).
 */
export function createStarlightQuestApp(): InMemoryValueApp {
  return new InMemoryValueApp({
    appId: "app.starlight.quest", displayName: "Starlight Quest (별빛 퀘스트)", assetSymbol: "GOLD",
    initialBalances: { "user-demo": 50_000n },
    terms: {
      inboundRateNumerator: 100n, inboundRateDenominator: OKRW, inboundBonusBps: 1000,
      outboundRateNumerator: OKRW, outboundRateDenominator: 100n,
      maxInboundPerTxOkrwMinor: 100_000n * OKRW, maxOutboundPerTxOkrwMinor: 50_000n * OKRW,
      appPoolAddress: `0x${"5a".repeat(20)}`,
    },
  });
}

/**
 * Fictional card app "Hanbyeol Card (한별 카드)". 18-decimal OKRW wei.
 * Inbound: 1 OKRW -> 1 base POINT + 5% bonus POINT (non-convertible), cap 200,000 OKRW/tx.
 * Outbound: 1 POINT -> 1 OKRW, cap 100,000 OKRW/tx.
 */
export function createHanbyeolCardApp(): InMemoryValueApp {
  return new InMemoryValueApp({
    appId: "app.hanbyeol.card", displayName: "Hanbyeol Card (한별 카드)", assetSymbol: "POINT",
    initialBalances: { "user-demo": 12_500n },
    terms: {
      inboundRateNumerator: 1n, inboundRateDenominator: OKRW, inboundBonusBps: 500,
      outboundRateNumerator: OKRW, outboundRateDenominator: 1n,
      maxInboundPerTxOkrwMinor: 200_000n * OKRW, maxOutboundPerTxOkrwMinor: 100_000n * OKRW,
      appPoolAddress: `0x${"4b".repeat(20)}`,
    },
  });
}

export const createSampleGameApp = createStarlightQuestApp;
export const createSampleCardApp = createHanbyeolCardApp;
