import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ONE_OKRW_WEI } from "@mobile-web3/app2app";
import { createLocalSimulationRuntime, createMobileWeb3McpServer, DEFAULT_QUOTE_TTL_SEC, OwnerApprovalVerifier, parseOwnerPublicKey, type LocalSimulationOptions } from "../index.js";
import { resolveMcpCliConfig } from "../config.js";
import { formatOkrw, runOwnerSigner } from "../owner-signer.js";

const STAR = "app.starlight.quest", USER = "user-demo";
const OTHER = `0x${"b2".repeat(20)}`;
const OKRW = (n: bigint) => (n * ONE_OKRW_WEI).toString();
let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), "mw3-owner-")); });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

function signer(argv: string[], stdin = "") {
  let out = "", err = "";
  const code = runOwnerSigner(argv, { stdout: (s) => { out += s; }, stderr: (s) => { err += s; }, readStdin: () => stdin });
  return { code, out, err };
}
function newKey(name = "owner.pem") {
  const keyfile = join(dir, name);
  const r = signer(["keygen", "--out", keyfile]);
  expect(r.code).toBe(0);
  return { keyfile, publicKey: r.out.trim() };
}
/** Signs through the CLI entry function, exactly as the owner would. */
function sign(keyfile: string, quote: unknown) {
  const r = signer(["sign", "--key", keyfile], JSON.stringify(quote));
  expect(r.err).not.toMatch(/^error/m);
  expect(r.code).toBe(0);
  return JSON.parse(r.out);
}

/** MCP server configured the way the CLI does it: from flags, with only the owner's public key. */
async function setup(argv: string[], opts: LocalSimulationOptions = {}) {
  const cfg = resolveMcpCliConfig(argv);
  const rt = createLocalSimulationRuntime({ ...opts, ownerPublicKeyPem: cfg.ownerPublicKeyPem, quoteTtlSec: cfg.quoteTtlSec });
  const server = createMobileWeb3McpServer({ coordinator: rt.coordinator, apps: rt.apps, trustedApprovalPublicKeyPem: cfg.ownerPublicKeyPem });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "t", version: "0" });
  await client.connect(ct);
  let seq = 0;
  const raw = (name: string, args: Record<string, unknown>) => client.callTool({ name, arguments: args });
  const call = async (name: string, args: Record<string, unknown>) => JSON.parse(((await raw(name, args)).content as Array<{ text: string }>)[0].text);
  const outArgs = { userId: USER, appId: STAR, amountIn: "1000", recipient: rt.userWallet };
  return {
    rt, call,
    rawOutQuote: () => raw("get_outbound_quote", outArgs),
    outQuote: (over = {}) => call("get_outbound_quote", { ...outArgs, ...over }),
    inQuote: () => call("get_inbound_quote", { userId: USER, appId: STAR, amountInOkrwMinor: OKRW(10n), payer: rt.userWallet }),
    convOut: (q: any, approvalToken: unknown, over = {}) => call("request_outbound_conversion", { appId: STAR, quoteId: q.quote.quoteId, recipient: rt.userWallet, idempotencyKey: `k-${++seq}`, callerAgentId: "agent", approvalToken, ...over }),
    convIn: (q: any, approvalToken: unknown) => call("request_inbound_conversion", { appId: STAR, quoteId: q.quote.quoteId, payer: rt.userWallet, idempotencyKey: `k-${++seq}`, callerAgentId: "agent", approvalToken }),
    available: async () => (await call("get_balance", { userId: USER, appId: STAR })).available,
  };
}

describe("external owner key, end to end", () => {
  it("settles outbound and inbound with approvals from the standalone signer", async () => {
    const { keyfile, publicKey } = newKey();
    const s = await setup(["--owner-public-key", publicKey]);
    expect(() => s.rt.ownerAuthority.issueOneTimeApproval({} as never)).toThrow(/OWNER_KEY_NOT_AVAILABLE/);
    expect((s.rt.ownerAuthority as unknown as { privateKey?: unknown }).privateKey).toBeUndefined();

    const out = await s.outQuote();
    expect((await s.convOut(out, undefined)).error).toBe("REQUIRE_OWNER_APPROVAL");
    expect((await s.convOut(out, sign(keyfile, out))).result.ok).toBe(true);
    expect(await s.available()).toBe("49000");

    const inn = await s.inQuote();
    expect((await s.convIn(inn, sign(keyfile, inn))).result.ok).toBe(true);
    expect(await s.available()).toBe("50000");
  });

  it("rejects another owner's key, including one relabelled with the trusted public key", async () => {
    const trusted = newKey(), wrong = newKey("wrong.pem");
    const s = await setup(["--owner-public-key", trusted.publicKey]);
    const q = await s.outQuote();
    const forged = sign(wrong.keyfile, q);
    expect((await s.convOut(q, forged)).error).toBe("DENY_APPROVAL_UNTRUSTED_ISSUER");
    const relabelled = { ...forged, issuerPublicKeyPem: parseOwnerPublicKey(trusted.publicKey) };
    expect((await s.convOut(q, relabelled)).error).toBe("DENY_APPROVAL_BAD_SIGNATURE");
    expect(await s.available()).toBe("50000");
  });

  it("rejects tampered quotes, tampered tokens and a changed recipient", async () => {
    const { keyfile, publicKey } = newKey();
    const s = await setup(["--owner-public-key", publicKey]);
    const q = await s.outQuote();
    const lied = sign(keyfile, { ...q, consentPayload: { ...q.consentPayload, amountIn: "1" } });
    expect((await s.convOut(q, lied)).error).toBe("DENY_APPROVAL_PAYLOAD_MISMATCH");
    const good = sign(keyfile, q);
    expect((await s.convOut(q, { ...good, expiresAt: good.expiresAt + 1 })).error).toBe("DENY_APPROVAL_BAD_SIGNATURE");
    expect((await s.convOut(q, good, { recipient: OTHER })).error).toBe("DENY_APPROVAL_RECIPIENT_MISMATCH");
    expect((await s.convOut(await s.outQuote(), good)).error).toBe("DENY_APPROVAL_PAYLOAD_MISMATCH");
    // None of the refusals spent the approval; it still works for the quote it was signed for.
    expect((await s.convOut(q, good)).result.ok).toBe(true);
  });

  it("rejects replay and enforces spending limits despite a valid approval", async () => {
    const { keyfile, publicKey } = newKey();
    const s = await setup(["--owner-public-key", publicKey], { spendingLimits: { maxPerTxOkrwMinor: 10n * ONE_OKRW_WEI } });
    const q = await s.outQuote(), token = sign(keyfile, q);
    expect((await s.convOut(q, token)).result.ok).toBe(true);
    expect((await s.convOut(q, token)).error).toBe("QUOTE_ALREADY_USED");
    expect((await s.convOut(await s.outQuote(), token)).error).toBe("DENY_APPROVAL_REPLAYED");
    const big = await s.outQuote({ amountIn: "1100" });
    expect((await s.convOut(big, sign(keyfile, big))).error).toBe("DENY_PER_TX_LIMIT");
    expect(await s.available()).toBe("49000");
  });
});

describe("quote TTL", () => {
  it.each([[[], DEFAULT_QUOTE_TTL_SEC], [["--quote-ttl-sec", "20"], 20]] as Array<[string[], number]>)("%j gives %i seconds to sign and submit", async (flags, ttl) => {
    vi.useFakeTimers({ toFake: ["Date"], now: 1_800_000_000_000 });
    const { keyfile, publicKey } = newKey();
    const s = await setup(["--owner-public-key", publicKey, ...flags]);
    const q = await s.outQuote(), late = await s.outQuote(), inn = await s.inQuote();
    expect(q.quote.expiresAt - q.quote.issuedAt).toBe(ttl * 1000);
    expect(inn.quote.expiresAt - inn.quote.issuedAt).toBe(ttl * 1000);
    vi.setSystemTime(Date.now() + ttl * 1000 - 2000);
    const token = sign(keyfile, q), lateToken = sign(keyfile, late);
    expect(token.expiresAt).toBeLessThanOrEqual(q.quote.expiresAt);
    expect((await s.convOut(q, token)).result.ok).toBe(true);
    vi.setSystemTime(Date.now() + 2001);
    expect((await s.convOut(late, lateToken)).error).toBe("QUOTE_EXPIRED");
    const r = signer(["sign", "--key", keyfile], JSON.stringify(late));
    expect(r).toMatchObject({ code: 1, out: "" });
    expect(r.err).toMatch(/expired/);
  });

  it("rejects invalid values", () => {
    for (const bad of ["0", "1.5", "abc", "", "3601"]) expect(() => resolveMcpCliConfig([`--quote-ttl-sec=${bad}`])).toThrow(/TTL/);
    for (const bad of [0, 1.5, NaN, 3601]) expect(() => createLocalSimulationRuntime({ quoteTtlSec: bad })).toThrow(/quoteTtlSec/);
  });
});

describe("MCP CLI configuration", () => {
  it("accepts PEM and base64 through flags, files and env, with flags winning", () => {
    const { keyfile, publicKey } = newKey(), other = newKey("other.pem");
    const pem = signer(["pubkey", "--key", keyfile, "--format", "pem"]).out;
    const file = join(dir, "owner.pub");
    writeFileSync(file, pem);
    const E = "MOBILE_WEB3_OWNER_PUBLIC_KEY";
    const configs = [
      resolveMcpCliConfig(["--owner-public-key", publicKey]), resolveMcpCliConfig(["--owner-public-key", pem]), resolveMcpCliConfig([`--owner-public-key=${pem}`]),
      resolveMcpCliConfig(["--owner-public-key-file", file]), resolveMcpCliConfig([], { [E]: publicKey }), resolveMcpCliConfig([], { [E]: pem.replace(/\n/g, "\\n") }),
      resolveMcpCliConfig([], { [`${E}_FILE`]: file }), resolveMcpCliConfig(["--owner-public-key-file", file], { [E]: other.publicKey }),
    ];
    for (const c of configs) expect(c.ownerPublicKeyPem).toBe(pem);
    expect(resolveMcpCliConfig(["--quote-ttl-sec", "10"], { MOBILE_WEB3_QUOTE_TTL_SEC: "20" }).quoteTtlSec).toBe(10);
    expect(resolveMcpCliConfig([], { MOBILE_WEB3_QUOTE_TTL_SEC: "20" }).quoteTtlSec).toBe(20);
    expect(resolveMcpCliConfig([])).toEqual({ help: false, ownerPublicKeyPem: undefined, quoteTtlSec: DEFAULT_QUOTE_TTL_SEC });
  });

  it("fails on private, malformed, non-Ed25519, empty or ambiguous keys", () => {
    const { keyfile, publicKey } = newKey();
    const priv = readFileSync(keyfile, "utf8");
    expect(() => parseOwnerPublicKey(priv)).toThrow(/PRIVATE/);
    expect(() => resolveMcpCliConfig(["--owner-public-key-file", keyfile])).toThrow(/PRIVATE/);
    expect(() => parseOwnerPublicKey(priv.split("\n")[1])).toThrow(/must be an Ed25519/);
    const rsa = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(() => new OwnerApprovalVerifier(rsa)).toThrow(/Ed25519/);
    expect(() => parseOwnerPublicKey("nope!")).toThrow();
    expect(() => resolveMcpCliConfig([], { MOBILE_WEB3_OWNER_PUBLIC_KEY: "" })).toThrow(/empty/);
    expect(() => resolveMcpCliConfig(["--owner-public-key", publicKey, "--owner-public-key-file", "x"])).toThrow(/not both/);
    expect(() => resolveMcpCliConfig(["--owner-pubkey", publicKey])).toThrow();
    const rt = createLocalSimulationRuntime();
    expect(() => createMobileWeb3McpServer({ coordinator: rt.coordinator, apps: rt.apps, trustedApprovalPublicKeyPem: "garbage!" })).toThrow();
  });
});

describe("owner-signer CLI", () => {
  it("keygen --out writes a private 0600 key, prints only the public key and never overwrites", () => {
    const keyfile = join(dir, "nested", "owner.pem");
    const r = signer(["keygen", "--out", keyfile]);
    const priv = readFileSync(keyfile, "utf8");
    expect(priv).toContain("BEGIN PRIVATE KEY");
    if (process.platform !== "win32") expect(statSync(keyfile).mode & 0o777).toBe(0o600);
    expect(r.out + r.err).not.toContain(priv.split("\n")[1]);
    expect(signer(["pubkey", "--key", keyfile]).out).toBe(r.out);
    expect(signer(["keygen", "--out", keyfile]).code).toBe(1);
    expect(readFileSync(keyfile, "utf8")).toBe(priv);
  });

  it("keygen without --out explains how to keep the private key and prints the matching public key", () => {
    const r = signer(["keygen", "--format", "pem"]);
    expect(r.err).toMatch(/NOT saved/);
    expect(r.out).toMatch(/^-----BEGIN PUBLIC KEY-----/);
    const keyfile = join(dir, "pasted.pem");
    writeFileSync(keyfile, /-----BEGIN PRIVATE KEY-----[\s\S]+-----END PRIVATE KEY-----\n/.exec(r.err)![0], { mode: 0o600 });
    expect(signer(["pubkey", "--key", keyfile, "--format", "pem"]).out).toBe(r.out);
  });

  it("sign accepts inline JSON, a file, stdin, a raw MCP result and a bare payload, and summarizes to stderr", async () => {
    const { keyfile, publicKey } = newKey();
    const s = await setup(["--owner-public-key", publicKey]);
    const raw = await s.rawOutQuote();
    const q = JSON.parse((raw.content as Array<{ text: string }>)[0].text);
    const file = join(dir, "quote.json");
    writeFileSync(file, JSON.stringify(q));
    const runs = [
      signer(["sign", "--key", keyfile, "--quote", JSON.stringify(q)]), signer(["sign", "--key", keyfile, "--quote", file]), signer(["sign", "--key", keyfile, "--quote", "-"], JSON.stringify(q)),
      signer(["sign", "--key", keyfile], JSON.stringify(raw)), signer(["sign", "--key", keyfile], JSON.stringify({ content: raw.content })), signer(["sign", "--key", keyfile], JSON.stringify(q.consentPayload)),
    ];
    const hashes = runs.map((r) => { expect(r.code).toBe(0); return JSON.parse(r.out).payloadHash; });
    expect(new Set(hashes).size).toBe(1);
    for (const part of ["outbound", STAR, "1000 GOLD", "10 OKRW", s.rt.userWallet, new Date(q.quote.expiresAt).toISOString()]) expect(runs[0].err).toContain(part);
    const inbound = signer(["sign", "--key", keyfile], JSON.stringify(await s.inQuote()));
    expect(inbound.err).toContain("1000 GOLD + 100 non-convertible bonus");
  });

  it("refuses inconsistent, unknown or terminal-escaping payloads without emitting a token", async () => {
    const { keyfile, publicKey } = newKey();
    const q = await (await setup(["--owner-public-key", publicKey])).outQuote();
    const c = q.consentPayload;
    const bad = [
      "not json", "[]", "{}",
      { ...q, approval: { ...q.approval, recipient: OTHER } }, { ...q, quote: { ...q.quote, quoteId: "q-other" } },
      { ...c, hidden: "x" }, { ...c, amountIn: "-1" }, { ...c, appId: "app\u001b[2K" }, { ...c, assetSymbol: "GO\u202eLD" },
    ];
    for (const b of bad) expect(signer(["sign", "--key", keyfile], typeof b === "string" ? b : JSON.stringify(b))).toMatchObject({ code: 1, out: "" });
  });

  it("reports usage errors and warns about loose key permissions", () => {
    const { keyfile } = newKey();
    expect(signer([]).code).toBe(1);
    expect(signer(["--help"]).code).toBe(0);
    expect(signer(["toString"]).code).toBe(1);
    expect(signer(["sign"]).err).toMatch(/--key/);
    expect(signer(["pubkey", "--key", keyfile, "--quote", "{}"]).code).toBe(1);
    expect(signer(["pubkey", "--key", keyfile, "--format", "hex"]).code).toBe(1);
    expect(existsSync(join(dir, "missing"))).toBe(false);
    expect(signer(["pubkey", "--key", join(dir, "missing")]).code).toBe(1);
    if (process.platform !== "win32") { chmodSync(keyfile, 0o644); expect(signer(["pubkey", "--key", keyfile]).err).toMatch(/chmod 600/); }
  });

  it("formats OKRW exactly", () => {
    expect(formatOkrw(OKRW(12n))).toBe("12 OKRW");
    expect(formatOkrw("1")).toBe("0.000000000000000001 OKRW");
    expect(formatOkrw("1500000000000000000")).toBe("1.5 OKRW");
  });
});
