import { describe, it, expect } from "vitest";
import type { ContextItem } from "@mobile-web3/shared";
import { filterContextForModel, ApprovalAuthority, PolicyEngine, DEFAULT_MODEL_SAFE_SENSITIVITIES } from "../index.js";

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

describe("ApprovalAuthority", () => {
  const base = { actionType: "send" as const, recipient: "alice", payload: { msg: "hi" } };
  it("accepts once, then rejects replay", () => {
    const a = new ApprovalAuthority();
    const t = a.issueOneTimeApproval({ ...base, scope: "s", ttlSeconds: 60 });
    expect(a.consumeApproval(t, base).ok).toBe(true);
    expect(a.consumeApproval(t, base)).toMatchObject({ ok: false, code: "APPROVAL_REPLAYED" });
  });
  it("rejects recipient/payload/action mismatch and expiry", () => {
    const a = new ApprovalAuthority();
    const t = a.issueOneTimeApproval({ ...base, scope: "s", ttlSeconds: 60, now: 1000 });
    expect(a.consumeApproval(t, { ...base, recipient: "mallory", now: 2000 })).toMatchObject({ code: "APPROVAL_RECIPIENT_MISMATCH" });
    expect(a.consumeApproval(t, { ...base, payload: { msg: "x" }, now: 2000 })).toMatchObject({ code: "APPROVAL_PAYLOAD_MISMATCH" });
    expect(a.consumeApproval(t, { ...base, actionType: "delete", now: 2000 })).toMatchObject({ code: "APPROVAL_ACTION_MISMATCH" });
    expect(a.consumeApproval(t, { ...base, now: 61_001 })).toMatchObject({ code: "APPROVAL_EXPIRED" });
    expect(a.consumeApproval(t, { ...base, now: 2000 }).ok).toBe(true);
  });
  it("rejects tampered fields and foreign issuers", () => {
    const a = new ApprovalAuthority();
    const t = a.issueOneTimeApproval({ ...base, scope: "s", ttlSeconds: 60 });
    expect(a.consumeApproval({ ...t, recipient: "mallory" }, { ...base, recipient: "mallory" })).toMatchObject({ code: "APPROVAL_BAD_SIGNATURE" });
    expect(a.consumeApproval({ ...t, expiresAt: t.expiresAt + 1e9 }, base)).toMatchObject({ code: "APPROVAL_BAD_SIGNATURE" });
    const other = new ApprovalAuthority();
    expect(a.consumeApproval(other.issueOneTimeApproval({ ...base, scope: "s", ttlSeconds: 60 }), base)).toMatchObject({ code: "APPROVAL_UNTRUSTED_ISSUER" });
  });
});

describe("PolicyEngine", () => {
  it("hard-denies covert / lockscreen / OS bypass even with approval", () => {
    const e = new PolicyEngine();
    const r = { actionType: "read" as const, recipient: "x", payload: {} };
    expect(e.evaluateActionPolicy({ ...r, covert: true }).reasonCode).toBe("DENY_COVERT_OPERATION");
    expect(e.evaluateActionPolicy({ ...r, bypassLockscreen: true }).reasonCode).toBe("DENY_LOCKSCREEN_BYPASS");
    expect(e.evaluateActionPolicy({ ...r, bypassOsProtection: true }).reasonCode).toBe("DENY_OS_PROTECTION_BYPASS");
    const p = { actionType: "send" as const, recipient: "x", payload: {} };
    const t = e.authority.issueOneTimeApproval({ ...p, scope: "s", ttlSeconds: 60 });
    expect(e.evaluateActionPolicy({ ...p, approvalToken: t, covert: true }).decision).toBe("deny");
  });
  it("allows read/navigate/input", () => {
    const e = new PolicyEngine();
    for (const a of ["read", "navigate", "input"] as const)
      expect(e.evaluateActionPolicy({ actionType: a, recipient: "", payload: {} }).decision).toBe("allow");
  });
  it.each(["send", "delete"] as const)("fail-closed %s", (actionType) => {
    const e = new PolicyEngine();
    const r = { actionType, recipient: "bob", payload: { id: 1 } };
    expect(e.evaluateActionPolicy(r).decision).toBe("require-owner-approval");
    const t = e.authority.issueOneTimeApproval({ ...r, scope: "s", ttlSeconds: 60 });
    expect(e.evaluateActionPolicy({ ...r, payload: { id: 2 }, approvalToken: t }).decision).toBe("deny");
    const ok = e.evaluateActionPolicy({ ...r, approvalToken: t });
    expect(ok.decision).toBe("allow");
    expect(ok.consumedNonce).toBe(t.nonce);
    expect(e.evaluateActionPolicy({ ...r, approvalToken: t }).reasonCode).toBe("DENY_APPROVAL_REPLAYED");
  });
  it("enforces payment approval and spending caps", () => {
    let now = 1_000_000;
    const e = new PolicyEngine({ now: () => now, spendingLimits: { maxPerTxOkrwMinor: 100n, maxPerPeriodOkrwMinor: 150n, periodSeconds: 3600 } });
    const pay = (amt: bigint) => {
      const r = { actionType: "payment" as const, recipient: "0xabc", payload: { amt: amt.toString() }, amountOkrwMinor: amt };
      return e.evaluateActionPolicy({ ...r, approvalToken: e.authority.issueOneTimeApproval({ ...r, scope: "pay", ttlSeconds: 60, now }) });
    };
    expect(e.evaluateActionPolicy({ actionType: "payment", recipient: "0xabc", payload: {}, amountOkrwMinor: 5n }).decision).toBe("require-owner-approval");
    expect(pay(101n).reasonCode).toBe("DENY_PER_TX_LIMIT");
    expect(pay(100n).decision).toBe("allow");
    expect(pay(60n).reasonCode).toBe("DENY_PER_PERIOD_LIMIT");
    expect(pay(50n).decision).toBe("allow");
    now += 3600_000;
    expect(pay(100n).decision).toBe("allow");
    expect(e.evaluateActionPolicy({ actionType: "payment", recipient: "0xabc", payload: {} }).reasonCode).toBe("DENY_INVALID_AMOUNT");
  });
});
