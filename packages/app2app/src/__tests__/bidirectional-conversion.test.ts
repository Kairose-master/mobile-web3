import { describe, it, expect } from "vitest";
import {
  ConversionCoordinator, ReceiptIssuer, createHanbyeolCardApp,
  createStarlightQuestApp, verifyReceipt, type OkrwPoolSettler,
} from "../index.js";
import { ownerPolicy } from "./approval-fixture.js";

const PAYER = ("0x" + "ef".repeat(20)) as `0x${string}`;
const RECIPIENT = ("0x" + "ab".repeat(20)) as `0x${string}`;
const OKRW = 10n ** 18n;

function setup() {
  const pays: any[] = [];
  const refunds: any[] = [];
  const settles: any[] = [];
  const paidKeys = new Map<string, `0x${string}`>();
  const settler: OkrwPoolSettler = {
    async settleFromConversionPool(i) { settles.push(i); return { txHash: ("0x" + "11".repeat(32)) as `0x${string}`, mode: "maroo-local-simulation" }; },
    async payIntoAppPool(i) {
      const prior = paidKeys.get(i.idempotencyKey);
      if (prior) return { txHash: prior, mode: "maroo-local-simulation" };
      pays.push(i);
      const h = ("0x" + "22".repeat(31) + pays.length.toString(16).padStart(2, "0")) as `0x${string}`;
      paidKeys.set(i.idempotencyKey, h);
      return { txHash: h, mode: "maroo-local-simulation" };
    },
    async refundFromAppPool(i) { refunds.push(i); return { txHash: ("0x" + "33".repeat(32)) as `0x${string}`, mode: "maroo-local-simulation" }; },
  };
  const issuer = new ReceiptIssuer();
  const { policy, approveConversion } = ownerPolicy();
  const coord = new ConversionCoordinator({ receiptIssuer: issuer, policyEvaluator: policy, settler });
  const gold = createStarlightQuestApp();
  const card = createHanbyeolCardApp();
  coord.registerApp(gold);
  coord.registerApp(card);
  return { coord, issuer, gold, card, pays, refunds, settles, approveConversion };
}

describe("bidirectional value conversion", () => {
  it("inbound OKRW -> Starlight Quest GOLD with +10% non-convertible bonus and verifiable receipt", async () => {
    const { coord, issuer, gold, pays, approveConversion } = setup();
    const q = await gold.getInboundQuote({ userId: "user-demo", amountInOkrwMinor: 100n * OKRW });
    expect(q).toMatchObject({ direction: "inbound", baseAmountOut: 10_000n, bonusAmountOut: 1_000n, totalAmountOut: 11_000n, inboundBonusBps: 1000 });
    const approvalToken = await approveConversion(coord.buildInboundConsentPayload(q, PAYER), "agent");
    const r = await coord.convertInbound({ appId: q.appId, quoteId: q.quoteId, payer: PAYER, callerAgentId: "agent", idempotencyKey: "in1", approvalToken });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.credit.amountCredited).toBe(11_000n);
    expect(r.receipt.action).toBe("value.convert.inbound");
    expect(r.receipt.approvalNonce).toBe(approvalToken.message.nonce);
    expect(verifyReceipt(r.receipt, issuer.publicKeyPem)).toBe(true);
    expect(verifyReceipt({ ...r.receipt, responseHash: "x" }, issuer.publicKeyPem)).toBe(false);
    expect(pays[0]).toMatchObject({ payer: PAYER, appPoolAddress: gold.terms.appPoolAddress, amountOkrwMinor: 100n * OKRW });
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 60_000n, bonus: 1_000n });
  });

  it("inbound OKRW -> Hanbyeol Card POINT with +5% bonus", async () => {
    const { coord, card, approveConversion } = setup();
    const q = await card.getInboundQuote({ userId: "user-demo", amountInOkrwMinor: 1_000n * OKRW });
    expect(q.totalAmountOut).toBe(1_050n);
    const r = await coord.convertInbound({ appId: q.appId, quoteId: q.quoteId, payer: PAYER, callerAgentId: "agent", idempotencyKey: "in2", approvalToken: await approveConversion(coord.buildInboundConsentPayload(q, PAYER), "agent") });
    expect(r.ok).toBe(true);
    expect(await card.getBalance("user-demo")).toMatchObject({ available: 13_500n, bonus: 50n });
  });

  it("rejects inbound amounts above the per-tx cap", async () => {
    const { gold, card } = setup();
    await expect(gold.getInboundQuote({ userId: "u", amountInOkrwMinor: 100_001n * OKRW })).rejects.toThrow("INBOUND_CAP_EXCEEDED");
    await expect(card.getInboundQuote({ userId: "u", amountInOkrwMinor: 200_001n * OKRW })).rejects.toThrow("INBOUND_CAP_EXCEEDED");
    await expect(gold.getInboundQuote({ userId: "u", amountInOkrwMinor: 100_000n * OKRW })).resolves.toBeDefined();
  });

  it("fails closed without approval token", async () => {
    const { coord, gold, pays } = setup();
    const q = await gold.getInboundQuote({ userId: "user-demo", amountInOkrwMinor: OKRW });
    const r = await coord.convertInbound({ appId: q.appId, quoteId: q.quoteId, payer: PAYER, callerAgentId: "a", idempotencyKey: "k" });
    expect(r.ok).toBe(false);
    expect(pays).toHaveLength(0);
  });

  it("idempotent inbound retry does not double-credit", async () => {
    const { coord, gold, pays, approveConversion } = setup();
    const q = await gold.getInboundQuote({ userId: "user-demo", amountInOkrwMinor: 10n * OKRW });
    const payload = coord.buildInboundConsentPayload(q, PAYER);
    const a = await coord.convertInbound({ appId: q.appId, quoteId: q.quoteId, payer: PAYER, callerAgentId: "a", idempotencyKey: "dup", approvalToken: await approveConversion(payload, "a") });
    const b = await coord.convertInbound({ appId: q.appId, quoteId: q.quoteId, payer: PAYER, callerAgentId: "a", idempotencyKey: "dup", approvalToken: await approveConversion(payload, "a") });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) expect(b.credit.creditId).toBe(a.credit.creditId);
    expect(pays).toHaveLength(1);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 51_000n, bonus: 100n });
    const tx = ("0x" + "aa".repeat(32));
    expect((await gold.credit({ quoteId: q.quoteId, paymentTxHash: tx, idempotencyKey: "dup" })).amountCredited).toBe(1_100n);
    await expect(gold.credit({ quoteId: q.quoteId, paymentTxHash: tx, idempotencyKey: "other" })).rejects.toThrow("QUOTE_ALREADY_CREDITED");
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 51_000n, bonus: 100n });
  });

  it("credit failure triggers automatic OKRW refund from app pool to payer", async () => {
    const { coord, issuer, gold, refunds, approveConversion } = setup();
    const q = await gold.getInboundQuote({ userId: "user-demo", amountInOkrwMinor: 5n * OKRW });
    gold.simulateNextCreditFailure("ledger offline");
    const r = await coord.convertInbound({ appId: q.appId, quoteId: q.quoteId, payer: PAYER, callerAgentId: "a", idempotencyKey: "fail", approvalToken: await approveConversion(coord.buildInboundConsentPayload(q, PAYER), "a") });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.compensated).toBe(true);
    expect(r.error).toContain("ledger offline");
    expect(r.refundTxHash).toMatch(/^0x33/);
    expect(verifyReceipt(r.receipt!, issuer.publicKeyPem)).toBe(true);
    expect(refunds[0]).toMatchObject({ payer: PAYER, appPoolAddress: gold.terms.appPoolAddress, amountOkrwMinor: 5n * OKRW, idempotencyKey: "fail:refund" });
    expect((await gold.getBalance("user-demo")).available).toBe(50_000n);
  });

  it("inbound and outbound rates are separate; outbound still works", async () => {
    const { coord, gold, card, settles, approveConversion } = setup();
    expect(gold.terms).toMatchObject({ inboundRateNumerator: 100n, inboundRateDenominator: OKRW, outboundRateNumerator: OKRW, outboundRateDenominator: 100n });
    const inQ = await gold.getInboundQuote({ userId: "u", amountInOkrwMinor: OKRW });
    expect(inQ.totalAmountOut).toBe(110n);
    const outQ = await gold.getQuote({ userId: "user-demo", amountIn: 100n });
    expect(outQ.amountOutOkrwMinor).toBe(OKRW);
    expect((await card.getInboundQuote({ userId: "u", amountInOkrwMinor: OKRW })).totalAmountOut).toBe(1n); // 1.05 floored
    await expect(gold.getQuote({ userId: "user-demo", amountIn: 5_000_100n })).rejects.toThrow("OUTBOUND_CAP_EXCEEDED");
    const r = await coord.convert({ appId: outQ.appId, quoteId: outQ.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "o1", approvalToken: await approveConversion(coord.buildConsentPayload(outQ, RECIPIENT), "a") });
    expect(r.ok).toBe(true);
    expect(settles).toHaveLength(1);
  });
});
