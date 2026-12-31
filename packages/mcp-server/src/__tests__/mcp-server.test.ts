import { describe, it, expect } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { ApprovalAuthority } from "@mobile-web3/policy-ifc";
import { validateOwnerApproval, validateQuote } from "@mobile-web3/protocol";
import { ONE_OKRW_WEI } from "@mobile-web3/app2app";
import { createLocalSimulationRuntime, createMobileWeb3McpServer, MCP_TOOL_NAMES, APPS_RESOURCE_URI, type LocalSimulationOptions } from "../index.js";
import { signConsent } from "../owner-signer.js";

const STAR = "app.starlight.quest", HAN = "app.hanbyeol.card", USER = "user-demo";
const OKRW = (n: bigint) => (n * ONE_OKRW_WEI).toString();

async function setup(opts: LocalSimulationOptions = {}) {
  const owner = new ApprovalAuthority();
  const rt = createLocalSimulationRuntime({ ...opts, ownerAddress: owner.ownerAddress });
  const server = createMobileWeb3McpServer({ coordinator: rt.coordinator, apps: rt.apps });
  const [ct, st] = InMemoryTransport.createLinkedPair();
  await server.connect(st);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await client.connect(ct);
  let seq = 0;
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const r = await client.callTool({ name, arguments: args });
    const body = JSON.parse((r.content as Array<{ text: string }>)[0].text);
    return { isError: r.isError === true, body };
  };
  /** Owner-side signing, performed outside the MCP server. */
  const ownerSign = (q: { body: any }) => signConsent(owner, q.body);
  const outQuote = (appId: string, amountIn: string) => call("get_outbound_quote", { userId: USER, appId, amountIn, recipient: rt.userWallet, callerAgentId: "agent:test" });
  const inQuote = (appId: string, amountInOkrwMinor: string) => call("get_inbound_quote", { userId: USER, appId, amountInOkrwMinor, payer: rt.userWallet, callerAgentId: "agent:test" });
  const convOut = (appId: string, q: any, extra: Record<string, unknown> = {}) => call("request_outbound_conversion", { appId, quoteId: q.body.quote.quoteId, recipient: rt.userWallet, idempotencyKey: `k-${++seq}`, callerAgentId: "agent:test", ...extra });
  const convIn = (appId: string, q: any, extra: Record<string, unknown> = {}) => call("request_inbound_conversion", { appId, quoteId: q.body.quote.quoteId, payer: rt.userWallet, idempotencyKey: `k-${++seq}`, callerAgentId: "agent:test", ...extra });
  return { rt, client, call, ownerSign, outQuote, inQuote, convOut, convIn };
}

describe("mobile-web3 MCP server (real Client over InMemoryTransport)", () => {
  it("lists tools and resources", async () => {
    const { client } = await setup();
    const tools = (await client.listTools()).tools.map((t) => t.name).sort();
    expect(tools).toEqual([...MCP_TOOL_NAMES].sort());
    const res = await client.listResources();
    expect(res.resources.map((r) => r.uri)).toContain(APPS_RESOURCE_URI);
    const read = await client.readResource({ uri: APPS_RESOURCE_URI });
    expect(JSON.parse((read.contents[0] as { text: string }).text).map((a: any) => a.appId)).toEqual([STAR, HAN]);
  });

  it("list_apps, get_balance, quotes work end-to-end", async () => {
    const { call, outQuote, inQuote } = await setup();
    const apps = await call("list_apps");
    expect(apps.body.apps).toHaveLength(2);
    expect(apps.body.apps[0]).toMatchObject({ appId: STAR, assetSymbol: "GOLD", fictional: true });
    const bal = await call("get_balance", { userId: USER, appId: STAR });
    expect(bal.body).toMatchObject({ available: "50000", bonus: "0", held: "0" });
    const oq = await outQuote(STAR, "1000");
    expect(oq.body.quote).toMatchObject({ direction: "outbound", partnerId: STAR, amountIn: "1000", amountOut: OKRW(10n) });
    expect(validateQuote(oq.body.quote).valid).toBe(true);
    const iq = await inQuote(STAR, OKRW(10n));
    expect(iq.body.quote).toMatchObject({ direction: "inbound", amountOut: "1000", bonusAmountOut: "100" });
    expect(validateQuote(iq.body.quote).valid).toBe(true);
    expect((await call("get_balance", { userId: USER, appId: "nope" })).body.error).toBe("APP_NOT_REGISTERED");
  });

  it("refuses without approval, with self-approve, and with forged tokens", async () => {
    const { rt, call, outQuote, convOut } = await setup();
    const q = await outQuote(STAR, "1000");
    const none = await convOut(STAR, q);
    expect(none.isError).toBe(true);
    expect(none.body.error).toBe("REQUIRE_OWNER_APPROVAL");
    const self = await convOut(STAR, q, { selfApprove: true });
    expect(self.body.error).toBe("self-approval-forbidden");
    const forger = new ApprovalAuthority();
    const forged = await signConsent(forger, q.body);
    const f = await convOut(STAR, q, { approval: forged });
    expect(f.body.error).toBe("DENY_APPROVAL_UNTRUSTED_ISSUER");
    // Same forged token straight to the policy engine (no server pre-check) is also rejected.
    const r = await rt.coordinator.convert({ appId: STAR, quoteId: q.body.quote.quoteId, recipient: rt.userWallet, idempotencyKey: "direct", callerAgentId: "a", approvalToken: forged });
    expect(r.ok).toBe(false); if (!r.ok) expect(r.error).toMatch(/DENY_APPROVAL_UNTRUSTED_ISSUER/);
    expect((await call("get_balance", { userId: USER, appId: STAR })).body.available).toBe("50000");
  });

  it("valid owner-issued token settles once; replay fails", async () => {
    const { rt, call, outQuote, convOut, ownerSign } = await setup();
    const before = rt.settler.balanceOf(rt.userWallet);
    const q = await outQuote(STAR, "1000");
    const tok = await ownerSign(q);
    expect(validateOwnerApproval(tok).valid).toBe(true);
    const r = await convOut(STAR, q, { approval: tok });
    expect(r.isError).toBe(false);
    expect(r.body.result.ok).toBe(true);
    expect(r.body.result.hold.status).toBe("committed");
    expect(rt.settler.balanceOf(rt.userWallet) - before).toBe(10n * ONE_OKRW_WEI);
    expect((await call("get_balance", { userId: USER, appId: STAR })).body.available).toBe("49000");
    const q2 = await outQuote(STAR, "1000");
    const replay = await convOut(STAR, q2, { approval: tok });
    expect(replay.body.error).toBe("DENY_APPROVAL_REPLAYED");
    const rec = await call("reconcile_conversion", { idempotencyKey: "k-1", direction: "outbound" });
    expect(rec.body.result.ok).toBe(true);
  });

  it("inbound conversion separates available vs non-convertible bonus", async () => {
    const { rt, call, inQuote, convIn, ownerSign } = await setup();
    const q = await inQuote(STAR, OKRW(10n));
    expect((await convIn(STAR, q)).body.error).toBe("REQUIRE_OWNER_APPROVAL");
    const r = await convIn(STAR, q, { approval: await ownerSign(q) });
    expect(r.body.result.ok).toBe(true);
    const bal = (await call("get_balance", { userId: USER, appId: STAR })).body;
    expect(bal).toMatchObject({ available: "51000", bonus: "100" });
    expect(rt.settler.balanceOf(rt.userWallet)).toBe(49_990n * ONE_OKRW_WEI);
  });

  it("enforces per-tx and rolling-window spending limits via MCP", async () => {
    const { outQuote, convOut, ownerSign, call } = await setup({ spendingLimits: { maxPerTxOkrwMinor: 5_000n * ONE_OKRW_WEI, maxPerPeriodOkrwMinor: 6_000n * ONE_OKRW_WEI } });
    const big = await outQuote(HAN, "6000");
    expect((await convOut(HAN, big, { approval: await ownerSign(big) })).body.error).toBe("DENY_PER_TX_LIMIT");
    const a = await outQuote(HAN, "4000");
    expect((await convOut(HAN, a, { approval: await ownerSign(a) })).body.result.ok).toBe(true);
    const b = await outQuote(HAN, "3000");
    const tb = await ownerSign(b);
    expect((await convOut(HAN, b, { approval: tb })).body.error).toBe("DENY_PER_PERIOD_LIMIT");
    expect((await call("get_balance", { userId: USER, appId: HAN })).body.available).toBe("8500");
  });
});
