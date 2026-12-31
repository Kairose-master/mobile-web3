import { describe, it, expect } from "vitest";
import {
  App2AppRouter, ConversionCoordinator, ReceiptIssuer, createHanbyeolCardApp,
  createStarlightQuestApp, verifyReceipt, type OkrwPoolSettler,
} from "../index.js";
import { ownerPolicy } from "./approval-fixture.js";

const RECIPIENT = ("0x" + "ab".repeat(20)) as `0x${string}`;
const OTHER = ("0x" + "cd".repeat(20)) as `0x${string}`;

function setup(fail = false) {
  const calls: unknown[] = [];
  const settler: OkrwPoolSettler = {
    async settleFromConversionPool(i) {
      calls.push(i);
      if (fail) throw new Error("pool unavailable");
      return { txHash: ("0x" + "11".repeat(32)) as `0x${string}`, mode: "maroo-local-simulation" };
    },
  };
  const issuer = new ReceiptIssuer();
  const { policy, approveConversion } = ownerPolicy();
  const coord = new ConversionCoordinator({ receiptIssuer: issuer, policyEvaluator: policy, settler });
  const gold = createStarlightQuestApp();
  const card = createHanbyeolCardApp();
  coord.registerApp(gold);
  coord.registerApp(card);
  return { coord, issuer, gold, card, calls, approveConversion };
}

describe("value conversion", () => {
  it("Starlight Quest GOLD -> OKRW happy path with verifiable receipt", async () => {
    const { coord, issuer, gold, calls, approveConversion } = setup();
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 1_000n });
    expect(q.amountOutOkrwMinor).toBe(10n * 10n ** 18n);
    const approvalToken = await approveConversion(coord.buildConsentPayload(q, RECIPIENT), "agent");
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "agent", idempotencyKey: "k1", approvalToken });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.hold.status).toBe("committed");
    expect(r.receipt.approvalNonce).toBe(approvalToken.message.nonce);
    expect(verifyReceipt(r.receipt, issuer.publicKeyPem)).toBe(true);
    expect(verifyReceipt({ ...r.receipt, responseHash: "x" })).toBe(false);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 49_000n, held: 0n });
    expect(calls).toEqual([{ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, amountOkrwMinor: q.amountOutOkrwMinor, idempotencyKey: "k1" }]);
  });

  it("forwards a supplied pool approval only after the policy token passes", async () => {
    const { coord, gold, calls, approveConversion } = setup();
    const quote = await gold.getQuote({ userId: "user-demo", amountIn: 100n });
    const payload = coord.buildConsentPayload(quote, RECIPIENT);
    const ownerApproval = await approveConversion(payload, "agent");
    const input = { appId: quote.appId, quoteId: quote.quoteId, recipient: RECIPIENT, callerAgentId: "agent", idempotencyKey: "with-owner-approval", ownerApproval };
    expect(await coord.convert(input)).toMatchObject({ ok: false, error: expect.stringContaining("REQUIRE_OWNER_APPROVAL") });
    expect(calls).toHaveLength(0);

    const approvalToken = await approveConversion(payload, "agent");
    const result = await coord.convert({ ...input, approvalToken });
    expect(result).toMatchObject({ ok: true, receipt: { approvalNonce: approvalToken.message.nonce } });
    expect(calls).toEqual([{ appId: quote.appId, quoteId: quote.quoteId, recipient: RECIPIENT, amountOkrwMinor: quote.amountOutOkrwMinor, idempotencyKey: input.idempotencyKey, ownerApproval }]);
  });

  it("Hanbyeol Card POINT -> OKRW happy path", async () => {
    const { coord, card, approveConversion } = setup();
    const q = await card.getQuote({ userId: "user-demo", amountIn: 2_500n });
    expect(q.amountOutOkrwMinor).toBe(2_500n * 10n ** 18n);
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "agent", idempotencyKey: "k2", approvalToken: await approveConversion(coord.buildConsentPayload(q, RECIPIENT), "agent") });
    expect(r.ok).toBe(true);
    expect(await card.getBalance("user-demo")).toMatchObject({ available: 10_000n, held: 0n });
  });

  it("idempotent hold/commit retries do not double-debit", async () => {
    const { gold } = setup();
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 500n });
    const h1 = await gold.hold({ quoteId: q.quoteId, idempotencyKey: "same" });
    const h2 = await gold.hold({ quoteId: q.quoteId, idempotencyKey: "same" });
    expect(h2.holdId).toBe(h1.holdId);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 49_500n, held: 500n });
    const c1 = await gold.commit({ holdId: h1.holdId, settlementTxHash: "0xabc", idempotencyKey: "c" });
    const c2 = await gold.commit({ holdId: h1.holdId, settlementTxHash: "0xabc", idempotencyKey: "c" });
    expect(c2).toEqual(c1);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 49_500n, held: 0n });
    await expect(gold.release({ holdId: h1.holdId, reason: "x", idempotencyKey: "r" })).rejects.toThrow(/ALREADY_COMMITTED/);
  });

  it("rejects insufficient balance", async () => {
    const { card } = setup();
    const q = await card.getQuote({ userId: "user-demo", amountIn: 99_999n });
    await expect(card.hold({ quoteId: q.quoteId, idempotencyKey: "x" })).rejects.toThrow(/INSUFFICIENT_BALANCE/);
  });

  it("rejects expired quote", async () => {
    const { coord, gold, approveConversion } = setup();
    const now = 1_000;
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 10n, now });
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "e", approvalToken: await approveConversion(coord.buildConsentPayload(q, RECIPIENT), "a", now), now: q.expiresAt + 1 });
    expect(r).toMatchObject({ ok: false, error: "QUOTE_EXPIRED" });
    await expect(gold.hold({ quoteId: q.quoteId, idempotencyKey: "e2", now: q.expiresAt + 1 })).rejects.toThrow(/QUOTE_EXPIRED/);
  });

  it("fails closed on tampered recipient or missing approval", async () => {
    const { coord, gold, calls, approveConversion } = setup();
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 10n });
    const tok = await approveConversion(coord.buildConsentPayload(q, RECIPIENT), "a");
    const tampered = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: OTHER, callerAgentId: "a", idempotencyKey: "t", approvalToken: tok });
    expect(tampered).toMatchObject({ ok: false, error: expect.stringContaining("DENY_APPROVAL_RECIPIENT_MISMATCH") });
    const missing = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "m" });
    expect(missing).toMatchObject({ ok: false, error: expect.stringContaining("REQUIRE_OWNER_APPROVAL") });
    expect(calls).toHaveLength(0);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 50_000n, held: 0n });
  });

  it("settlement failure auto-releases the hold", async () => {
    const { coord, issuer, gold, approveConversion } = setup(true);
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 50_000n });
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "f", approvalToken: await approveConversion(coord.buildConsentPayload(q, RECIPIENT), "a") });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.compensated).toBe(true);
    expect(r.error).toMatch(/SETTLEMENT_FAILED/);
    expect(r.hold?.status).toBe("released");
    expect(verifyReceipt(r.receipt!, issuer.publicKeyPem)).toBe(true);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 50_000n, held: 0n });
  });

  it("router refuses screen-control fallback for value-moving actions", async () => {
    const router = new App2AppRouter();
    let ran = false;
    router.setScreenControlFallback(async () => { ran = true; return {}; });
    for (const action of ["gold.convert", "wallet.debit", "bank.transfer", "shop.pay", "atm.withdraw"]) {
      const r = await router.invoke({ appId: "org.example.bank", action, callerAgentId: "a", recipient: RECIPIENT, payload: {} });
      expect(r.ok).toBe(false);
      expect(r.error).toContain("DENY_SCREEN_CONTROL_VALUE_TRANSFER");
    }
    expect(ran).toBe(false);
  });
});
