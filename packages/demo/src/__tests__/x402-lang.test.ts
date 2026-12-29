import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { privateKeyToAccount } from "viem/accounts";
import type { Hex } from "viem";
import { ERC7528_NATIVE_ASSET, buildTransactionProofBinding, canonicalBindingBytes, type NativeChainReader } from "@mobile-web3/web3-settlement";
import { createDemoRuntime, DEMO_PHONE_ALLOWLIST } from "../runtime.js";
import { createDemoServer, DEMO_X402_PAY_TO, DEMO_X402_PRICE_WEI, type DemoWebServer } from "../web-server.js";

const dec = (h: string) => JSON.parse(Buffer.from(h, "base64").toString("utf8"));
const enc = (o: unknown) => Buffer.from(JSON.stringify(o)).toString("base64");
const acct = privateKeyToAccount("0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d");
const TX = ("0x" + "ab".repeat(32)) as Hex;
const reader = {
  getTransaction: async () => ({ to: DEMO_X402_PAY_TO, from: acct.address, value: DEMO_X402_PRICE_WEI }),
  getTransactionReceipt: async () => ({ status: "success", blockNumber: 5n }),
  getBlockNumber: async () => 5n,
} as unknown as NativeChainReader;

async function serve(opts?: Parameters<typeof createDemoServer>[1]) {
  const s = createDemoServer(await createDemoRuntime(), opts);
  return { s, base: await s.listen(0) };
}

describe("x402 paid quote endpoint", () => {
  let d: DemoWebServer, p: DemoWebServer, base: string, pbase: string;
  beforeAll(async () => { ({ s: d, base } = await serve()); ({ s: p, base: pbase } = await serve({ x402: { publicClient: reader } })); });
  afterAll(async () => { await d.close(); await p.close(); });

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
    const header = enc({ x402Version: 2, resource: pr.resource, accepted: req, payload: { transactionId: TX, payer: acct.address, signature, requestHash: "" } });
    const r = await fetch(pbase + "/api/x402/quote", { headers: { "PAYMENT-SIGNATURE": header } });
    expect(r.status).toBe(200);
    const pres = dec(r.headers.get("PAYMENT-RESPONSE")!);
    expect(pres.success).toBe(true);
    expect((await r.json()).paid).toBe(true);
    expect((await fetch(pbase + "/api/x402/quote", { headers: { "PAYMENT-SIGNATURE": header } })).status).toBe(402);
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
