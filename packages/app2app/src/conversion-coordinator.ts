import type { OneTimeApprovalToken, SignedReceipt } from "@mobile-web3/shared";
import type { ReceiptIssuer } from "./receipt.js";
import type { PolicyEvaluator } from "./router.js";
import type { ConversionQuote, InboundQuote, OkrwPoolSettler, PartnerValueApp, SettlementMode, ValueCredit, ValueHold } from "./value-interface.js";

export interface ConsentPayload {
  appId: string;
  quoteId: string;
  assetSymbol: string;
  amountIn: string;
  rateNumerator: string;
  rateDenominator: string;
  amountOutOkrwMinor: string;
  recipient: `0x${string}`;
}

export interface ConvertInput {
  appId: string;
  quoteId: string;
  recipient: `0x${string}`;
  callerAgentId: string;
  idempotencyKey: string;
  approvalToken?: OneTimeApprovalToken;
  now?: number;
}

export type ConvertResult =
  | { ok: true; hold: ValueHold; txHash: `0x${string}`; mode: "maroo-local-simulation" | "maroo-viem-rpc"; receipt: SignedReceipt }
  | { ok: false; error: string; compensated?: boolean; hold?: ValueHold; receipt?: SignedReceipt };

export interface InboundConsentPayload {
  direction: "inbound";
  appId: string;
  quoteId: string;
  assetSymbol: string;
  amountInOkrwMinor: string;
  totalAmountOut: string;
  inboundBonusBps: number;
  appPoolAddress: `0x${string}`;
  payer: `0x${string}`;
}

export interface ConvertInboundInput {
  appId: string;
  quoteId: string;
  payer: `0x${string}`;
  callerAgentId: string;
  idempotencyKey: string;
  approvalToken?: OneTimeApprovalToken;
  now?: number;
}

export type ConvertInboundResult =
  | { ok: true; direction: "inbound"; credit: ValueCredit; paymentTxHash: `0x${string}`; mode: SettlementMode; receipt: SignedReceipt }
  | { ok: false; direction: "inbound"; error: string; compensated?: boolean; paymentTxHash?: `0x${string}`; refundTxHash?: `0x${string}`; receipt?: SignedReceipt };

const ACTION = "value.convert";
const INBOUND_ACTION = "value.convert.inbound";
const RECIPIENT_RE = /^0x[0-9a-fA-F]{40}$/;

export class ConversionCoordinator {
  private readonly apps = new Map<string, PartnerValueApp>();
  private readonly issuer: ReceiptIssuer;
  private readonly policy: PolicyEvaluator;
  private readonly settler: OkrwPoolSettler;

  constructor(opts: { receiptIssuer: ReceiptIssuer; policyEvaluator: PolicyEvaluator; settler: OkrwPoolSettler }) {
    this.issuer = opts.receiptIssuer;
    this.policy = opts.policyEvaluator;
    this.settler = opts.settler;
  }

  registerApp(app: PartnerValueApp): void {
    if (app.manifest.fictional !== true) throw new Error("Only consenting sample apps marked fictional are supported in this prototype");
    if (this.apps.has(app.manifest.appId)) throw new Error(`App already registered: ${app.manifest.appId}`);
    this.apps.set(app.manifest.appId, app);
  }

  getApp(appId: string): PartnerValueApp | undefined {
    return this.apps.get(appId);
  }

  buildConsentPayload(quote: ConversionQuote, recipient: `0x${string}`): ConsentPayload {
    return {
      appId: quote.appId,
      quoteId: quote.quoteId,
      assetSymbol: quote.assetSymbol,
      amountIn: quote.amountIn.toString(),
      rateNumerator: quote.rateNumerator.toString(),
      rateDenominator: quote.rateDenominator.toString(),
      amountOutOkrwMinor: quote.amountOutOkrwMinor.toString(),
      recipient,
    };
  }

  async convert(input: ConvertInput): Promise<ConvertResult> {
    const { appId, quoteId, recipient, callerAgentId, idempotencyKey, approvalToken } = input;
    const now = input.now ?? Date.now();
    const app = this.apps.get(appId);
    if (!app) return { ok: false, error: "APP_NOT_REGISTERED" };
    if (!idempotencyKey) return { ok: false, error: "IDEMPOTENCY_KEY_REQUIRED" };
    if (!RECIPIENT_RE.test(recipient)) return { ok: false, error: "INVALID_RECIPIENT" };

    // 1. Quote validation.
    const quote = app.getQuoteById ? await app.getQuoteById(quoteId) : undefined;
    if (!quote || quote.appId !== appId) return { ok: false, error: "QUOTE_NOT_FOUND" };
    if (now > quote.expiresAt) return { ok: false, error: "QUOTE_EXPIRED" };

    // 2. Fail-closed policy.
    const payload = this.buildConsentPayload(quote, recipient);
    let nonce: string | undefined;
    try {
      const d = await this.policy.evaluate({ actionType: "payment", recipient, payload, amountOkrwMinor: quote.amountOutOkrwMinor, approvalToken });
      if (d.decision !== "allow") return { ok: false, error: `POLICY_${d.decision.toUpperCase()}: ${d.reasonCode}: ${d.reason}` };
      nonce = d.consumedNonce ?? approvalToken?.nonce;
    } catch (e) {
      return { ok: false, error: `POLICY_ERROR: ${(e as Error).message}` };
    }

    const receipt = (response: unknown) =>
      this.issuer.issue({ appId, action: ACTION, callerAgentId, executionPath: "app2app-structured", request: { ...payload, idempotencyKey }, response, approvalNonce: nonce, timestamp: now });

    // 3. Hold.
    let hold: ValueHold;
    try {
      hold = await app.hold({ quoteId, idempotencyKey, now });
    } catch (e) {
      return { ok: false, error: `HOLD_FAILED: ${(e as Error).message}` };
    }
    if (hold.status === "committed") return { ok: false, error: "ALREADY_COMMITTED", hold };

    // 4. Settle.
    let settled: Awaited<ReturnType<OkrwPoolSettler["settleFromConversionPool"]>>;
    try {
      settled = await this.settler.settleFromConversionPool({ appId, quoteId, recipient, amountOkrwMinor: quote.amountOutOkrwMinor, idempotencyKey });
    } catch (e) {
      // 6. Compensate.
      const error = `SETTLEMENT_FAILED: ${(e as Error).message}`;
      try {
        const released = await app.release({ holdId: hold.holdId, reason: error, idempotencyKey: `${idempotencyKey}:release`, now });
        return { ok: false, compensated: true, error, hold: released, receipt: receipt({ status: "failed", compensated: true, error, holdId: released.holdId, holdStatus: released.status }) };
      } catch (re) {
        const err = `${error}; COMPENSATION_FAILED: ${(re as Error).message}`;
        return { ok: false, compensated: false, error: err, hold, receipt: receipt({ status: "failed", compensated: false, error: err, holdId: hold.holdId }) };
      }
    }

    // 5. Commit + receipt.
    try {
      const committed = await app.commit({ holdId: hold.holdId, settlementTxHash: settled.txHash, idempotencyKey: `${idempotencyKey}:commit`, now });
      return {
        ok: true, hold: committed, txHash: settled.txHash, mode: settled.mode,
        receipt: receipt({ status: "committed", holdId: committed.holdId, txHash: settled.txHash, mode: settled.mode, amountOutOkrwMinor: quote.amountOutOkrwMinor.toString() }),
      };
    } catch (e) {
      return { ok: false, error: `COMMIT_FAILED_AFTER_SETTLEMENT: ${(e as Error).message}`, hold };
    }
  }

  buildInboundConsentPayload(quote: InboundQuote, payer: `0x${string}`): InboundConsentPayload {
    return {
      direction: "inbound",
      appId: quote.appId,
      quoteId: quote.quoteId,
      assetSymbol: quote.assetSymbol,
      amountInOkrwMinor: quote.amountInOkrwMinor.toString(),
      totalAmountOut: quote.totalAmountOut.toString(),
      inboundBonusBps: quote.inboundBonusBps,
      appPoolAddress: quote.appPoolAddress,
      payer,
    };
  }

  /** External OKRW (payer) -> app pool -> in-app credit, with automatic refund on credit failure. */
  async convertInbound(input: ConvertInboundInput): Promise<ConvertInboundResult> {
    const { appId, quoteId, payer, callerAgentId, idempotencyKey, approvalToken } = input;
    const now = input.now ?? Date.now();
    const fail = (error: string): ConvertInboundResult => ({ ok: false, direction: "inbound", error });
    const app = this.apps.get(appId);
    if (!app) return fail("APP_NOT_REGISTERED");
    if (!idempotencyKey) return fail("IDEMPOTENCY_KEY_REQUIRED");
    if (!RECIPIENT_RE.test(payer)) return fail("INVALID_PAYER");
    if (!this.settler.payIntoAppPool || !this.settler.refundFromAppPool) return fail("INBOUND_SETTLER_UNSUPPORTED");

    // 1. Quote validation.
    const quote = app.getInboundQuoteById ? await app.getInboundQuoteById(quoteId) : undefined;
    if (!quote || quote.appId !== appId || quote.direction !== "inbound") return fail("QUOTE_NOT_FOUND");
    if (now > quote.expiresAt) return fail("QUOTE_EXPIRED");
    if (quote.amountInOkrwMinor <= 0n || quote.amountInOkrwMinor > app.terms.maxInboundPerTxOkrwMinor) return fail("INBOUND_CAP_EXCEEDED");
    if (!RECIPIENT_RE.test(quote.appPoolAddress) || quote.appPoolAddress !== app.terms.appPoolAddress) return fail("INVALID_APP_POOL");

    // 2. Fail-closed policy.
    const payload = this.buildInboundConsentPayload(quote, payer);
    let nonce: string | undefined;
    try {
      const d = await this.policy.evaluate({ actionType: "payment", recipient: quote.appPoolAddress, payload, amountOkrwMinor: quote.amountInOkrwMinor, approvalToken });
      if (d.decision !== "allow") return fail(`POLICY_${d.decision.toUpperCase()}: ${d.reasonCode}: ${d.reason}`);
      nonce = d.consumedNonce ?? approvalToken?.nonce;
    } catch (e) {
      return fail(`POLICY_ERROR: ${(e as Error).message}`);
    }
    const receipt = (response: unknown) =>
      this.issuer.issue({ appId, action: INBOUND_ACTION, callerAgentId, executionPath: "app2app-structured", request: { ...payload, idempotencyKey }, response, approvalNonce: nonce, timestamp: now });

    // 3. Pay OKRW into the app pool.
    const base = { appId, quoteId, payer, appPoolAddress: quote.appPoolAddress, amountOkrwMinor: quote.amountInOkrwMinor };
    let paid: { txHash: `0x${string}`; mode: SettlementMode };
    try {
      paid = await this.settler.payIntoAppPool({ ...base, idempotencyKey: `${idempotencyKey}:pay` });
    } catch (e) {
      return fail(`PAYMENT_FAILED: ${(e as Error).message}`);
    }

    // 4. Credit in-app value.
    try {
      const credit = await app.credit({ quoteId, paymentTxHash: paid.txHash, idempotencyKey, now });
      return {
        ok: true, direction: "inbound", credit, paymentTxHash: paid.txHash, mode: paid.mode,
        receipt: receipt({ status: "credited", creditId: credit.creditId, amountCredited: credit.amountCredited.toString(), paymentTxHash: paid.txHash, mode: paid.mode }),
      };
    } catch (e) {
      // 6. Compensate: refund OKRW from app pool back to payer.
      const error = `CREDIT_FAILED: ${(e as Error).message}`;
      try {
        const refund = await this.settler.refundFromAppPool({ ...base, reason: error, idempotencyKey: `${idempotencyKey}:refund` });
        return {
          ok: false, direction: "inbound", compensated: true, error, paymentTxHash: paid.txHash, refundTxHash: refund.txHash,
          receipt: receipt({ status: "failed", compensated: true, error, paymentTxHash: paid.txHash, refundTxHash: refund.txHash }),
        };
      } catch (re) {
        const err = `${error}; COMPENSATION_FAILED: ${(re as Error).message}`;
        return { ok: false, direction: "inbound", compensated: false, error: err, paymentTxHash: paid.txHash, receipt: receipt({ status: "failed", compensated: false, error: err, paymentTxHash: paid.txHash }) };
      }
    }
  }
}
