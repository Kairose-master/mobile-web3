import { describe, it, expect } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { sha256Hex, type OneTimeApprovalToken } from "@mobile-web3/shared";
import {
  App2AppRouter, ConversionCoordinator, DefaultFailClosedEvaluator, ReceiptIssuer, createHanbyeolCardApp,
  createStarlightQuestApp, verifyReceipt, type OkrwPoolSettler,
} from "../index.js";

const pem = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();
const RECIPIENT = ("0x" + "ab".repeat(20)) as `0x${string}`;
const OTHER = ("0x" + "cd".repeat(20)) as `0x${string}`;

function token(recipient: string, payload: unknown): OneTimeApprovalToken {
  return { version: "1", tokenId: "t", nonce: "n-" + Math.random(), actionType: "payment", recipient, payloadHash: sha256Hex(payload), scope: "value.convert", issuedAt: Date.now(), expiresAt: Date.now() + 60_000, issuerPublicKeyPem: pem, signature: "sig" };
}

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
  const coord = new ConversionCoordinator({ receiptIssuer: issuer, policyEvaluator: new DefaultFailClosedEvaluator(), settler });
  const gold = createStarlightQuestApp();
  const card = createHanbyeolCardApp();
  coord.registerApp(gold);
  coord.registerApp(card);
  return { coord, issuer, gold, card, calls };
}

describe("value conversion", () => {
  it("Starlight Quest GOLD -> OKRW happy path with verifiable receipt", async () => {
    const { coord, issuer, gold, calls } = setup();
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 1_000n });
    expect(q.amountOutOkrwMinor).toBe(10n * 10n ** 18n);
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "agent", idempotencyKey: "k1", approvalToken: token(RECIPIENT, coord.buildConsentPayload(q, RECIPIENT)) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.hold.status).toBe("committed");
    expect(verifyReceipt(r.receipt, issuer.publicKeyPem)).toBe(true);
    expect(verifyReceipt({ ...r.receipt, responseHash: "x" })).toBe(false);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 49_000n, held: 0n });
    expect(calls).toHaveLength(1);
  });

  it("Hanbyeol Card POINT -> OKRW happy path", async () => {
    const { coord, card } = setup();
    const q = await card.getQuote({ userId: "user-demo", amountIn: 2_500n });
    expect(q.amountOutOkrwMinor).toBe(2_500n * 10n ** 18n);
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "agent", idempotencyKey: "k2", approvalToken: token(RECIPIENT, coord.buildConsentPayload(q, RECIPIENT)) });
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
    const { coord, gold } = setup();
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 10n, now: 1_000 });
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "e", approvalToken: token(RECIPIENT, coord.buildConsentPayload(q, RECIPIENT)), now: q.expiresAt + 1 });
    expect(r).toMatchObject({ ok: false, error: "QUOTE_EXPIRED" });
    await expect(gold.hold({ quoteId: q.quoteId, idempotencyKey: "e2", now: q.expiresAt + 1 })).rejects.toThrow(/QUOTE_EXPIRED/);
  });

  it("fails closed on tampered recipient or missing approval", async () => {
    const { coord, gold, calls } = setup();
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 10n });
    const tok = token(RECIPIENT, coord.buildConsentPayload(q, RECIPIENT));
    const tampered = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: OTHER, callerAgentId: "a", idempotencyKey: "t", approvalToken: tok });
    expect(tampered.ok).toBe(false);
    const missing = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "m" });
    expect(missing.ok).toBe(false);
    expect(calls).toHaveLength(0);
    expect(await gold.getBalance("user-demo")).toMatchObject({ available: 50_000n, held: 0n });
  });

  it("settlement failure auto-releases the hold", async () => {
    const { coord, issuer, gold } = setup(true);
    const q = await gold.getQuote({ userId: "user-demo", amountIn: 50_000n });
    const r = await coord.convert({ appId: q.appId, quoteId: q.quoteId, recipient: RECIPIENT, callerAgentId: "a", idempotencyKey: "f", approvalToken: token(RECIPIENT, coord.buildConsentPayload(q, RECIPIENT)) });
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
