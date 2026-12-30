import { describe, it, expect, vi } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { sha256Hex, type AppCapabilityManifest } from "@mobile-web3/shared";
import { App2AppRouter, ManifestRegistry, ReceiptIssuer, validateManifest, verifyReceipt, type PolicyEvaluator } from "../index.js";
import { ownerPolicy } from "./approval-fixture.js";

const pem = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "pem" }).toString();

function manifest(over: Partial<AppCapabilityManifest> = {}): AppCapabilityManifest {
  return {
    manifestVersion: "1.0",
    appId: "org.example.notes",
    name: "Notes",
    version: "1.0.0",
    publicKeyPem: pem,
    capabilities: [
      { action: "note.create", description: "Create note", category: "input", sensitivity: "private", requiresOwnerApproval: false, requiredFields: ["title"] },
      { action: "note.share", description: "Share note", category: "send", sensitivity: "private", requiresOwnerApproval: true, requiredFields: ["noteId"] },
    ],
    ...over,
  };
}

const base = { appId: "org.example.notes", callerAgentId: "agent-1", recipient: "bob" };

describe("manifest", () => {
  it("accepts valid manifest", () => expect(validateManifest(manifest()).valid).toBe(true));
  it("rejects bad version, appId, key, empty caps", () => {
    const r = validateManifest(manifest({ manifestVersion: "2.0" as "1.0", appId: "bad", publicKeyPem: "nope", capabilities: [] }));
    expect(r.valid).toBe(false);
    expect(r.errors.length).toBeGreaterThanOrEqual(4);
  });
  it("rejects duplicate actions and bad requiredFields", () => {
    const m = manifest();
    m.capabilities.push({ ...m.capabilities[0] });
    m.capabilities[1].requiredFields = ["a", "a"];
    const r = validateManifest(m);
    expect(r.errors.some((e) => e.includes("duplicate action"))).toBe(true);
    expect(r.errors.some((e) => e.includes("duplicates"))).toBe(true);
  });
  it("registry register/get/list/findCapability", () => {
    const reg = new ManifestRegistry();
    reg.register(manifest());
    expect(reg.get("org.example.notes")?.name).toBe("Notes");
    expect(reg.list()).toHaveLength(1);
    expect(reg.findCapability("org.example.notes", "note.share")?.category).toBe("send");
    expect(reg.findCapability("org.example.notes", "nope")).toBeUndefined();
    expect(() => reg.register(manifest({ appId: "x" }))).toThrow();
  });
});

describe("receipts", () => {
  it("issues verifiable receipts and detects tampering", () => {
    const issuer = new ReceiptIssuer();
    const r = issuer.issue({ appId: "a.b", action: "x", callerAgentId: "c", executionPath: "app2app-structured", request: { a: 1 }, response: { ok: 1 }, approvalNonce: "n1" });
    expect(r.requestHash).toBe(sha256Hex({ a: 1 }));
    expect(verifyReceipt(r)).toBe(true);
    expect(verifyReceipt(r, issuer.publicKeyPem)).toBe(true);
    expect(verifyReceipt({ ...r, responseHash: "00" })).toBe(false);
    expect(verifyReceipt({ ...r, executionPath: "phone-control-fallback" })).toBe(false);
    expect(verifyReceipt({ ...r, approvalNonce: undefined })).toBe(false);
    expect(verifyReceipt(r, new ReceiptIssuer().publicKeyPem)).toBe(false);
    expect(verifyReceipt({ ...r, signerPublicKeyPem: new ReceiptIssuer().publicKeyPem })).toBe(false);
    expect(verifyReceipt({ ...r, signature: "garbage" })).toBe(false);
  });
});

describe("router", () => {
  it("prefers structured handler over fallback", async () => {
    const router = new App2AppRouter();
    const fb = vi.fn(async () => "screen");
    router.registerApp(manifest(), { "note.create": async (p) => ({ id: "n1", title: p.title }) });
    router.setScreenControlFallback(fb);
    const res = await router.invoke({ ...base, action: "note.create", payload: { title: "hi" } });
    expect(res.ok).toBe(true);
    expect(res.executionPath).toBe("app2app-structured");
    expect(res.data).toEqual({ id: "n1", title: "hi" });
    expect(fb).not.toHaveBeenCalled();
    expect(verifyReceipt(res.receipt!, router.issuer.publicKeyPem)).toBe(true);
    expect(res.receipt!.responseHash).toBe(sha256Hex(res.data));
  });
  it("validates required fields", async () => {
    const router = new App2AppRouter();
    router.registerApp(manifest(), { "note.create": async () => 1 });
    const res = await router.invoke({ ...base, action: "note.create", payload: {} });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/MISSING_FIELDS: title/);
  });
  it("rejects handlers not declared in manifest", () => {
    expect(() => new App2AppRouter().registerApp(manifest(), { "x.y": async () => 1 })).toThrow();
  });
  it("uses screen-control fallback when capability absent", async () => {
    const router = new App2AppRouter();
    router.registerApp(manifest(), { "note.create": async () => 1 });
    router.setScreenControlFallback(async (req) => ({ via: "screen", action: req.action }));
    const res = await router.invoke({ appId: "org.other.app", action: "open.home", callerAgentId: "a", recipient: "self", payload: {} });
    expect(res.ok).toBe(true);
    expect(res.executionPath).toBe("phone-control-fallback");
    expect(res.receipt!.executionPath).toBe("phone-control-fallback");
    expect(verifyReceipt(res.receipt!)).toBe(true);
  });
  it("fails closed with no route", async () => {
    const res = await new App2AppRouter().invoke({ ...base, action: "open.home", payload: {} });
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/NO_ROUTE/);
    expect(res.receipt).toBeUndefined();
  });
  it("denies covert / lockscreen / OS bypass before any handler runs", async () => {
    const router = new App2AppRouter();
    const h = vi.fn(async () => 1);
    const fb = vi.fn(async () => 1);
    router.registerApp(manifest(), { "note.create": h });
    router.setScreenControlFallback(fb);
    for (const flag of ["covert", "bypassLockscreen", "bypassOsProtection"] as const) {
      const res = await router.invoke({ ...base, action: "note.create", payload: { title: "t" }, [flag]: true });
      expect(res.ok).toBe(false);
      const res2 = await router.invoke({ ...base, action: "unknown.read", payload: {}, [flag]: true });
      expect(res2.ok).toBe(false);
    }
    expect(h).not.toHaveBeenCalled();
    expect(fb).not.toHaveBeenCalled();
  });
  it("requires owner approval for high-risk actions and binds nonce in receipt", async () => {
    const { owner, policy } = ownerPolicy();
    const router = new App2AppRouter({ policy });
    const h = vi.fn(async () => ({ shared: true }));
    router.registerApp(manifest(), { "note.share": h });
    const payload = { noteId: "n1" };
    const denied = await router.invoke({ ...base, action: "note.share", payload });
    expect(denied.ok).toBe(false);
    expect(denied.error).toMatch(/REQUIRE_OWNER_APPROVAL/);
    const consent = { ...base, action: "note.share", actionType: "send" as const, payload, ttlSeconds: 60 };
    const tk = await owner.issueOneTimeApproval(consent);
    const ok = await router.invoke({ ...base, action: "note.share", payload, approvalToken: tk });
    expect(ok.ok).toBe(true);
    expect(ok.receipt!.approvalNonce).toBe(tk.message.nonce);
    const replay = await router.invoke({ ...base, action: "note.share", payload, approvalToken: tk });
    expect(replay.error).toMatch(/DENY_APPROVAL_REPLAYED/);
    const wrongRecipient = await router.invoke({ ...base, action: "note.share", payload, approvalToken: await owner.issueOneTimeApproval({ ...consent, recipient: "eve" }) });
    expect(wrongRecipient).toMatchObject({ ok: false, error: expect.stringMatching(/DENY_APPROVAL_PAYLOAD_MISMATCH/) });
    const expired = await router.invoke({ ...base, action: "note.share", payload, approvalToken: await owner.issueOneTimeApproval({ ...consent, now: 1_000 }) });
    expect(expired.error).toMatch(/DENY_APPROVAL_EXPIRED/);
    expect(h).toHaveBeenCalledTimes(1);
  });
  it("default policy denies high-risk actions even with a correctly signed approval", async () => {
    const { owner } = ownerPolicy();
    const router = new App2AppRouter();
    const h = vi.fn(async () => 1);
    router.registerApp(manifest(), { "note.share": h });
    const req = { ...base, action: "note.share", payload: { noteId: "n1" } };
    const approvalToken = await owner.issueOneTimeApproval({ ...req, actionType: "send", ttlSeconds: 60 });
    expect(await router.invoke({ ...req, approvalToken })).toMatchObject({ ok: false, error: expect.stringMatching(/APPROVAL_VERIFIER_NOT_CONFIGURED/) });
    expect(h).not.toHaveBeenCalled();
  });
  it("requires approval on fallback for inferred payment actions", async () => {
    const router = new App2AppRouter();
    const fb = vi.fn(async () => "paid");
    router.setScreenControlFallback(fb);
    const res = await router.invoke({ ...base, appId: "org.shop.app", action: "checkout.pay", payload: { amt: 1 } });
    expect(res.ok).toBe(false);
    expect(fb).not.toHaveBeenCalled();
  });
  it("enforces capability.requiresOwnerApproval even when injected policy allows", async () => {
    const allowAll: PolicyEvaluator = { evaluate: () => ({ decision: "allow", reasonCode: "OK", reason: "ok" }) };
    const m = manifest();
    m.capabilities[0].requiresOwnerApproval = true;
    const router = new App2AppRouter({ policy: allowAll });
    router.registerApp(m, { "note.create": async () => 1 });
    const res = await router.invoke({ ...base, action: "note.create", payload: { title: "t" } });
    expect(res.ok).toBe(false);
  });
  it("fails closed when injected policy throws or denies", async () => {
    const thrower: PolicyEvaluator = { evaluate: () => { throw new Error("boom"); } };
    const r1 = new App2AppRouter({ policy: thrower });
    r1.setScreenControlFallback(async () => 1);
    expect((await r1.invoke({ ...base, action: "open.x", payload: {} })).error).toMatch(/POLICY_ERROR/);
    const denier: PolicyEvaluator = { evaluate: async () => ({ decision: "deny", reasonCode: "NOPE", reason: "no" }) };
    const r2 = new App2AppRouter({ policy: denier });
    r2.setScreenControlFallback(async () => 1);
    expect((await r2.invoke({ ...base, action: "open.x", payload: {} })).error).toMatch(/NOPE/);
  });
  it("handler errors fail closed without receipt", async () => {
    const router = new App2AppRouter();
    router.registerApp(manifest(), { "note.create": async () => { throw new Error("x"); } });
    const res = await router.invoke({ ...base, action: "note.create", payload: { title: "t" } });
    expect(res.ok).toBe(false);
    expect(res.receipt).toBeUndefined();
  });
});
