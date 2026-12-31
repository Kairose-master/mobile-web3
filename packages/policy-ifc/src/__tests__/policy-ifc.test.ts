import { describe, it, expect } from "vitest";
import type { ContextItem } from "@mobile-web3/shared";
import { hashQuote, signOwnerApproval } from "@mobile-web3/protocol";
import { generatePrivateKey } from "viem/accounts";
import { filterContextForModel, ApprovalAuthority, ApprovalVerifier, PolicyEngine, DEFAULT_MODEL_SAFE_SENSITIVITIES } from "../index.js";

const items: ContextItem[] = [
  { id: "1", source: "web", sensitivity: "public", content: "hello" },
  { id: "2", source: "notes", sensitivity: "internal", content: "memo" },
  { id: "3", source: "vault", sensitivity: "secret", content: "s3cr3t" },
  { id: "4", source: "health", sensitivity: "health", content: "bp 120/80" },
  { id: "5", source: "card", sensitivity: "payment", content: "4111" },
  { id: "6", source: "pw", sensitivity: "credentials", content: "hunter2" },
  { id: "7", source: "dm", sensitivity: "private", content: "hi" },
];

describe("IFC filter", () => {
  it("defaults to public+internal and never leaks restricted content", () => {
    expect([...DEFAULT_MODEL_SAFE_SENSITIVITIES]).toEqual(["public", "internal"]);
    const r = filterContextForModel(items);
    expect(r.allowedItems.map((i) => i.id)).toEqual(["1", "2"]);
    expect(r.redactedItems.map((i) => i.id)).toEqual(["3", "4", "5", "6", "7"]);
    const blob = JSON.stringify(r);
    for (const s of ["s3cr3t", "120/80", "4111", "hunter2"]) expect(blob).not.toContain(s);
    expect(r.auditLog).toHaveLength(7);
  });
  it("is deterministic and honors explicit allow-list", () => {
    expect(filterContextForModel(items, ["public"])).toEqual(filterContextForModel(items, ["public"]));
    expect(filterContextForModel(items, ["private"]).allowedItems.map((i) => i.id)).toEqual(["7"]);
  });
});

function ownerPair() {
  const owner = new ApprovalAuthority();
  const verifier = new ApprovalVerifier({ ownerAddress: owner.ownerAddress, deployment: owner.deployment });
  return { owner, verifier };
}

const address = "0x1111111111111111111111111111111111111111";
const otherAddress = "0x2222222222222222222222222222222222222222";

/** An outbound conversion context whose quote was issued at `issuedAt` and lives for 60 seconds. */
function conversion(quoteId: string, amountIn: string, issuedAt: number) {
  const fields = {
    protocolVersion: "1.0" as const, quoteId, partnerId: "app.test", userId: "user", direction: "outbound" as const,
    assetSymbol: "POINT", amountIn, amountOut: amountIn, rateNumerator: "1", rateDenominator: "1",
    appPoolAddress: otherAddress as `0x${string}`, issuedAt, expiresAt: issuedAt + 60,
  };
  return {
    actionType: "payment" as const, action: "value.convert", callerAgentId: "agent", recipient: address,
    payload: { quote: { ...fields, quoteHash: hashQuote(fields) } },
  };
}

describe("OwnerApproval", () => {
  const base = { actionType: "send" as const, appId: "org.example.notes", action: "note.share", callerAgentId: "agent", recipient: "alice", payload: { msg: "hi" } };
  it("accepts once, then rejects replay", async () => {
    const { owner, verifier } = ownerPair();
    const t = await owner.issueOneTimeApproval({ ...base, ttlSeconds: 60 });
    expect(await verifier.consumeApproval(t, base)).toEqual({ ok: true, nonce: t.message.nonce });
    expect(await verifier.consumeApproval(t, base)).toMatchObject({ ok: false, code: "APPROVAL_REPLAYED" });
  });
  it("treats equivalent decimal encodings as one nonce", async () => {
    const privateKey = generatePrivateKey();
    const owner = new ApprovalAuthority(privateKey);
    const verifier = new ApprovalVerifier({ ownerAddress: owner.ownerAddress, deployment: owner.deployment });
    const { domain, message } = await owner.issueOneTimeApproval({ ...base, ttlSeconds: 60 });
    const token = await signOwnerApproval({ privateKey, domain, message: { ...message, nonce: "1" } });
    expect(await verifier.consumeApproval(token, base)).toMatchObject({ ok: true, nonce: "1" });
    const padded = { ...token, message: { ...token.message, nonce: "01" } };
    expect(await verifier.consumeApproval(padded, base)).toMatchObject({ ok: false, code: "APPROVAL_REPLAYED" });
  });
  it("binds logical recipient, payload, action category, action, agent, and app", async () => {
    const { owner, verifier } = ownerPair();
    const t = await owner.issueOneTimeApproval({ ...base, ttlSeconds: 60 });
    for (const change of [{ recipient: "mallory" }, { payload: { msg: "x" } }, { actionType: "delete" as const }, { action: "note.send" }, { callerAgentId: "other-agent" }]) {
      expect(await verifier.consumeApproval(t, { ...base, ...change })).toMatchObject({ ok: false, code: "APPROVAL_PAYLOAD_MISMATCH" });
    }
    expect(await verifier.consumeApproval(t, { ...base, appId: "org.example.other" })).toMatchObject({ ok: false, code: "APPROVAL_DOMAIN_MISMATCH" });
    expect(await verifier.consumeApproval(t, base)).toMatchObject({ ok: true });
  });
  it("rejects a different address and honors the inclusive second-scale deadline", async () => {
    const { owner, verifier } = ownerPair();
    const ctx = { ...base, recipient: address, now: 1000 };
    const t = await owner.issueOneTimeApproval({ ...ctx, ttlSeconds: 60 });
    expect(t.message.deadline).toBe(61);
    expect(await verifier.consumeApproval(t, { ...ctx, recipient: otherAddress })).toMatchObject({ ok: false, code: "APPROVAL_RECIPIENT_MISMATCH" });
    expect(await verifier.consumeApproval(t, { ...ctx, now: 62_000 })).toMatchObject({ ok: false, code: "APPROVAL_EXPIRED" });
    expect(await verifier.consumeApproval(t, { ...ctx, now: 61_999 })).toMatchObject({ ok: true });
  });
  it.each([
    ["the same second", 1000],
    ["the next second", 1001],
  ])("reports an approval for another quote issued in %s as a mismatch", async (_label, otherIssuedAt) => {
    const { owner, verifier } = ownerPair();
    const now = 1_001_000;
    const quote = conversion("q-large", "9000", 1000);
    const other = conversion("q-small", "100", otherIssuedAt);
    const token = await owner.issueOneTimeApproval({ ...other, ttlSeconds: 120, now });
    expect(await verifier.consumeApproval(token, { ...quote, now })).toMatchObject({ ok: false, code: "APPROVAL_PAYLOAD_MISMATCH" });
    expect(verifier.isSpent(token.message.nonce)).toBe(false);
  });
  it("still rejects a matching approval that outlives its quote, and any approval once the quote has expired", async () => {
    const privateKey = generatePrivateKey();
    const owner = new ApprovalAuthority(privateKey);
    const verifier = new ApprovalVerifier({ ownerAddress: owner.ownerAddress, deployment: owner.deployment });
    const now = 1_001_000;
    const quote = conversion("q", "100", 1000);
    const { domain, message } = await owner.issueOneTimeApproval({ ...quote, ttlSeconds: 120, now });
    expect(message.deadline).toBe(1060);
    const tooLong = await signOwnerApproval({ privateKey, domain, message: { ...message, deadline: 1061 } });
    for (const at of [now, 1_061_000]) {
      expect(await verifier.consumeApproval(tooLong, { ...quote, now: at })).toMatchObject({ ok: false, code: "APPROVAL_EXPIRED" });
    }
    const other = await owner.issueOneTimeApproval({ ...conversion("q-later", "100", 1030), ttlSeconds: 120, now: 1_031_000 });
    expect(await verifier.consumeApproval(other, { ...quote, now: 1_061_000 })).toMatchObject({ ok: false, code: "APPROVAL_EXPIRED" });
    expect(verifier.isSpent(message.nonce)).toBe(false);
  });
  it("rejects tampered signed fields and foreign issuers", async () => {
    const { owner, verifier } = ownerPair();
    const ctx = { ...base, recipient: address };
    const t = await owner.issueOneTimeApproval({ ...ctx, ttlSeconds: 60 });
    expect(await verifier.consumeApproval({ ...t, message: { ...t.message, recipient: otherAddress } }, { ...ctx, recipient: otherAddress })).toMatchObject({ ok: false, code: "APPROVAL_BAD_SIGNATURE" });
    expect(await verifier.consumeApproval({ ...t, message: { ...t.message, deadline: t.message.deadline + 1 } }, ctx)).toMatchObject({ ok: false, code: "APPROVAL_BAD_SIGNATURE" });
    const other = new ApprovalAuthority();
    const foreign = await other.issueOneTimeApproval({ ...ctx, ttlSeconds: 60 });
    expect(await verifier.consumeApproval(foreign, ctx)).toMatchObject({ ok: false, code: "APPROVAL_UNTRUSTED_ISSUER" });
  });
});

const payment = (amountOkrwMinor: bigint) => ({ actionType: "payment" as const, recipient: address, payload: { amt: amountOkrwMinor.toString() }, amountOkrwMinor });

describe("PolicyEngine", () => {
  it("hard-denies covert / lockscreen / OS bypass even with approval", async () => {
    const { owner, verifier } = ownerPair();
    const e = new PolicyEngine({ authority: verifier });
    const r = { actionType: "read" as const, recipient: "x", payload: {} };
    const p = { ...r, actionType: "send" as const };
    const t = await owner.issueOneTimeApproval({ ...p, ttlSeconds: 60 });
    for (const [flag, reasonCode] of [["covert", "DENY_COVERT_OPERATION"], ["bypassLockscreen", "DENY_LOCKSCREEN_BYPASS"], ["bypassOsProtection", "DENY_OS_PROTECTION_BYPASS"]] as const) {
      expect(await e.evaluateActionPolicy({ ...r, [flag]: true })).toMatchObject({ decision: "deny", reasonCode });
      expect(await e.evaluateActionPolicy({ ...p, approvalToken: t, [flag]: true })).toMatchObject({ decision: "deny", reasonCode });
    }
    expect(verifier.isSpent(t.message.nonce)).toBe(false);
  });
  it("allows read/navigate/input", async () => {
    const e = new PolicyEngine();
    for (const a of ["read", "navigate", "input"] as const)
      expect((await e.evaluateActionPolicy({ actionType: a, recipient: "", payload: {} })).decision).toBe("allow");
  });
  it.each(["send", "delete"] as const)("fail-closed %s", async (actionType) => {
    const { owner, verifier } = ownerPair();
    const e = new PolicyEngine({ authority: verifier });
    const r = { actionType, recipient: "bob", payload: { id: 1 } };
    expect((await e.evaluateActionPolicy(r)).decision).toBe("require-owner-approval");
    const t = await owner.issueOneTimeApproval({ ...r, ttlSeconds: 60 });
    expect(await new PolicyEngine().evaluateActionPolicy({ ...r, approvalToken: t })).toMatchObject({ decision: "deny", reasonCode: "DENY_APPROVAL_VERIFIER_NOT_CONFIGURED" });
    expect(await e.evaluateActionPolicy({ ...r, payload: { id: 2 }, approvalToken: t })).toMatchObject({ decision: "deny", reasonCode: "DENY_APPROVAL_PAYLOAD_MISMATCH" });
    expect(await e.evaluateActionPolicy({ ...r, approvalToken: t })).toMatchObject({ decision: "allow", consumedNonce: t.message.nonce });
    expect((await e.evaluateActionPolicy({ ...r, approvalToken: t })).reasonCode).toBe("DENY_APPROVAL_REPLAYED");
  });
  it("enforces payment approval and spending caps", async () => {
    let now = 1_000_000;
    const { owner, verifier } = ownerPair();
    const e = new PolicyEngine({ authority: verifier, now: () => now, spendingLimits: { maxPerTxOkrwMinor: 100n, maxPerPeriodOkrwMinor: 150n, periodSeconds: 3600 } });
    const pay = async (amt: bigint) => {
      const r = payment(amt);
      return e.evaluateActionPolicy({ ...r, approvalToken: await owner.issueOneTimeApproval({ ...r, ttlSeconds: 60, now }) });
    };
    expect((await e.evaluateActionPolicy(payment(5n))).decision).toBe("require-owner-approval");
    expect((await pay(101n)).reasonCode).toBe("DENY_PER_TX_LIMIT");
    expect((await pay(100n)).decision).toBe("allow");
    expect((await pay(60n)).reasonCode).toBe("DENY_PER_PERIOD_LIMIT");
    expect((await pay(50n)).decision).toBe("allow");
    now += 3600_000;
    expect((await pay(100n)).decision).toBe("allow");
    expect((await e.evaluateActionPolicy({ actionType: "payment", recipient: address, payload: {} })).reasonCode).toBe("DENY_INVALID_AMOUNT");
  });
  it("charges one concurrent replay and enforces the period cap across distinct approvals", async () => {
    const now = 1_000_000;
    const { owner, verifier } = ownerPair();
    const e = new PolicyEngine({ authority: verifier, now: () => now, spendingLimits: { maxPerPeriodOkrwMinor: 100n, periodSeconds: 30 } });
    const approve = async (amount: bigint) => {
      const r = payment(amount);
      return { ...r, approvalToken: await owner.issueOneTimeApproval({ ...r, ttlSeconds: 60, now }) };
    };
    const same = await approve(30n);
    const replay = await Promise.all([e.evaluateActionPolicy(same), e.evaluateActionPolicy(same)]);
    expect(replay.map((r) => r.reasonCode).sort()).toEqual(["ALLOW_APPROVED", "DENY_APPROVAL_REPLAYED"]);
    expect(e.spentInCurrentPeriod()).toBe(30n);

    const distinct = await Promise.all([approve(50n), approve(50n)]);
    const capped = await Promise.all(distinct.map((r) => e.evaluateActionPolicy(r)));
    expect(capped.map((r) => r.reasonCode).sort()).toEqual(["ALLOW_APPROVED", "DENY_PER_PERIOD_LIMIT"]);
    expect(e.spentInCurrentPeriod()).toBe(80n);
    const denied = distinct[capped.findIndex((r) => r.decision === "deny")];
    expect(verifier.isSpent(denied.approvalToken.message.nonce)).toBe(false);
    expect(await e.evaluateActionPolicy({ ...denied, now: now + 30_000 })).toMatchObject({ decision: "allow", consumedNonce: denied.approvalToken.message.nonce });
  });
});
