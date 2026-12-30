import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sign } from "node:crypto";
import type { OneTimeApprovalToken } from "@mobile-web3/shared";
import {
  A2AConversionClient, A2AConversionServer, APP2APP_PROTOCOL_ID, APP2APP_SPEC_URL, ENVELOPE_KEY, ReplayGuard, SKILL_CONVERT, SKILL_QUOTE,
  approvalTokenSigningBytes, buildConversionAgentCard, generateAgentKeyPair, signEnvelope, verifyEnvelopeSignature, type AgentKeyPair,
} from "../index.js";

const SERVER_ID = "agent:conversion";
const CLIENT_ID = "agent:wallet";
const clientKeys = generateAgentKeyPair();
const serverKeys = generateAgentKeyPair();
const userAuthority = generateAgentKeyPair();

let seq = 0;
function issue(keys: AgentKeyPair, over: Partial<OneTimeApprovalToken> = {}): OneTimeApprovalToken {
  const now = Date.now();
  const t: OneTimeApprovalToken = {
    version: "1", tokenId: `t${++seq}`, nonce: `n${seq}`, actionType: "app2app" as any, recipient: SERVER_ID,
    payloadHash: "h", scope: "convert", issuedAt: now, expiresAt: now + 60_000,
    issuerPublicKeyPem: keys.publicKeyPem, signature: "", ...over,
  };
  t.signature = sign(null, approvalTokenSigningBytes(t), keys.privateKeyPem).toString("base64");
  return t;
}

async function start(extra: Partial<ConstructorParameters<typeof A2AConversionServer>[0]> = {}) {
  const s = new A2AConversionServer({
    agentId: SERVER_ID, keyPair: serverKeys, maxOkrwPerConversion: "50000",
    trustedSenders: { [CLIENT_ID]: clientKeys.publicKeyPem },
    trustedApprovalAuthorityPublicKeyPem: userAuthority.publicKeyPem,
    ...extra,
  });
  const url = await s.listen();
  return { s, c: new A2AConversionClient({ agentId: CLIENT_ID, keyPair: clientKeys, baseUrl: url }), url };
}

let server: A2AConversionServer;
let client: A2AConversionClient;
let baseUrl: string;
const extraServers: A2AConversionServer[] = [];

beforeAll(async () => {
  ({ s: server, c: client, url: baseUrl } = await start({ maxOkrwPerWindow: "1000000" }));
});
afterAll(async () => {
  await server.close();
  for (const s of extraServers) await s.close();
});

describe("A2A conversion agent over real @a2a-js/sdk transport", () => {
  it("discovers the AgentCard via the SDK ClientFactory", async () => {
    const card = await client.discover();
    expect(card.name).toBe("Mobile-Web3 Conversion Agent");
    expect(card.skills.map((s) => s.id)).toEqual([SKILL_QUOTE, SKILL_CONVERT]);
    expect(card.supportedInterfaces[0].url).toBe(`${baseUrl}/a2a`);
    const legacyPath = await fetch(`${baseUrl}/.well-known/agent.json`);
    expect(legacyPath.status).toBe(200);
  });

  it("publishes App2App protocol metadata that survives card serialization", async () => {
    const card = buildConversionAgentCard({ baseUrl });
    expect(card.protocolVersion).toBe("1.0");
    expect(card.specUrl).toBe(APP2APP_SPEC_URL);
    expect(card).not.toHaveProperty("erc8004");

    const discovered = await client.discover();
    const ext = discovered.capabilities?.extensions.find((e) => e.uri === APP2APP_SPEC_URL);
    expect(ext).toBeDefined();
    expect(ext?.required ?? false).toBe(false); // the codec omits false on the wire
    expect(ext?.params).toEqual({ protocolId: APP2APP_PROTOCOL_ID, protocolVersion: "1.0", specUrl: APP2APP_SPEC_URL });
  });

  it("includes ERC-8004 metadata only when provided, marked as draft", () => {
    const erc8004 = { status: "draft" as const, registry: "eip155:31337:0x0000000000000000000000000000000000000001", agentId: "7" };
    const card = buildConversionAgentCard({ baseUrl, erc8004 });
    expect(card.erc8004).toEqual(erc8004);
    expect(card.capabilities?.extensions[0].params?.erc8004).toEqual(erc8004);
  });

  it("SendMessage quote + GetTask", async () => {
    const r = await client.quote(SERVER_ID, { appId: "demo", amount: "1000" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.task.state).toBe("completed");
    expect((r.task.result as any).okrwAmount).toBe("1000");
    const g = await client.getTask(SERVER_ID, r.task.id);
    expect(g.ok && g.task.id).toBe(r.task.id);
    expect(g.ok && g.task.state).toBe("completed");
  });

  it("SendMessage convert with a trusted user approval", async () => {
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "2000", approvalToken: issue(userAuthority) });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.task.state).toBe("completed");
      expect((r.task.result as any).receipt).toEqual({ status: "simulated" });
    }
  });

  it("also speaks A2A v0.3 JSON-RPC message/send", async () => {
    const env = client.buildEnvelope(SERVER_ID, "tasks/send", { skill: SKILL_QUOTE, input: { appId: "demo", amount: "7" } });
    const res = await fetch(`${baseUrl}/a2a`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "message/send", params: { message: {
        kind: "message", messageId: "m1", role: "user", parts: [{ kind: "data", data: { [ENVELOPE_KEY]: env } }],
      } } }),
    });
    const j: any = await res.json();
    expect(j.result?.status?.state).toBe("completed");
  });

  it("rejects requests above the per-request limit", async () => {
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "50001", approvalToken: issue(userAuthority) });
    expect(!r.ok && r.error.code).toBe("spending-limit-exceeded");
    expect(!r.ok && r.task?.state).toBe("failed");
    const q = await client.quote(SERVER_ID, { appId: "demo", amount: "1", okrwAmount: "60000" });
    expect(!q.ok && q.error.code).toBe("spending-limit-exceeded");
  });

  it("enforces the cumulative window cap so split requests cannot bypass it", async () => {
    const { s, c } = await start({ maxOkrwPerConversion: "1000", maxOkrwPerWindow: "2500", windowMs: 60_000 });
    extraServers.push(s);
    for (let i = 0; i < 5; i++) {
      const r = await c.convert(SERVER_ID, { appId: "demo", amount: "500", approvalToken: issue(userAuthority) });
      expect(r.ok).toBe(true);
    }
    const over = await c.convert(SERVER_ID, { appId: "demo", amount: "1", approvalToken: issue(userAuthority) });
    expect(!over.ok && over.error.code).toBe("window-limit-exceeded");
    expect(s.spentInWindow(CLIENT_ID)).toBe(2500n);
    // Default cap = 3x per-request limit.
    const d = await start({ maxOkrwPerConversion: "100" });
    extraServers.push(d.s);
    for (let i = 0; i < 3; i++) expect((await d.c.convert(SERVER_ID, { appId: "a", amount: "100", approvalToken: issue(userAuthority) })).ok).toBe(true);
    const r4 = await d.c.convert(SERVER_ID, { appId: "a", amount: "1", approvalToken: issue(userAuthority) });
    expect(!r4.ok && r4.error.code).toBe("window-limit-exceeded");
  });

  it("forbids self-approval by the calling agent or the server agent", async () => {
    const bySender = await client.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: issue(clientKeys) });
    expect(!bySender.ok && bySender.error.code).toBe("self-approval-forbidden");
    const byServer = await client.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: issue(serverKeys) });
    expect(!byServer.ok && byServer.error.code).toBe("self-approval-forbidden");
    // Even with a permissive custom verifier, self-approval is rejected.
    const p = await start({ trustedApprovalAuthorityPublicKeyPem: undefined, handlers: { verifyApproval: () => true } });
    extraServers.push(p.s);
    const r = await p.c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: issue(clientKeys) });
    expect(!r.ok && r.error.code).toBe("self-approval-forbidden");
  });

  it("rejects untrusted approval issuers and forged approval signatures", async () => {
    const rogue = generateAgentKeyPair();
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: issue(rogue) });
    expect(!r.ok && r.error.code).toBe("approval-untrusted-issuer");
    const forged = { ...issue(userAuthority), scope: "tampered" };
    const f = await client.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: forged });
    expect(!f.ok && f.error.code).toBe("approval-invalid");
  });

  it("fails closed without approval token or verifier", async () => {
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "10" });
    expect(!r.ok && r.error.code).toBe("approval-required");
    const n = await start({ trustedApprovalAuthorityPublicKeyPem: undefined });
    extraServers.push(n.s);
    const r2 = await n.c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: issue(userAuthority) });
    expect(!r2.ok && r2.error.code).toBe("approval-verifier-not-configured");
    const v = await start({ handlers: { verifyApproval: () => { throw new Error("boom"); } } });
    extraServers.push(v.s);
    const r3 = await v.c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: issue(userAuthority) });
    expect(!r3.ok && r3.error.code).toBe("approval-invalid");
  });

  it("rejects replayed nonces", async () => {
    const env = client.buildEnvelope(SERVER_ID, "tasks/send", { skill: SKILL_QUOTE, input: { appId: "demo", amount: "5" } });
    expect((await client.sendEnvelope(env)).ok).toBe(true);
    const r = await client.sendEnvelope(env);
    expect(!r.ok && r.error.code).toBe("replayed-nonce");
  });

  it("rejects untrusted senders and invalid signatures", async () => {
    const stranger = new A2AConversionClient({ agentId: "agent:stranger", keyPair: generateAgentKeyPair(), baseUrl });
    const u = await stranger.quote(SERVER_ID, { appId: "demo", amount: "1" });
    expect(!u.ok && u.error.code).toBe("untrusted-sender");

    const env = client.buildEnvelope(SERVER_ID, "tasks/send", { skill: SKILL_QUOTE, input: { appId: "demo", amount: "1" } });
    const tampered = { ...env, payload: { skill: SKILL_QUOTE, input: { appId: "demo", amount: "999" } } };
    expect(verifyEnvelopeSignature(tampered)).toBe(false);
    const t = await client.sendEnvelope(tampered);
    expect(!t.ok && t.error.code).toBe("invalid-signature");
    // Valid signature but from a key other than the allowlisted one.
    const impostor = signEnvelope({ method: "tasks/send", senderAgentId: CLIENT_ID, recipientAgentId: SERVER_ID,
      payload: env.payload, keyPair: generateAgentKeyPair() });
    const i = await client.sendEnvelope(impostor);
    expect(!i.ok && i.error.code).toBe("invalid-signature");
  });

  it("GetTask/CancelTask require a valid envelope from the task owner", async () => {
    const r = await client.quote(SERVER_ID, { appId: "demo", amount: "1" });
    if (!r.ok) throw new Error("expected ok");
    const stranger = new A2AConversionClient({ agentId: "agent:stranger", keyPair: generateAgentKeyPair(), baseUrl });
    const g = await stranger.getTask(SERVER_ID, r.task.id);
    expect(!g.ok && g.error.code).toBe("untrusted-sender");
    const env = client.buildEnvelope(SERVER_ID, "tasks/get", { taskId: r.task.id });
    expect((await client.getTask(SERVER_ID, r.task.id, env)).ok).toBe(true);
    const replay = await client.getTask(SERVER_ID, r.task.id, env);
    expect(!replay.ok && replay.error.code).toBe("replayed-nonce");
    const c = await client.cancelTask(SERVER_ID, r.task.id);
    expect(c.ok).toBe(false);
  });

  it("ReplayGuard rejects stale timestamps and bounds cache", () => {
    const g = new ReplayGuard({ maxSkewMs: 1000, maxCacheSize: 2 });
    expect(g.check("a", "n", Date.now() - 5000)).toEqual({ ok: false, reason: "stale-timestamp" });
    for (const n of ["1", "2", "3"]) expect(g.check("a", n, Date.now()).ok).toBe(true);
    expect(g.size).toBe(2);
  });
});
