import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { SIMULATION_APPROVAL_DEPLOYMENT } from "@mobile-web3/policy-ifc";
import { hashQuote, validateOwnerApproval, verifyOwnerApproval, type OwnerApprovalEnvelope, type TypedDataVerifier } from "@mobile-web3/protocol";
import { createLocalSimulationRuntime, createMobileWeb3McpServer, DEFAULT_QUOTE_TTL_SEC, parseOwnerAddress } from "../index.js";
import { resolveMcpCliConfig } from "../config.js";
import { formatOkrw, runOwnerSigner } from "../owner-signer.js";

const appId = "app.starlight.quest", userId = "user-demo", callerAgentId = "agent";
const other = `0x${"b2".repeat(20)}`;
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(process.cwd(), ".mw3-owner-test-")); });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

async function signer(args: string[], stdin = "") {
  let out = "", err = "";
  const code = await runOwnerSigner(args, { stdout: (s) => { out += s; }, stderr: (s) => { err += s; }, readStdin: () => stdin });
  return { code, out, err };
}
async function newKey(name = "owner.key") {
  const keyfile = join(dir, name);
  const r = await signer(["keygen", "--out", keyfile]);
  expect(r.code, r.err).toBe(0);
  return { keyfile, ownerAddress: parseOwnerAddress(r.out) };
}
async function sign(keyfile: string, quote: unknown): Promise<OwnerApprovalEnvelope> {
  const r = await signer(["sign", "--key", keyfile], JSON.stringify(quote));
  expect(r.code, r.err).toBe(0);
  return JSON.parse(r.out);
}
async function setup(ownerAddress?: `0x${string}`, quoteTtlSec?: number, publicClient?: TypedDataVerifier) {
  const rt = createLocalSimulationRuntime({ ownerAddress, quoteTtlSec, publicClient });
  const server = createMobileWeb3McpServer({ coordinator: rt.coordinator, apps: rt.apps });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "owner-test", version: "0" });
  await client.connect(ct);
  let seq = 0;
  const raw = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const call = async (name: string, args: Record<string, unknown>) => {
    const r = await raw(name, args);
    return { isError: r.isError === true, ...(r.structuredContent as any) };
  };
  const args = { appId, userId, callerAgentId, amountIn: "1000", recipient: rt.userWallet };
  return {
    rt,
    rawQuote: () => raw("get_outbound_quote", args),
    quote: () => call("get_outbound_quote", args),
    inbound: () => call("get_inbound_quote", { appId, userId, callerAgentId, amountInOkrwMinor: "10000000000000000000", payer: rt.userWallet }),
    convert: (q: any, approval?: unknown, over = {}) => call(`request_${q.quote.direction}_conversion`, {
      appId, callerAgentId, quoteId: q.quote.quoteId, idempotencyKey: `k-${++seq}`, approval,
      ...(q.quote.direction === "outbound" ? { recipient: rt.userWallet } : { payer: rt.userWallet }), ...over,
    }),
    available: async () => (await call("get_balance", { appId, userId })).available,
  };
}

describe("MCP v1 OwnerApproval and external signer", () => {
  it("settles both ways, pins the owner, binds the inbound payer and rejects replay", async () => {
    const { keyfile, ownerAddress } = await newKey(), s = await setup(ownerAddress);
    expect(s.rt.ownerAuthority).not.toHaveProperty("issueOneTimeApproval");
    const out = await s.quote(), approval = await sign(keyfile, out);
    expect(validateOwnerApproval(approval)).toEqual({ valid: true });
    expect(await verifyOwnerApproval(approval, { ...SIMULATION_APPROVAL_DEPLOYMENT, partnerId: appId })).toEqual({ valid: true });
    expect(approval.message.quoteHash).toBe(hashQuote(out.quote));
    expect((await s.convert(out)).error).toBe("REQUIRE_OWNER_APPROVAL");
    expect((await s.convert(out, approval)).result.ok).toBe(true);
    expect((await s.convert(out, approval)).error).toBe("QUOTE_ALREADY_USED");
    expect((await s.convert(await s.quote(), approval)).error).toBe("DENY_APPROVAL_REPLAYED");
    expect(await s.available()).toBe("49000");
    const inn = await s.inbound(), inbound = await sign(keyfile, inn);
    expect((await s.convert(inn, inbound, { payer: other })).error).toBe("DENY_APPROVAL_PAYLOAD_MISMATCH");
    expect((await s.convert(inn, inbound)).result.ok).toBe(true);
    expect(await s.available()).toBe("50000");
  });

  it("settles for a contract wallet owner with a variable-length ERC-1271 signature", async () => {
    const wallet = parseOwnerAddress(`0x${"C1".repeat(20)}`);
    expect(resolveMcpCliConfig(["--owner-address", wallet]).ownerAddress).toBe(wallet);
    const signature = `0x${"ab".repeat(200)}` as const;
    const verifyTypedData = vi.fn<TypedDataVerifier["verifyTypedData"]>(async (p) => p.address === wallet && p.signature === signature);
    const s = await setup(wallet, undefined, { verifyTypedData });
    const { keyfile } = await newKey();
    // The local signer only has EOA keys, so replace its owner and signature with the wallet's.
    const walletApproval = async (q: unknown) => {
      const approval = await sign(keyfile, q);
      return { ...approval, message: { ...approval.message, owner: wallet }, signature };
    };
    const q = await s.quote(), approval = await walletApproval(q);

    expect((await s.convert(q, { ...approval, signature: `0x${"cd".repeat(300)}` })).error).toBe("DENY_APPROVAL_BAD_SIGNATURE");
    verifyTypedData.mockRejectedValueOnce(new Error("execution reverted"));
    expect((await s.convert(q, approval)).error).toBe("DENY_APPROVAL_BAD_SIGNATURE");
    for (const bad of ["0x", "0xabc", `0x${"ab".repeat(2048)}`]) expect((await s.convert(q, { ...approval, signature: bad })).isError).toBe(true);
    expect(await s.available()).toBe("50000");

    expect((await s.convert(q, approval)).result.ok).toBe(true);
    expect((await s.convert(await s.quote(), approval)).error).toBe("DENY_APPROVAL_REPLAYED");
    expect(await s.available()).toBe("49000");
    const inn = await s.inbound();
    expect((await s.convert(inn, await walletApproval(inn))).result.ok).toBe(true);

    // Without a client the server cannot check the wallet, so it refuses.
    const offline = await setup(wallet), quote = await offline.quote();
    expect((await offline.convert(quote, await walletApproval(quote))).error).toBe("DENY_APPROVAL_BAD_SIGNATURE");
  });

  it("rejects legacy shapes, foreign signers and relabelled signers", async () => {
    const trusted = await newKey(), wrong = await newKey("other.key"), s = await setup(trusted.ownerAddress);
    const q = await s.quote(), forged = await sign(wrong.keyfile, q);
    expect((await s.convert(q, forged)).error).toBe("DENY_APPROVAL_UNTRUSTED_ISSUER");
    expect((await s.convert(q, { ...forged, message: { ...forged.message, owner: trusted.ownerAddress } })).error).toBe("DENY_APPROVAL_BAD_SIGNATURE");
    const legacy = { version: "1", actionType: "payment", signature: "legacy-base64", issuerPublicKeyPem: "legacy-SPKI" };
    expect((await s.convert(q, legacy)).isError).toBe(true);
    expect((await s.convert(q, undefined, { approvalToken: legacy })).isError).toBe(true);
    expect((await s.convert(q, { ...forged, scheme: "ed25519", signature: `0x${"00".repeat(64)}` })).isError).toBe(true);
    expect(await s.available()).toBe("50000");
    const locked = await setup(), quote = await locked.quote();
    expect((await locked.convert(quote, await sign(trusted.keyfile, quote))).error).toBe("DENY_APPROVAL_VERIFIER_NOT_CONFIGURED");
  });

  it("rejects altered quotes, signatures, domains, recipients, and agents without consuming the approval", async () => {
    const { keyfile, ownerAddress } = await newKey(), s = await setup(ownerAddress);
    const q = await s.quote(), good = await sign(keyfile, q);
    const altered = { ...q.quote, amountIn: "1" };
    const lied = await sign(keyfile, { ...q, quote: { ...altered, quoteHash: hashQuote(altered) } });
    expect((await s.convert(q, lied)).error).toBe("DENY_APPROVAL_PAYLOAD_MISMATCH");
    expect((await s.convert(q, { ...good, message: { ...good.message, deadline: good.message.deadline + 1 } })).error).toBe("DENY_APPROVAL_BAD_SIGNATURE");
    expect((await s.convert(q, { ...good, domain: { ...good.domain, chainId: 1 } })).error).toBe("DENY_APPROVAL_DOMAIN_MISMATCH");
    expect((await s.convert(q, good, { recipient: other })).error).toBe("DENY_APPROVAL_RECIPIENT_MISMATCH");
    expect((await s.convert(q, good, { callerAgentId: "other-agent" })).error).toBe("DENY_APPROVAL_PAYLOAD_MISMATCH");
    expect((await s.convert(await s.quote(), good)).error).toBe("DENY_APPROVAL_PAYLOAD_MISMATCH");
    expect((await s.convert(q, good)).result.ok).toBe(true);
  });

  it.each([undefined, 20])("enforces quote TTL (%s)", async (ttl) => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
    const { keyfile, ownerAddress } = await newKey(), s = await setup(ownerAddress, ttl);
    const q = await s.quote(), inn = await s.inbound(), late = await s.quote();
    for (const x of [q, inn]) expect(x.quote.expiresAt - x.quote.issuedAt).toBe(ttl ?? DEFAULT_QUOTE_TTL_SEC);
    vi.setSystemTime(q.quote.expiresAt * 1000 - 1000);
    const approval = await sign(keyfile, q), lateApproval = await sign(keyfile, late);
    expect(approval.message.deadline).toBeLessThanOrEqual(q.quote.expiresAt);
    expect((await s.convert(q, approval)).result.ok).toBe(true);
    vi.setSystemTime(q.quote.expiresAt * 1000 + 1000);
    expect((await s.convert(late, lateApproval)).error).toBe("QUOTE_EXPIRED");
    expect(await signer(["sign", "--key", keyfile], JSON.stringify(late))).toMatchObject({ code: 1, out: "", err: expect.stringMatching(/expired/) });
  });

  it("resolves owner address flags, files and env; rejects legacy, malformed or ambiguous settings", () => {
    const file = join(dir, "owner.address");
    writeFileSync(file, `${other}\n`);
    const flags = ["--owner-address", other];
    for (const cfg of [resolveMcpCliConfig(flags), resolveMcpCliConfig(["--owner-address-file", file], { MOBILE_WEB3_OWNER_ADDRESS: `0x${"01".repeat(20)}` }), resolveMcpCliConfig([], { MOBILE_WEB3_OWNER_ADDRESS_FILE: file }), resolveMcpCliConfig([], { MOBILE_WEB3_OWNER_ADDRESS: other })]) expect(cfg.ownerAddress).toBe(other);
    expect(resolveMcpCliConfig(["--quote-ttl-sec", "10"], { MOBILE_WEB3_QUOTE_TTL_SEC: "20" }).quoteTtlSec).toBe(10);
    expect(resolveMcpCliConfig([], { MOBILE_WEB3_QUOTE_TTL_SEC: "20" }).quoteTtlSec).toBe(20);
    for (const bad of ["!", "", `0x${"00".repeat(20)}`, `0x${"ab".repeat(32)}`, "-----BEGIN PUBLIC KEY-----"]) expect(() => parseOwnerAddress(bad)).toThrow(/EVM address/);
    expect(() => resolveMcpCliConfig([], { MOBILE_WEB3_OWNER_PUBLIC_KEY: "legacy" })).toThrow(/Legacy/);
    expect(() => resolveMcpCliConfig([...flags, "--owner-address-file", file])).toThrow(/not both/);
    expect(() => resolveMcpCliConfig(["--owner-public-key", "legacy"])).toThrow();
    for (const bad of ["0", "1.5", "abc", "", "3601"]) expect(() => resolveMcpCliConfig([`--quote-ttl-sec=${bad}`])).toThrow(/TTL/);
    for (const bad of [0, 1.5, NaN, 3601]) expect(() => createLocalSimulationRuntime({ quoteTtlSec: bad })).toThrow(/quoteTtlSec/);
  });

  it("requires keygen --out, prints only the address, never overwrites and rejects loose permissions", async () => {
    expect(await signer(["keygen"])).toMatchObject({ code: 1, out: "" });
    const { keyfile, ownerAddress } = await newKey();
    if (process.platform !== "win32") expect(statSync(keyfile).mode & 0o777).toBe(0o600);
    expect(await signer(["address", "--key", keyfile])).toMatchObject({ code: 0, out: `${ownerAddress}\n` });
    expect((await signer(["keygen", "--out", keyfile])).code).toBe(1);
    expect((await signer(["address", "--key", keyfile])).out.trim()).toBe(ownerAddress);
    if (process.platform !== "win32") {
      chmodSync(keyfile, 0o644);
      expect(await signer(["address", "--key", keyfile])).toMatchObject({ code: 1, out: "", err: expect.stringMatching(/0600/) });
    }
    for (const args of [[], ["toString"], ["sign"], ["address", "--key", join(dir, "missing")]]) expect((await signer(args)).code).toBe(1);
    expect((await signer(["--help"])).code).toBe(0);
  });

  it("accepts all full quote encodings, displays signed terms, and rejects inconsistent or unsafe data", async () => {
    const { keyfile, ownerAddress } = await newKey(), s = await setup(ownerAddress), raw = await s.rawQuote();
    const q = raw.structuredContent as any, inn = await s.inbound();
    const file = join(dir, "quote.json"), args = ["sign", "--key", keyfile];
    writeFileSync(file, JSON.stringify(q));
    for (const run of await Promise.all([
      signer([...args, "--quote", JSON.stringify(q)]), signer([...args, "--quote", file]), signer([...args, "--quote", "-"], JSON.stringify(q)),
      signer(args, JSON.stringify(raw)), signer(args, JSON.stringify({ content: raw.content })),
    ])) {
      expect(run.code, run.err).toBe(0);
      expect(JSON.parse(run.out).message.quoteHash).toBe(q.quote.quoteHash);
      for (const part of ["outbound", appId, "1000 GOLD", "10 OKRW", s.rt.userWallet, new Date(q.quote.expiresAt * 1000).toISOString()]) expect(run.err).toContain(part);
    }
    expect((await signer(args, JSON.stringify(inn))).err).toContain("1000 GOLD + 100 non-convertible bonus");
    for (const bad of [[], {}, q.quote, { ...q, quote: { ...q.quote, quoteId: "altered" } },
      { ...q, quote: { ...q.quote, hidden: "x" } }, { ...inn, approvalRequest: { ...inn.approvalRequest, recipient: other } },
      { ...q, approvalRequest: { ...q.approvalRequest, callerAgentId: "agent\u001b[2K" } }]) {
      expect(await signer(args, JSON.stringify(bad))).toMatchObject({ code: 1, out: "" });
    }
    expect(formatOkrw("1")).toBe("0.000000000000000001 OKRW");
    expect(formatOkrw("1500000000000000000")).toBe("1.5 OKRW");
  });
});
