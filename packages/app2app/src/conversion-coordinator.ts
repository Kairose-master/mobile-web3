import type { OneTimeApprovalToken, SignedReceipt } from "@mobile-web3/shared";
import { hashQuote, type OwnerApprovalEnvelope, type ProtocolQuote } from "@mobile-web3/protocol";
import type { ReceiptIssuer } from "./receipt.js";
import type { PolicyEvaluator } from "./router.js";
import { validateConversionTerms } from "./sample-apps.js";
import type { ConversionQuote, InboundQuote, OkrwPoolSettler, PartnerValueApp, SettlementMode, ValueCredit, ValueHold } from "./value-interface.js";

export interface ConsentPayload {
  quote: ProtocolQuote;
  direction: "outbound";
  appId: string;
  quoteId: string;
  assetSymbol: string;
  amountIn: string;
  rateNumerator: string;
  rateDenominator: string;
  amountOutOkrwMinor: string;
  expiresAt: number;
  recipient: `0x${string}`;
}

export interface ConvertInput {
  appId: string;
  quoteId: string;
  recipient: `0x${string}`;
  callerAgentId: string;
  idempotencyKey: string;
  approvalToken?: OneTimeApprovalToken;
  /** Signed pool approval, separate from the token evaluated by the coordinator's policy. */
  ownerApproval?: OwnerApprovalEnvelope;
  now?: number;
}

export type ConvertResult =
  | { ok: true; hold: ValueHold; txHash: `0x${string}`; mode: "maroo-local-simulation" | "maroo-viem-rpc"; receipt: SignedReceipt }
  | { ok: false; error: string; compensated?: boolean; needsReconciliation?: boolean; hold?: ValueHold; receipt?: SignedReceipt };

export interface InboundConsentPayload {
  quote: ProtocolQuote;
  direction: "inbound";
  appId: string;
  quoteId: string;
  assetSymbol: string;
  amountInOkrwMinor: string;
  rateNumerator: string;
  rateDenominator: string;
  baseAmountOut: string;
  bonusAmountOut: string;
  totalAmountOut: string;
  inboundBonusBps: number;
  expiresAt: number;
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
  | { ok: false; direction: "inbound"; error: string; compensated?: boolean; needsReconciliation?: boolean; paymentTxHash?: `0x${string}`; refundTxHash?: `0x${string}`; receipt?: SignedReceipt };

const ACTION = "value.convert";
const INBOUND_ACTION = "value.convert.inbound";
const RECIPIENT_RE = /^0x[0-9a-fA-F]{40}$/;

type ReceiptFn = (response: unknown) => SignedReceipt;

interface PendingOutbound { app: PartnerValueApp; quote: ConversionQuote; hold: ValueHold; idempotencyKey: string; receipt: ReceiptFn; fingerprint: string }
interface PendingInbound { app: PartnerValueApp; quote: InboundQuote; payer: `0x${string}`; paid: { txHash: `0x${string}`; mode: SettlementMode }; idempotencyKey: string; receipt: ReceiptFn; fingerprint: string }

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** True when an error does not prove the remote side did NOT apply the operation. */
export function isAmbiguousError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const err = e as { name?: string; ambiguous?: unknown; message?: string };
  return err.name === "AmbiguousOutcomeError" || err.ambiguous === true || /TIMEOUT|UNKNOWN|AMBIGUOUS/i.test(err.message ?? "");
}

export class ConversionCoordinator {
  private readonly apps = new Map<string, PartnerValueApp>();
  private readonly issuer: ReceiptIssuer;
  private readonly policy: PolicyEvaluator;
  private readonly settler: OkrwPoolSettler;
  private readonly inFlightOutbound = new Map<string, { fingerprint: string; promise: Promise<ConvertResult> }>();
  private readonly inFlightInbound = new Map<string, { fingerprint: string; promise: Promise<ConvertInboundResult> }>();
  private readonly completedOutbound = new Map<string, { fingerprint: string; result: ConvertResult }>();
  private readonly completedInbound = new Map<string, { fingerprint: string; result: ConvertInboundResult }>();
  /** quoteKey (direction:appId:quoteId) -> idempotencyKey that reserved it. */
  private readonly usedQuoteIds = new Map<string, string>();
  private readonly pendingOutbound = new Map<string, PendingOutbound>();
  private readonly pendingInbound = new Map<string, PendingInbound>();

  constructor(opts: { receiptIssuer: ReceiptIssuer; policyEvaluator: PolicyEvaluator; settler: OkrwPoolSettler }) {
    this.issuer = opts.receiptIssuer;
    this.policy = opts.policyEvaluator;
    this.settler = opts.settler;
  }

  registerApp(app: PartnerValueApp): void {
    if (app.manifest.fictional !== true) throw new Error("Only consenting sample apps marked fictional are supported in this prototype");
    if (this.apps.has(app.manifest.appId)) throw new Error(`App already registered: ${app.manifest.appId}`);
    validateConversionTerms(app.terms);
    this.apps.set(app.manifest.appId, app);
  }

  getApp(appId: string): PartnerValueApp | undefined {
    return this.apps.get(appId);
  }

  buildConsentPayload(quote: ConversionQuote, recipient: `0x${string}`): ConsentPayload {
    const appPoolAddress = this.apps.get(quote.appId)!.terms.appPoolAddress;
    return {
      quote: this.buildProtocolQuote(quote, "outbound", quote.amountIn, quote.amountOutOkrwMinor, appPoolAddress),
      direction: "outbound",
      appId: quote.appId,
      quoteId: quote.quoteId,
      assetSymbol: quote.assetSymbol,
      amountIn: quote.amountIn.toString(),
      rateNumerator: quote.rateNumerator.toString(),
      rateDenominator: quote.rateDenominator.toString(),
      amountOutOkrwMinor: quote.amountOutOkrwMinor.toString(),
      expiresAt: quote.expiresAt,
      recipient,
    };
  }

  buildInboundConsentPayload(quote: InboundQuote, payer: `0x${string}`): InboundConsentPayload {
    return {
      quote: this.buildProtocolQuote(quote, "inbound", quote.amountInOkrwMinor, quote.baseAmountOut, quote.appPoolAddress, quote.bonusAmountOut),
      direction: "inbound",
      appId: quote.appId,
      quoteId: quote.quoteId,
      assetSymbol: quote.assetSymbol,
      amountInOkrwMinor: quote.amountInOkrwMinor.toString(),
      rateNumerator: quote.rateNumerator.toString(),
      rateDenominator: quote.rateDenominator.toString(),
      baseAmountOut: quote.baseAmountOut.toString(),
      bonusAmountOut: quote.bonusAmountOut.toString(),
      totalAmountOut: quote.totalAmountOut.toString(),
      inboundBonusBps: quote.inboundBonusBps,
      expiresAt: quote.expiresAt,
      appPoolAddress: quote.appPoolAddress,
      payer,
    };
  }

  private buildProtocolQuote(q: ConversionQuote | InboundQuote, direction: ProtocolQuote["direction"], amountIn: bigint, amountOut: bigint, appPoolAddress: `0x${string}`, bonus?: bigint): ProtocolQuote {
    const quote = {
      protocolVersion: "1.0" as const, quoteId: q.quoteId, partnerId: q.appId, userId: q.userId,
      direction, assetSymbol: q.assetSymbol, amountIn: amountIn.toString(), amountOut: amountOut.toString(),
      rateNumerator: q.rateNumerator.toString(), rateDenominator: q.rateDenominator.toString(), appPoolAddress,
      issuedAt: Math.floor(q.issuedAt / 1000), expiresAt: Math.floor(q.expiresAt / 1000),
      ...(bonus === undefined ? {} : { bonusAmountOut: bonus.toString() }),
    };
    return { ...quote, quoteHash: hashQuote(quote) };
  }

  /**
   * Shared idempotency gate: dedupes identical concurrent calls onto one promise,
   * rejects conflicting reuse of a key, and prevents a quote being used by two keys.
   * Results that touched value (hold/payment reached) are cached permanently; pre-value
   * failures (e.g. missing approval) release the reservation so the caller may retry.
   */
  private async gate<R extends { ok: boolean }>(
    key: string, fingerprint: string, quoteKey: string,
    inFlight: Map<string, { fingerprint: string; promise: Promise<R> }>,
    completed: Map<string, { fingerprint: string; result: R }>,
    fail: (error: string) => R, cacheable: (r: R) => boolean, run: () => Promise<R>,
  ): Promise<R> {
    const done = completed.get(key);
    if (done) return done.fingerprint === fingerprint ? done.result : fail("IDEMPOTENCY_KEY_CONFLICT");
    const flying = inFlight.get(key);
    if (flying) return flying.fingerprint === fingerprint ? flying.promise : fail("IDEMPOTENCY_KEY_CONFLICT");
    const owner = this.usedQuoteIds.get(quoteKey);
    if (owner !== undefined && owner !== key) return fail("QUOTE_ALREADY_USED");
    this.usedQuoteIds.set(quoteKey, key);
    const promise = (async () => {
      let r: R;
      try { r = await run(); } catch (e) { r = fail(`INTERNAL_ERROR: ${msg(e)}`); }
      if (cacheable(r)) completed.set(key, { fingerprint, result: r });
      else this.usedQuoteIds.delete(quoteKey);
      return r;
    })();
    inFlight.set(key, { fingerprint, promise });
    try { return await promise; } finally { inFlight.delete(key); }
  }

  async convert(input: ConvertInput): Promise<ConvertResult> {
    const { appId, quoteId, recipient, idempotencyKey } = input;
    if (!this.apps.has(appId)) return { ok: false, error: "APP_NOT_REGISTERED" };
    if (!idempotencyKey) return { ok: false, error: "IDEMPOTENCY_KEY_REQUIRED" };
    if (!RECIPIENT_RE.test(recipient)) return { ok: false, error: "INVALID_RECIPIENT" };
    const fingerprint = JSON.stringify({ appId, quoteId, recipient: recipient.toLowerCase(), callerAgentId: input.callerAgentId });
    return this.gate(idempotencyKey, fingerprint, `out:${appId}:${quoteId}`, this.inFlightOutbound, this.completedOutbound,
      (error) => ({ ok: false, error }), (r) => r.ok || !!(r as { hold?: unknown }).hold, () => this.doConvert(input, fingerprint));
  }

  private async doConvert(input: ConvertInput, fingerprint: string): Promise<ConvertResult> {
    const { appId, quoteId, recipient, callerAgentId, idempotencyKey, approvalToken } = input;
    const now = input.now ?? Date.now();
    const app = this.apps.get(appId)!;

    // 1. Quote validation (before policy).
    const quote = app.getQuoteById ? await app.getQuoteById(quoteId) : undefined;
    if (!quote || quote.appId !== appId || quote.quoteId !== quoteId) return { ok: false, error: "QUOTE_NOT_FOUND" };
    if (now > quote.expiresAt) return { ok: false, error: "QUOTE_EXPIRED" };

    // 2. Fail-closed policy over consent bound to the exact quote.
    const payload = this.buildConsentPayload(quote, recipient);
    let nonce: string | undefined;
    try {
      const d = await this.policy.evaluate({ actionType: "payment", action: ACTION, callerAgentId, recipient, payload, amountOkrwMinor: quote.amountOutOkrwMinor, approvalToken, now: input.now });
      if (d.decision !== "allow") return { ok: false, error: `POLICY_${d.decision.toUpperCase()}: ${d.reasonCode}: ${d.reason}` };
      nonce = d.consumedNonce;
    } catch (e) {
      return { ok: false, error: `POLICY_ERROR: ${msg(e)}` };
    }
    const receipt: ReceiptFn = (response) =>
      this.issuer.issue({ appId, action: ACTION, callerAgentId, executionPath: "app2app-structured", request: { ...payload, idempotencyKey }, response, approvalNonce: nonce, timestamp: now });

    // Re-check expiry right before hold.
    if ((input.now ?? Date.now()) > quote.expiresAt) return { ok: false, error: "QUOTE_EXPIRED" };

    // 3. Hold (convertible balance only).
    let hold: ValueHold;
    try {
      hold = await app.hold({ quoteId, idempotencyKey, now });
    } catch (e) {
      return { ok: false, error: `HOLD_FAILED: ${msg(e)}` };
    }
    if (hold.status === "committed") return { ok: false, error: "ALREADY_COMMITTED", hold };

    // Re-check expiry right before settlement; safe to release since nothing settled.
    if ((input.now ?? Date.now()) > quote.expiresAt) {
      const released = await app.release({ holdId: hold.holdId, reason: "QUOTE_EXPIRED", idempotencyKey: `${idempotencyKey}:release`, now }).catch(() => hold);
      return { ok: false, compensated: released.status === "released", error: "QUOTE_EXPIRED", hold: released };
    }

    // 4. Settle.
    try {
      const settled = await this.settler.settleFromConversionPool({
        appId, quoteId, recipient, amountOkrwMinor: quote.amountOutOkrwMinor, idempotencyKey,
        ...(input.ownerApproval ? { ownerApproval: input.ownerApproval } : {}),
      });
      return this.commitOutbound(app, quote, hold, idempotencyKey, settled, receipt, now);
    } catch (e) {
      const error = `SETTLEMENT_FAILED: ${msg(e)}`;
      let status: "settled" | "not_found" | "failed" | "unknown" | "lookup_unavailable" = "lookup_unavailable";
      let txHash: `0x${string}` | undefined;
      if (this.settler.getOutboundSettlementStatus) {
        try { const st = await this.settler.getOutboundSettlementStatus(idempotencyKey); status = st.status; txHash = st.txHash; }
        catch { status = "unknown"; }
      }
      if (status === "settled" && txHash) return this.commitOutbound(app, quote, hold, idempotencyKey, { txHash, mode: "maroo-local-simulation" }, receipt, now);
      const confirmedNotSettled = (status === "not_found" || status === "failed" || status === "lookup_unavailable") && !isAmbiguousError(e);
      if (!confirmedNotSettled) {
        this.pendingOutbound.set(idempotencyKey, { app, quote, hold, idempotencyKey, receipt, fingerprint });
        const err = `SETTLEMENT_OUTCOME_UNKNOWN_NEEDS_RECONCILIATION: ${msg(e)}`;
        return { ok: false, compensated: false, needsReconciliation: true, error: err, hold, receipt: receipt({ status: "pending_reconciliation", error: err, holdId: hold.holdId }) };
      }
      return this.releaseOutbound(app, hold, idempotencyKey, error, receipt, now);
    }
  }

  private async commitOutbound(app: PartnerValueApp, quote: ConversionQuote, hold: ValueHold, key: string, settled: { txHash: `0x${string}`; mode: SettlementMode }, receipt: ReceiptFn, now: number): Promise<ConvertResult> {
    try {
      const committed = await app.commit({ holdId: hold.holdId, settlementTxHash: settled.txHash, idempotencyKey: `${key}:commit`, now });
      return {
        ok: true, hold: committed, txHash: settled.txHash, mode: settled.mode,
        receipt: receipt({ status: "committed", holdId: committed.holdId, txHash: settled.txHash, mode: settled.mode, amountOutOkrwMinor: quote.amountOutOkrwMinor.toString() }),
      };
    } catch (e) {
      return { ok: false, error: `COMMIT_FAILED_AFTER_SETTLEMENT: ${msg(e)}`, hold };
    }
  }

  private async releaseOutbound(app: PartnerValueApp, hold: ValueHold, key: string, error: string, receipt: ReceiptFn, now: number): Promise<ConvertResult> {
    try {
      const released = await app.release({ holdId: hold.holdId, reason: error, idempotencyKey: `${key}:release`, now });
      return { ok: false, compensated: true, error, hold: released, receipt: receipt({ status: "failed", compensated: true, error, holdId: released.holdId, holdStatus: released.status }) };
    } catch (re) {
      const err = `${error}; COMPENSATION_FAILED: ${msg(re)}`;
      return { ok: false, compensated: false, error: err, hold, receipt: receipt({ status: "failed", compensated: false, error: err, holdId: hold.holdId }) };
    }
  }

  /** Resolve an outbound conversion whose settlement outcome was unknown. */
  async reconcileOutbound(idempotencyKey: string, now?: number): Promise<ConvertResult> {
    const p = this.pendingOutbound.get(idempotencyKey);
    if (!p) return this.completedOutbound.get(idempotencyKey)?.result ?? { ok: false, error: "NO_PENDING_RECONCILIATION" };
    const t = now ?? Date.now();
    const pendingResult = (detail: string): ConvertResult => ({ ok: false, compensated: false, needsReconciliation: true, error: `SETTLEMENT_OUTCOME_UNKNOWN_NEEDS_RECONCILIATION: ${detail}`, hold: p.hold });
    if (!this.settler.getOutboundSettlementStatus) return pendingResult("settlement status lookup unsupported");
    let st: Awaited<ReturnType<NonNullable<OkrwPoolSettler["getOutboundSettlementStatus"]>>>;
    try { st = await this.settler.getOutboundSettlementStatus(idempotencyKey); } catch (e) { return pendingResult(msg(e)); }
    let result: ConvertResult;
    if (st.status === "settled" && st.txHash) result = await this.commitOutbound(p.app, p.quote, p.hold, idempotencyKey, { txHash: st.txHash, mode: "maroo-local-simulation" }, p.receipt, t);
    else if (st.status === "not_found" || st.status === "failed") result = await this.releaseOutbound(p.app, p.hold, idempotencyKey, `SETTLEMENT_FAILED: reconciled as ${st.status}`, p.receipt, t);
    else return pendingResult(`status ${st.status}`);
    this.pendingOutbound.delete(idempotencyKey);
    this.completedOutbound.set(idempotencyKey, { fingerprint: p.fingerprint, result });
    return result;
  }

  /** External OKRW (payer) -> app pool -> in-app credit, with reconciliation-safe compensation. */
  async convertInbound(input: ConvertInboundInput): Promise<ConvertInboundResult> {
    const { appId, quoteId, payer, idempotencyKey } = input;
    const fail = (error: string): ConvertInboundResult => ({ ok: false, direction: "inbound", error });
    if (!this.apps.has(appId)) return fail("APP_NOT_REGISTERED");
    if (!idempotencyKey) return fail("IDEMPOTENCY_KEY_REQUIRED");
    if (!RECIPIENT_RE.test(payer)) return fail("INVALID_PAYER");
    if (!this.settler.payIntoAppPool || !this.settler.refundFromAppPool) return fail("INBOUND_SETTLER_UNSUPPORTED");
    const fingerprint = JSON.stringify({ appId, quoteId, payer: payer.toLowerCase(), callerAgentId: input.callerAgentId });
    return this.gate(idempotencyKey, fingerprint, `in:${appId}:${quoteId}`, this.inFlightInbound, this.completedInbound,
      fail, (r) => r.ok || !!(r as { paymentTxHash?: unknown }).paymentTxHash, () => this.doConvertInbound(input, fingerprint));
  }

  private async doConvertInbound(input: ConvertInboundInput, fingerprint: string): Promise<ConvertInboundResult> {
    const { appId, quoteId, payer, callerAgentId, idempotencyKey, approvalToken } = input;
    const now = input.now ?? Date.now();
    const fail = (error: string): ConvertInboundResult => ({ ok: false, direction: "inbound", error });
    const app = this.apps.get(appId)!;

    // 1. Quote validation.
    const quote = app.getInboundQuoteById ? await app.getInboundQuoteById(quoteId) : undefined;
    if (!quote || quote.appId !== appId || quote.direction !== "inbound" || quote.quoteId !== quoteId) return fail("QUOTE_NOT_FOUND");
    if (now > quote.expiresAt) return fail("QUOTE_EXPIRED");
    if (quote.amountInOkrwMinor <= 0n || quote.amountInOkrwMinor > app.terms.maxInboundPerTxOkrwMinor) return fail("INBOUND_CAP_EXCEEDED");
    if (!RECIPIENT_RE.test(quote.appPoolAddress) || quote.appPoolAddress !== app.terms.appPoolAddress) return fail("INVALID_APP_POOL");

    // 2. Fail-closed policy.
    const payload = this.buildInboundConsentPayload(quote, payer);
    let nonce: string | undefined;
    try {
      const d = await this.policy.evaluate({ actionType: "payment", action: INBOUND_ACTION, callerAgentId, recipient: quote.appPoolAddress, payload, amountOkrwMinor: quote.amountInOkrwMinor, approvalToken, now: input.now });
      if (d.decision !== "allow") return fail(`POLICY_${d.decision.toUpperCase()}: ${d.reasonCode}: ${d.reason}`);
      nonce = d.consumedNonce;
    } catch (e) {
      return fail(`POLICY_ERROR: ${msg(e)}`);
    }
    const receipt: ReceiptFn = (response) =>
      this.issuer.issue({ appId, action: INBOUND_ACTION, callerAgentId, executionPath: "app2app-structured", request: { ...payload, idempotencyKey }, response, approvalNonce: nonce, timestamp: now });

    // Re-check expiry right before payment.
    if ((input.now ?? Date.now()) > quote.expiresAt) return fail("QUOTE_EXPIRED");

    // 3. Pay OKRW into the app pool.
    let paid: { txHash: `0x${string}`; mode: SettlementMode };
    try {
      paid = await this.settler.payIntoAppPool!({ appId, quoteId, payer, appPoolAddress: quote.appPoolAddress, amountOkrwMinor: quote.amountInOkrwMinor, idempotencyKey: `${idempotencyKey}:pay` });
    } catch (e) {
      return fail(`PAYMENT_FAILED: ${msg(e)}`);
    }

    // 4. Credit in-app value.
    try {
      const credit = await app.credit({ quoteId, paymentTxHash: paid.txHash, idempotencyKey, now });
      return this.inboundSuccess(appId, quoteId, payer, idempotencyKey, credit, paid, receipt);
    } catch (e) {
      const error = `CREDIT_FAILED: ${msg(e)}`;
      let status: "credited" | "not_found" | "failed" | "unknown" | "lookup_unavailable" = "lookup_unavailable";
      let credit: ValueCredit | undefined;
      if (app.getCreditStatus) {
        try { const st = await app.getCreditStatus(idempotencyKey); status = st.status; credit = st.credit; }
        catch { status = "unknown"; }
      }
      if (status === "credited" && credit) return this.inboundSuccess(appId, quoteId, payer, idempotencyKey, credit, paid, receipt);
      const confirmedNotCredited = (status === "not_found" || status === "failed" || status === "lookup_unavailable") && !isAmbiguousError(e);
      if (!confirmedNotCredited) {
        this.pendingInbound.set(idempotencyKey, { app, quote, payer, paid, idempotencyKey, receipt, fingerprint });
        const err = `CREDIT_OUTCOME_UNKNOWN_NEEDS_RECONCILIATION: ${msg(e)}`;
        return { ok: false, direction: "inbound", compensated: false, needsReconciliation: true, error: err, paymentTxHash: paid.txHash, receipt: receipt({ status: "pending_reconciliation", error: err, paymentTxHash: paid.txHash }) };
      }
      return this.refundInbound(appId, quote, payer, idempotencyKey, paid, error, receipt);
    }
  }

  private async inboundSuccess(appId: string, quoteId: string, payer: `0x${string}`, key: string, credit: ValueCredit, paid: { txHash: `0x${string}`; mode: SettlementMode }, receipt: ReceiptFn): Promise<ConvertInboundResult> {
    let releaseTxHash: `0x${string}` | undefined;
    let releaseError: string | undefined;
    if (this.settler.releaseInbound) {
      try { releaseTxHash = (await this.settler.releaseInbound({ appId, quoteId, payer, idempotencyKey: `${key}:release` })).txHash; }
      catch (e) { releaseError = msg(e); }
    }
    return {
      ok: true, direction: "inbound", credit, paymentTxHash: paid.txHash, mode: paid.mode,
      receipt: receipt({ status: "credited", creditId: credit.creditId, amountCredited: credit.amountCredited.toString(), paymentTxHash: paid.txHash, mode: paid.mode, releaseTxHash, releaseError }),
    };
  }

  private async refundInbound(appId: string, quote: InboundQuote, payer: `0x${string}`, key: string, paid: { txHash: `0x${string}` }, error: string, receipt: ReceiptFn): Promise<ConvertInboundResult> {
    try {
      const refund = await this.settler.refundFromAppPool!({ appId, quoteId: quote.quoteId, payer, appPoolAddress: quote.appPoolAddress, amountOkrwMinor: quote.amountInOkrwMinor, reason: error, idempotencyKey: `${key}:refund` });
      return {
        ok: false, direction: "inbound", compensated: true, error, paymentTxHash: paid.txHash, refundTxHash: refund.txHash,
        receipt: receipt({ status: "failed", compensated: true, error, paymentTxHash: paid.txHash, refundTxHash: refund.txHash }),
      };
    } catch (re) {
      const err = `${error}; COMPENSATION_FAILED: ${msg(re)}`;
      return { ok: false, direction: "inbound", compensated: false, error: err, paymentTxHash: paid.txHash, receipt: receipt({ status: "failed", compensated: false, error: err, paymentTxHash: paid.txHash }) };
    }
  }

  /** Resolve an inbound conversion whose credit outcome was unknown. */
  async reconcileInbound(idempotencyKey: string, _now?: number): Promise<ConvertInboundResult> {
    const p = this.pendingInbound.get(idempotencyKey);
    if (!p) return this.completedInbound.get(idempotencyKey)?.result ?? { ok: false, direction: "inbound", error: "NO_PENDING_RECONCILIATION" };
    const pendingResult = (detail: string): ConvertInboundResult => ({ ok: false, direction: "inbound", compensated: false, needsReconciliation: true, error: `CREDIT_OUTCOME_UNKNOWN_NEEDS_RECONCILIATION: ${detail}`, paymentTxHash: p.paid.txHash });
    if (!p.app.getCreditStatus) return pendingResult("credit status lookup unsupported");
    let st: Awaited<ReturnType<NonNullable<PartnerValueApp["getCreditStatus"]>>>;
    try { st = await p.app.getCreditStatus(idempotencyKey); } catch (e) { return pendingResult(msg(e)); }
    let result: ConvertInboundResult;
    if (st.status === "credited" && st.credit) result = await this.inboundSuccess(p.quote.appId, p.quote.quoteId, p.payer, idempotencyKey, st.credit, p.paid, p.receipt);
    else if (st.status === "not_found" || st.status === "failed") result = await this.refundInbound(p.quote.appId, p.quote, p.payer, idempotencyKey, p.paid, `CREDIT_FAILED: reconciled as ${st.status}`, p.receipt);
    else return pendingResult(`status ${st.status}`);
    this.pendingInbound.delete(idempotencyKey);
    this.completedInbound.set(idempotencyKey, { fingerprint: p.fingerprint, result });
    return result;
  }
}
