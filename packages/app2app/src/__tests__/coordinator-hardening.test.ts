import { describe, it, expect } from "vitest";
import { ConversionCoordinator, ReceiptIssuer, ONE_OKRW_WEI, createStarlightQuestApp, type OkrwPoolSettler, type PartnerValueApp } from "../index.js";
import { ownerPolicy } from "./approval-fixture.js";

const RECIPIENT = ("0x" + "ab".repeat(20)) as `0x${string}`;
const OTHER = ("0x" + "cd".repeat(20)) as `0x${string}`;
const PAYER = ("0x" + "ef".repeat(20)) as `0x${string}`;
const TX = ("0x" + "11".repeat(32)) as `0x${string}`;

function setup(over: Partial<OkrwPoolSettler> = {}) {
  const calls = { settle: 0, pay: 0, refund: 0, release: 0, releasedPayer: undefined as `0x${string}` | undefined };
  const settler: OkrwPoolSettler = {
    async settleFromConversionPool() { calls.settle++; await new Promise((r) => setTimeout(r, 5)); return { txHash: TX, mode: "maroo-local-simulation" }; },
    async payIntoAppPool() { calls.pay++; return { txHash: ("0x" + "22".repeat(32)) as `0x${string}`, mode: "maroo-local-simulation" }; },
    async refundFromAppPool() { calls.refund++; return { txHash: ("0x" + "33".repeat(32)) as `0x${string}`, mode: "maroo-local-simulation" }; },
    async releaseInbound({ payer }) { calls.release++; calls.releasedPayer = payer; return { txHash: ("0x" + "44".repeat(32)) as `0x${string}`, mode: "maroo-local-simulation" }; },
    ...over,
  };
  const { policy, approveConversion } = ownerPolicy();
  const coord = new ConversionCoordinator({ receiptIssuer: new ReceiptIssuer(), policyEvaluator: policy, settler });
  const gold = createStarlightQuestApp();
  coord.registerApp(gold);
  return { coord, gold, calls, approveConversion };
}

async function outQuote({ coord, gold, approveConversion }: ReturnType<typeof setup>, amountIn = 1_000n, now?: number) {
  const q = await gold.getQuote({ userId: "user-demo", amountIn, now });
  return { q, sign: () => approveConversion(coord.buildConsentPayload(q, RECIPIENT), "a", now) };
}

describe("coordinator hardening", () => {
  it("rejects registering an app with arbitrage terms", () => {
    const { coord } = setup();
    const bad = createStarlightQuestApp() as unknown as PartnerValueApp;
    const fake = { ...bad, manifest: { ...bad.manifest, appId: "other" }, terms: { ...bad.terms, inboundRateNumerator: 1_000n } } as PartnerValueApp;
    expect(() => coord.registerApp(fake)).toThrow("ARBITRAGE_RATE_CONFIG_REJECTED");
  });

  it("concurrent identical requests with same idempotencyKey execute once", async () => {
    const fixture = setup();
    const { coord, gold, calls } = fixture;
    const { q, sign } = await outQuote(fixture);
    const input = { appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "same" };
    const approvals = await Promise.all([sign(), sign(), sign()]);
    const [a, b, c] = await Promise.all(approvals.map((approvalToken) => coord.convert({ ...input, approvalToken })));
    expect(a.ok && b.ok && c.ok).toBe(true);
    expect(b).toBe(a);
    expect(calls.settle).toBe(1);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 49_000n, held: 0n });
    const again = await coord.convert({ ...input, approvalToken: await sign() });
    expect(again).toBe(a);
    expect(calls.settle).toBe(1);
  });

  it("same idempotencyKey with different params is a conflict", async () => {
    const fixture = setup();
    const { coord, gold } = fixture;
    const { q, sign } = await outQuote(fixture);
    const q2 = await gold.getQuote({ userId: "user-demo", amountIn: 5n });
    const p1 = coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "k", approvalToken: await sign() });
    const inflight = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: OTHER, callerAgentId: "a", idempotencyKey: "k" });
    expect(inflight).toMatchObject({ ok: false, error: "IDEMPOTENCY_KEY_CONFLICT" });
    expect((await p1).ok).toBe(true);
    const done = await coord.convert({ appId: q2.appId, quoteId: q2.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "k" });
    expect(done).toMatchObject({ ok: false, error: "IDEMPOTENCY_KEY_CONFLICT" });
  });

  it("rejects reuse of a quote under a different idempotencyKey", async () => {
    const fixture = setup();
    const { coord, calls } = fixture;
    const { q, sign } = await outQuote(fixture);
    const a = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "k1", approvalToken: await sign() });
    expect(a.ok).toBe(true);
    const b = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "k2", approvalToken: await sign() });
    expect(b).toMatchObject({ ok: false, error: "QUOTE_ALREADY_USED" });
    expect(calls.settle).toBe(1);
  });

  it("rejects expired quotes and lets an unexpired retry proceed after a pre-value failure", async () => {
    const fixture = setup();
    const { coord, calls } = fixture;
    const { q, sign } = await outQuote(fixture, 10n, 1_000);
    const approvalToken = await sign();
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "e", approvalToken, now: q.expiresAt + 1 });
    expect(r).toMatchObject({ ok: false, error: "QUOTE_EXPIRED" });
    expect(calls.settle).toBe(0);
    const ok = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "e", approvalToken, now: q.expiresAt - 1 });
    expect(ok.ok).toBe(true);
  });

  it("consent tampering is denied (payload bound to exact quote)", async () => {
    const fixture = setup();
    const { coord, gold, calls, approveConversion } = fixture;
    const { q } = await outQuote(fixture);
    const payload = coord.buildConsentPayload(q, RECIPIENT);
    const mutations = [
      ["amountOut", { amountOut: (999n * ONE_OKRW_WEI).toString() }],
      ["expiresAt", { expiresAt: payload.quote.expiresAt - 1 }],
      ["rateNumerator", { rateNumerator: "1" }],
      ["direction", { direction: "inbound" }],
    ] as const;
    for (const [field, change] of mutations) {
      const tok = await approveConversion({ ...payload, quote: { ...payload.quote, ...change } }, "a");
      expect(tok.message.quoteHash, field).not.toBe(payload.quote.quoteHash);
      const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: `t-${field}`, approvalToken: tok });
      expect(r, field).toMatchObject({ ok: false, error: expect.stringContaining("DENY_APPROVAL_PAYLOAD_MISMATCH") });
    }
    const ip = coord.buildInboundConsentPayload(await gold.getInboundQuote({ userId: "u", amountInOkrwMinor: ONE_OKRW_WEI }), PAYER);
    expect(ip).toMatchObject({ direction: "inbound", baseAmountOut: "100", bonusAmountOut: "10", totalAmountOut: "110", rateNumerator: "100" });
    expect(calls.settle).toBe(0);
  });

  it("ambiguous outbound settlement: no blind release, then reconcileOutbound commits", async () => {
    let status: "unknown" | "settled" = "unknown";
    const fixture = setup({
      async settleFromConversionPool() { throw new Error("RPC TIMEOUT"); },
      async getOutboundSettlementStatus() { return status === "settled" ? { status, txHash: TX } : { status }; },
    });
    const { coord, gold } = fixture;
    const { q, sign } = await outQuote(fixture);
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "amb", approvalToken: await sign() });
    expect(r).toMatchObject({ ok: false, compensated: false, needsReconciliation: true });
    if (!r.ok) expect(r.error).toMatch(/^SETTLEMENT_OUTCOME_UNKNOWN_NEEDS_RECONCILIATION/);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 49_000n, held: 1_000n });
    expect(await coord.reconcileOutbound("amb")).toMatchObject({ ok: false, needsReconciliation: true });
    expect((await gold.getBalance("user-demo")).held).toBe(1_000n);
    status = "settled";
    const done = await coord.reconcileOutbound("amb");
    expect(done.ok).toBe(true);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 49_000n, held: 0n });
  });

  it("outbound: lookup says settled after throw -> commit, not release; not_found -> release", async () => {
    const a = setup({ async settleFromConversionPool() { throw new Error("socket closed"); }, async getOutboundSettlementStatus() { return { status: "settled", txHash: TX }; } });
    const qa = await outQuote(a);
    expect((await a.coord.convert({ appId: qa.q.appId, quoteId: qa.q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "s", approvalToken: await qa.sign() })).ok).toBe(true);
    expect(await a.gold.getBalance("user-demo")).toMatchObject({ available: 49_000n, held: 0n });
    const b = setup({ async settleFromConversionPool() { throw new Error("rejected"); }, async getOutboundSettlementStatus() { return { status: "not_found" }; } });
    const qb = await outQuote(b);
    const rb = await b.coord.convert({ appId: qb.q.appId, quoteId: qb.q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "n", approvalToken: await qb.sign() });
    expect(rb).toMatchObject({ ok: false, compensated: true });
    expect(await b.gold.getBalance("user-demo")).toMatchObject({ available: 50_000n, held: 0n });
    const c = setup({ async settleFromConversionPool() { throw new Error("rejected"); }, async getOutboundSettlementStatus() { throw new Error("db down"); } });
    const qc = await outQuote(c);
    const rc = await c.coord.convert({ appId: qc.q.appId, quoteId: qc.q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "l", approvalToken: await qc.sign() });
    expect(rc).toMatchObject({ ok: false, compensated: false, needsReconciliation: true });
  });

  it("ambiguous inbound credit: no blind refund, then reconcileInbound resolves", async () => {
    const { coord, gold, calls, approveConversion } = setup();
    let status: "unknown" | "credited" | "not_found" = "unknown";
    const realCredit = gold.credit.bind(gold);
    let landed = false;
    gold.credit = async (i) => { await realCredit(i); landed = true; const e = new Error("credit response lost"); e.name = "AmbiguousOutcomeError"; throw e; };
    gold.getCreditStatus = async (k) => (status === "credited" && landed ? { status, credit: { creditId: "c", quoteId: "", appId: gold.manifest.appId, userId: "user-demo", amountCredited: 110n, paymentTxHash: "0x22", idempotencyKey: k, status: "credited", createdAt: 0 } } : { status: status === "credited" ? "unknown" : status });
    const q = await gold.getInboundQuote({ userId: "user-demo", amountInOkrwMinor: ONE_OKRW_WEI });
    const r = await coord.convertInbound({ appId: q.appId, quoteId: q.quoteId, payer: PAYER, callerAgentId: "a", idempotencyKey: "ia", approvalToken: await approveConversion(coord.buildInboundConsentPayload(q, PAYER), "a") });
    expect(r).toMatchObject({ ok: false, direction: "inbound", compensated: false, needsReconciliation: true });
    if (!r.ok) expect(r.error).toMatch(/^CREDIT_OUTCOME_UNKNOWN_NEEDS_RECONCILIATION/);
    expect(calls.refund).toBe(0);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 50_100n, bonus: 10n });
    expect(await coord.reconcileInbound("ia")).toMatchObject({ ok: false, needsReconciliation: true });
    status = "credited";
    const done = await coord.reconcileInbound("ia");
    expect(done.ok).toBe(true);
    expect(calls.refund).toBe(0);
    expect(calls.release).toBe(1);
    expect(calls.releasedPayer).toBe(PAYER);
  });

  it("inbound: confirmed not-credited -> refund; credited-after-throw -> release, no refund", async () => {
    const a = setup();
    a.gold.credit = async () => { throw new Error("ledger rejected"); };
    a.gold.getCreditStatus = async () => ({ status: "not_found" });
    const qa = await a.gold.getInboundQuote({ userId: "u", amountInOkrwMinor: ONE_OKRW_WEI });
    const ra = await a.coord.convertInbound({ appId: qa.appId, quoteId: qa.quoteId, payer: PAYER, callerAgentId: "a", idempotencyKey: "r", approvalToken: await a.approveConversion(a.coord.buildInboundConsentPayload(qa, PAYER), "a") });
    expect(ra).toMatchObject({ ok: false, compensated: true });
    expect(a.calls.refund).toBe(1);

    const b = setup();
    const real = b.gold.credit.bind(b.gold);
    b.gold.credit = async (i) => { await real(i); throw new Error("connection reset"); };
    const qb = await b.gold.getInboundQuote({ userId: "u", amountInOkrwMinor: ONE_OKRW_WEI });
    const rb = await b.coord.convertInbound({ appId: qb.appId, quoteId: qb.quoteId, payer: PAYER, callerAgentId: "a", idempotencyKey: "c", approvalToken: await b.approveConversion(b.coord.buildInboundConsentPayload(qb, PAYER), "a") });
    expect(rb.ok).toBe(true);
    expect(b.calls.refund).toBe(0);
    expect(b.calls.release).toBe(1);
  });
});
