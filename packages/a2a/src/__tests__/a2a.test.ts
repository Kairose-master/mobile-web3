import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sign } from "node:crypto";
import { agentIdHash, buildApp2AppDomain, signOwnerApproval, type DomainParams, type OwnerApprovalEnvelope, type OwnerApprovalMessage } from "@mobile-web3/protocol";
import { canonicalJson } from "@mobile-web3/shared";
import { zeroAddress } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  A2AConversionClient, A2AConversionServer, APP2APP_PROTOCOL_ID, APP2APP_SPEC_URL, ENVELOPE_KEY, ReplayGuard, SKILL_CONVERT, SKILL_QUOTE,
  buildConversionAgentCard, generateAgentKeyPair, signEnvelope, verifyEnvelopeSignature, type AgentKeyPair, type ConversionInput,
} from "../index.js";

const SERVER_ID = "agent:conversion";
const CLIENT_ID = "agent:wallet";
const clientKeys = generateAgentKeyPair();
const serverKeys = generateAgentKeyPair();
const ownerKey = generatePrivateKey();
const ownerAddress = privateKeyToAccount(ownerKey).address;
const deployment = { chainId: 31337, verifyingContract: "0x000000000000000000000000000000000000a221" } as const;
const recipient = "0x0000000000000000000000000000000000000001";

let seq = 0;
function issue(appId = "demo", amount = "10", options: {
  deployment?: Omit<DomainParams, "partnerId">;
  privateKey?: typeof ownerKey;
  message?: Partial<OwnerApprovalMessage>;
} = {}) {
  const domain = buildApp2AppDomain({ ...(options.deployment ?? deployment), partnerId: appId });
  const privateKey = options.privateKey ?? ownerKey;
  return signOwnerApproval({ privateKey, domain, message: {
    conversionId: agentIdHash(SERVER_ID), quoteHash: agentIdHash(`${appId}:${amount}`), partnerIdHash: domain.salt,
    owner: privateKeyToAccount(privateKey).address, agent: zeroAddress, agentIdHash: agentIdHash(CLIENT_ID),
    direction: 0, amountIn: amount, amountOut: amount, recipient, nonce: String(++seq),
    deadline: Math.floor(Date.now() / 1000) + 60, ...options.message,
  } });
}

function issueLegacy(keys: AgentKeyPair): OwnerApprovalEnvelope {
  const issuedAt = Date.now();
  const body = {
    version: "1", tokenId: "legacy", nonce: "legacy", actionType: "app2app", recipient: SERVER_ID,
    payloadHash: "h", scope: "convert", issuedAt, expiresAt: issuedAt + 60_000, issuerPublicKeyPem: keys.publicKeyPem,
  };
  return { ...body, signature: sign(null, Buffer.from(canonicalJson(body)), keys.privateKeyPem).toString("base64") } as unknown as OwnerApprovalEnvelope;
}

function verifyBinding(token: OwnerApprovalEnvelope, input: ConversionInput, senderAgentId: string): boolean {
  const message = token.message;
  return senderAgentId === CLIENT_ID && message.conversionId === agentIdHash(SERVER_ID) && message.recipient === recipient
    && message.quoteHash === agentIdHash(`${input.appId}:${input.amount}`) && message.direction === 0
    && message.amountIn === input.amount && message.amountOut === (input.okrwAmount ?? input.amount);
}

async function start(extra: Partial<ConstructorParameters<typeof A2AConversionServer>[0]> = {}) {
  const s = new A2AConversionServer({
    agentId: SERVER_ID, keyPair: serverKeys, maxOkrwPerConversion: "50000",
    trustedSenders: { [CLIENT_ID]: clientKeys.publicKeyPem },
    trustedOwnerAddress: ownerAddress,
    handlers: { verifyApproval: verifyBinding },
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
    const approvalToken = await issue("demo", "2000");
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "2000", approvalToken });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.task.state).toBe("completed");
      expect((r.task.result as any).receipt).toEqual({ status: "simulated" });
      expect(r.task.result).toMatchObject({ approvalNonce: approvalToken.message.nonce });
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
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "50001", approvalToken: await issue("demo", "50001") });
    expect(!r.ok && r.error.code).toBe("spending-limit-exceeded");
    expect(!r.ok && r.task?.state).toBe("failed");
    const q = await client.quote(SERVER_ID, { appId: "demo", amount: "1", okrwAmount: "60000" });
    expect(!q.ok && q.error.code).toBe("spending-limit-exceeded");
    for (const message of [{ amountOut: "50001" }, { direction: 1 as const, amountIn: "50001" }]) {
      const r = await client.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: await issue("demo", "10", { message }) });
      expect(!r.ok && r.error.code).toBe("spending-limit-exceeded");
    }
  });

  it("enforces the cumulative window cap so split requests cannot bypass it", async () => {
    const { s, c } = await start({ maxOkrwPerConversion: "1000", maxOkrwPerWindow: "2500", windowMs: 60_000 });
    extraServers.push(s);
    for (let i = 0; i < 5; i++) {
      const r = await c.convert(SERVER_ID, { appId: "demo", amount: "500", approvalToken: await issue("demo", "500") });
      expect(r.ok).toBe(true);
    }
    const over = await c.convert(SERVER_ID, { appId: "demo", amount: "1", approvalToken: await issue("demo", "1") });
    expect(!over.ok && over.error.code).toBe("window-limit-exceeded");
    expect(s.spentInWindow(CLIENT_ID)).toBe(2500n);
    // Default cap = 3x per-request limit.
    const d = await start({ maxOkrwPerConversion: "100" });
    extraServers.push(d.s);
    for (let i = 0; i < 3; i++) expect((await d.c.convert(SERVER_ID, { appId: "a", amount: "100", approvalToken: await issue("a", "100") })).ok).toBe(true);
    const r4 = await d.c.convert(SERVER_ID, { appId: "a", amount: "1", approvalToken: await issue("a", "1") });
    expect(!r4.ok && r4.error.code).toBe("window-limit-exceeded");
  });

  it("forbids self-approval by the calling agent or the server agent", async () => {
    const verifyApproval = vi.fn(() => true);
    const { s, c } = await start({ handlers: { verifyApproval } });
    extraServers.push(s);
    for (const keys of [clientKeys, serverKeys]) {
      const r = await c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: issueLegacy(keys) });
      expect(!r.ok && r.error.code).toBe("approval-invalid");
    }
    const token = await issue();
    const agentSigned = { ...token, scheme: "ed25519" as const, signature: `0x${sign(null, Buffer.from(canonicalJson(token.message)), clientKeys.privateKeyPem).toString("hex")}` as const };
    const r = await c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: agentSigned });
    expect(!r.ok && r.error.code).toBe("approval-invalid");
    expect(verifyApproval).not.toHaveBeenCalled();
  });

  it("rejects untrusted owners and forged signatures before any custom verifier", async () => {
    const verifyApproval = vi.fn(() => true);
    const { s, c } = await start({ handlers: { verifyApproval } });
    extraServers.push(s);
    const rogue = await issue("demo", "10", { privateKey: generatePrivateKey() });
    const r = await c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: rogue });
    expect(!r.ok && r.error.code).toBe("approval-untrusted-issuer");
    const legitimate = await issue();
    const forged = { ...legitimate, message: { ...legitimate.message, amountOut: "11" } };
    const f = await c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: forged });
    expect(!f.ok && f.error.code).toBe("approval-invalid");
    const impersonated = { ...rogue, message: { ...rogue.message, owner: ownerAddress } };
    const i = await c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: impersonated });
    expect(!i.ok && i.error.code).toBe("approval-invalid");
    expect(verifyApproval).not.toHaveBeenCalled();
  });

  it("checks the configured chain, contract, app salt, deadline and authenticated sender", async () => {
    const approvalDeployment = { chainId: 1, verifyingContract: recipient } as const;
    const verifyApproval = vi.fn(verifyBinding);
    const { s, c } = await start({ approvalDeployment, handlers: { verifyApproval } });
    extraServers.push(s);
    const cases = [
      [await issue("demo", "10", { deployment: { ...approvalDeployment, chainId: 2 } }), "approval-domain-mismatch"],
      [await issue("demo", "10", { deployment: { ...deployment, chainId: 1 } }), "approval-domain-mismatch"],
      [await issue("wrong-app", "10", { deployment: approvalDeployment }), "approval-domain-mismatch"],
      [await issue("demo", "10", { deployment: approvalDeployment, message: { deadline: 1 } }), "approval-expired"],
      [await issue("demo", "10", { deployment: approvalDeployment, message: { agentIdHash: agentIdHash("other-agent") } }), "approval-invalid"],
    ] as const;
    for (const [approvalToken, code] of cases) {
      const r = await c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken });
      expect(!r.ok && r.error.code).toBe(code);
    }
    expect(verifyApproval).not.toHaveBeenCalled();
    const approvalToken = await issue("demo", "10", { deployment: approvalDeployment });
    expect((await c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken })).ok).toBe(true);
    expect(verifyApproval).toHaveBeenCalledExactlyOnceWith(approvalToken, { appId: "demo", amount: "10", approvalToken }, CLIENT_ID);
  });

  it("rejects request binding mismatches without charging spend or burning the approval", async () => {
    const approvalToken = await issue();
    const before = server.spentInWindow(CLIENT_ID);
    const wrong = await client.convert(SERVER_ID, { appId: "demo", amount: "11", approvalToken });
    expect(!wrong.ok && wrong.error.code).toBe("approval-invalid");
    expect(server.spentInWindow(CLIENT_ID)).toBe(before);
    expect((await client.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken })).ok).toBe(true);
  });

  it("rejects concurrent and later reuse of an approval under fresh transport nonces", async () => {
    const verifyApproval = vi.fn(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
      return true;
    });
    const convert = vi.fn(() => ({ status: "done" }));
    const { s, c } = await start({ handlers: { verifyApproval, convert } });
    extraServers.push(s);
    const approvalToken = await issue();
    const input = { appId: "demo", amount: "10", approvalToken };
    const results = await Promise.all([c.convert(SERVER_ID, input), c.convert(SERVER_ID, input)]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)?.error.code).toBe("approval-replayed");
    const padded = { ...approvalToken, message: { ...approvalToken.message, nonce: `0${approvalToken.message.nonce}` } };
    const replay = await c.convert(SERVER_ID, { ...input, approvalToken: padded });
    expect(!replay.ok && replay.error.code).toBe("approval-replayed");
    expect(verifyApproval).toHaveBeenCalledTimes(1);
    expect(convert).toHaveBeenCalledTimes(1);
    expect(s.spentInWindow(CLIENT_ID)).toBe(10n);
  });

  it("fails closed without approval token or verifier", async () => {
    const r = await client.convert(SERVER_ID, { appId: "demo", amount: "10" });
    expect(!r.ok && r.error.code).toBe("approval-required");
    const verifyApproval = vi.fn(() => true);
    for (const options of [{ trustedOwnerAddress: undefined, handlers: { verifyApproval } }, { handlers: {} }]) {
      const n = await start(options);
      extraServers.push(n.s);
      const r2 = await n.c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: await issue() });
      expect(!r2.ok && r2.error.code).toBe("approval-verifier-not-configured");
    }
    expect(verifyApproval).not.toHaveBeenCalled();
    const v = await start({ handlers: { verifyApproval: () => { throw new Error("boom"); } } });
    extraServers.push(v.s);
    const r3 = await v.c.convert(SERVER_ID, { appId: "demo", amount: "10", approvalToken: await issue() });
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
