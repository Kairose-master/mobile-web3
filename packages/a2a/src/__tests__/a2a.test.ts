import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { OneTimeApprovalToken } from "@mobile-web3/shared";
import {
  A2AConversionClient, A2AConversionServer, ReplayGuard, SKILL_CONVERT, SKILL_QUOTE,
  generateAgentKeyPair, signEnvelope, verifyEnvelopeSignature,
} from "../index.js";

const SERVER_ID = "agent:conversion";
const CLIENT_ID = "agent:wallet";
const clientKeys = generateAgentKeyPair();

const token = (over: Partial<OneTimeApprovalToken> = {}): OneTimeApprovalToken => ({
  version: "1", tokenId: "t1", nonce: "n-approval", actionType: "app2app" as any, recipient: SERVER_ID,
  payloadHash: "h", scope: "convert", issuedAt: Date.now(), expiresAt: Date.now() + 60_000,
  issuerPublicKeyPem: "pem", signature: "sig", ...over,
});

let server: A2AConversionServer;
let client: A2AConversionClient;

beforeAll(async () => {
  server = new A2AConversionServer({
    agentId: SERVER_ID,
    maxOkrwPerConversion: "50000",
    trustedSenders: { [CLIENT_ID]: clientKeys.publicKeyPem },
    handlers: { verifyApproval: (t) => t.signature === "sig" },
  });
  const baseUrl = await server.listen();
  client = new A2AConversionClient({ agentId: CLIENT_ID, keyPair: clientKeys, baseUrl });
});
afterAll(() => server.close());

describe("A2A conversion agent", () => {
  it("serves an @a2a-js/sdk AgentCard over local HTTP", async () => {
    const card = await client.discover();
    expect(card.name).toBe("Mobile-Web3 Conversion Agent");
    expect(card.skills.map((s) => s.id)).toEqual([SKILL_QUOTE, SKILL_CONVERT]);
    expect(card.supportedInterfaces[0].url).toMatch(/\/a2a$/);
  });

  it("handles a signed quote request", async () => {
    const r = await client.quote(SERVER_ID, { appId: "demo", amount: "1000" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.task.state).toBe("completed");
    expect(r.task.history).toEqual(["submitted", "working", "completed"]);
    expect((r.task.result as any).okrwAmount).toBe("1000");
    const g = await client.getTask(SERVER_ID, r.task.id);
    expect(g.ok && g.task.id).toBe(r.task.id);
  });

  it("handles a signed convert request with approval", async () => {
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "2000", approvalToken: token() });
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.task.state).toBe("completed");
  });

  it("rejects requests exceeding the spending limit", async () => {
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "50001", approvalToken: token() });
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe("spending-limit-exceeded");
      expect(r.task?.state).toBe("failed");
    }
  });

  it("rejects convert without approval token (fail closed)", async () => {
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "10" });
    expect(!r.ok && r.error.code).toBe("approval-required");
    const bad = await client.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: token({ signature: "x" }) });
    expect(!bad.ok && bad.error.code).toBe("approval-invalid");
  });

  it("fails closed when no approval verifier is configured", async () => {
    const s = new A2AConversionServer({ agentId: SERVER_ID, maxOkrwPerConversion: 100n });
    const env = signEnvelope({ method: "tasks/send", senderAgentId: CLIENT_ID, recipientAgentId: SERVER_ID, keyPair: clientKeys,
      payload: { skill: SKILL_CONVERT, input: { appId: "a", amount: "1", approvalToken: token() } } });
    const r = await s.handleEnvelope(env);
    expect(!r.ok && r.error.code).toBe("approval-unverifiable");
  });

  it("rejects tampered signatures", async () => {
    const env = client.buildEnvelope(SERVER_ID, "tasks/send", { skill: SKILL_QUOTE, input: { appId: "demo", amount: "1" } });
    const tampered = { ...env, payload: { skill: SKILL_QUOTE, input: { appId: "demo", amount: "999" } } };
    expect(verifyEnvelopeSignature(tampered)).toBe(false);
    const r = await client.postEnvelope(tampered);
    expect(!r.ok && r.error.code).toBe("invalid-signature");
    // Valid signature from an untrusted key is also rejected.
    const rogue = signEnvelope({ ...env, keyPair: generateAgentKeyPair() } as any);
    const r2 = await client.postEnvelope(rogue);
    expect(!r2.ok && r2.error.code).toBe("invalid-signature");
  });

  it("rejects replayed nonces", async () => {
    const env = client.buildEnvelope(SERVER_ID, "tasks/send", { skill: SKILL_QUOTE, input: { appId: "demo", amount: "5" } });
    expect((await client.postEnvelope(env)).ok).toBe(true);
    const r = await client.postEnvelope(env);
    expect(!r.ok && r.error.code).toBe("replayed-nonce");
  });

  it("ReplayGuard rejects stale timestamps and bounds cache", () => {
    const g = new ReplayGuard({ maxSkewMs: 1000, maxCacheSize: 2 });
    expect(g.check("a", "n", Date.now() - 5000)).toEqual({ ok: false, reason: "stale-timestamp" });
    for (const n of ["1", "2", "3"]) expect(g.check("a", n, Date.now()).ok).toBe(true);
    expect(g.size).toBe(2);
  });

  it("supports cancel transitions only for non-terminal tasks", async () => {
    const r = await client.quote(SERVER_ID, { appId: "demo", amount: "1" });
    if (!r.ok) throw new Error("expected ok");
    const c = await client.cancelTask(SERVER_ID, r.task.id);
    expect(!c.ok && c.error.code).toBe("task-not-cancelable");
  });
});
