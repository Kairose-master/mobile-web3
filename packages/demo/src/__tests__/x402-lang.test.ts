import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { ERC7528_NATIVE_ASSET, SqliteConsumptionStore, TP_ERR, buildTransactionProofBinding, canonicalBindingBytes, type NativeChainReader } from "@mobile-web3/web3-settlement";
import { createDemoRuntime, DEMO_PHONE_ALLOWLIST } from "../runtime.js";
import { createDemoServer, DEMO_X402_PAY_TO, DEMO_X402_PRICE_WEI, X402_CHALLENGE_ONLY_HINT, x402OptionsFromEnv, type DemoWebServer } from "../web-server.js";

const dec = (h: string) => JSON.parse(Buffer.from(h, "base64").toString("utf8"));
const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const acct = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const TX = ("0x" + "ab".repeat(32)) as Hex;
const reader = {
  getTransaction: async () => ({ to: DEMO_X402_PAY_TO, from: acct.address, value: DEMO_X402_PRICE_WEI }),
  getTransactionReceipt: async () => ({ status: "success", blockNumber: 5n }),
  getBlockNumber: async () => 5n,
  getBlock: async () => ({ timestamp: BigInt(Math.floor(Date.now() / 1000)) }),
} as unknown as NativeChainReader;

async function serve(opts?: Parameters<typeof createDemoServer>[1]) {
  const s = createDemoServer(await createDemoRuntime(), opts);
  return { s, base: await s.listen(0) };
}

describe("x402 paid quote endpoint", () => {
  let d: DemoWebServer, p: DemoWebServer, base: string, pbase: string;
  const dir = mkdtempSync(join(tmpdir(), "demo-x402-"));
  const defaultPath = join(dir, "default.sqlite");
  const store = new SqliteConsumptionStore(join(dir, "paid.sqlite"));
  const prevEnv = process.env.X402_CONSUMPTION_DB;
  beforeAll(async () => {
    process.env.X402_CONSUMPTION_DB = defaultPath;
    ({ s: d, base } = await serve()); ({ s: p, base: pbase } = await serve({ x402: { publicClient: reader, store } }));
  });
  afterAll(async () => {
    await d.close(); await p.close(); store.close();
    if (prevEnv === undefined) delete process.env.X402_CONSUMPTION_DB; else process.env.X402_CONSUMPTION_DB = prevEnv;
    rmSync(dir, { recursive: true, force: true });
  });

  it("default demo rejects every proof (empty chain reader) and creates no store file", async () => {
    const pr = dec((await fetch(base + "/api/x402/quote")).headers.get("PAYMENT-REQUIRED")!);
    const req = pr.accepts[0];
    const binding = buildTransactionProofBinding({ amount: req.amount, network: req.network, payTo: req.payTo, payer: acct.address, transactionId: TX });
    const signature = await acct.signMessage({ message: { raw: canonicalBindingBytes(binding) } });
    const header = enc({ x402Version: 2, resource: pr.resource, accepted: req, payload: { transactionId: TX, payer: acct.address, signature } });
    const r = await fetch(base + "/api/x402/quote", { headers: { "PAYMENT-SIGNATURE": header } });
    expect(r.status).toBe(402);
    const body = await r.json();
    expect(body.error).toBe(TP_ERR.notFound);
    expect(body.resource.description).toBe(X402_CHALLENGE_ONLY_HINT);
    expect(existsSync(defaultPath)).toBe(false);
  });

  it("env config: no RPC means no chain; an unreachable RPC fails instead of silently downgrading", async () => {
    expect(await x402OptionsFromEnv({})).toBeUndefined();
    await expect(x402OptionsFromEnv({ ANVIL_RPC_URL: "http://127.0.0.1:1" })).rejects.toThrow(/Cannot reach the Anvil RPC/);
  });

  it("returns 402 with PAYMENT-REQUIRED by default", async () => {
    const r = await fetch(base + "/api/x402/quote");
    expect(r.status).toBe(402);
    const pr = dec(r.headers.get("PAYMENT-REQUIRED")!);
    expect(pr.x402Version).toBe(2);
    const a = pr.accepts[0];
    expect(a.scheme).toBe("exact");
    expect(a.asset).toBe(ERC7528_NATIVE_ASSET);
    expect(a.extra).toMatchObject({ assetTransferMethod: "transaction-proof", paymentFlow: "upfront", bindingMode: "signature" });
  });

  it("returns 200 with PAYMENT-RESPONSE for a valid proof, rejects replay", async () => {
    const pr = dec((await fetch(pbase + "/api/x402/quote")).headers.get("PAYMENT-REQUIRED")!);
    const req = pr.accepts[0];
    const binding = buildTransactionProofBinding({ amount: req.amount, network: req.network, payTo: req.payTo, payer: acct.address, transactionId: TX });
    const signature = await acct.signMessage({ message: { raw: canonicalBindingBytes(binding) } });
    const header = enc({ x402Version: 2, resource: pr.resource, accepted: req, payload: { transactionId: TX, payer: acct.address, signature } });
    const r = await fetch(pbase + "/api/x402/quote", { headers: { "PAYMENT-SIGNATURE": header } });
    expect(r.status).toBe(200);
    const pres = dec(r.headers.get("PAYMENT-RESPONSE")!);
    expect(pres.success).toBe(true);
    expect((await r.json()).paid).toBe(true);
    const again = await fetch(pbase + "/api/x402/quote", { headers: { "PAYMENT-SIGNATURE": header } });
    expect(again.status).toBe(402);
    expect((await again.json()).error).toBe(TP_ERR.duplicate);
  });

  it("renders English UI with ?lang=en, Korean by default", async () => {
    const en = await (await fetch(base + "/?lang=en")).text();
    expect(en).toContain("NOT real funds");
    expect(en).toContain("App Points ⇄ OKRW Conversion");
    expect(en).toContain("?lang=ko");
    expect(en).not.toContain("실제 자금 아님");
    expect(await (await fetch(base + "/")).text()).toContain("실제 자금 아님");
  });

  it("runtime phone driver enforces default-deny allowlist", async () => {
    const rt = await createDemoRuntime();
    expect(Object.keys(DEMO_PHONE_ALLOWLIST.allowedApps)).toEqual(["notes"]);
    await expect(rt.allowlistedPhoneDriver.launchApp("wallet")).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/);
    expect((await rt.allowlistedPhoneDriver.launchApp("notes")).ok).toBe(true);
    expect((await rt.allowlistedPhoneDriver.getAccessibilityTree()).text).toBe("notes");
  });
});
