/** Real-Anvil coverage for the x402 walkthrough and the web server's RPC mode. Skips without Anvil unless REQUIRE_ANVIL_E2E=1. */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createWalletClient, http } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createX402NativeClient, TP_ERR } from "@mobile-web3/web3-settlement";
import { connectAnvil, findAnvil, startAnvil, type AnvilHandle } from "../anvil.js";
import { createDemoWebServer, x402OptionsFromEnv } from "../web-server.js";
import { runX402AnvilDemo } from "../x402-anvil-demo.js";

const hasAnvil = findAnvil() !== undefined;
if (!hasAnvil && process.env.REQUIRE_ANVIL_E2E === "1") throw new Error("REQUIRE_ANVIL_E2E=1 but no runnable anvil was found. Install Foundry.");

it("refuses an RPC that is not chain 31337", async () => {
  const s = createServer((req, res) => {
    let body = "";
    req.on("data", (c) => { body += c; });
    req.on("end", () => { res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ jsonrpc: "2.0", id: JSON.parse(body).id, result: "0x1" })); });
  });
  await new Promise<void>((r) => s.listen(0, "127.0.0.1", r));
  try {
    await expect(connectAnvil(`http://127.0.0.1:${(s.address() as AddressInfo).port}`)).rejects.toThrow(/Refusing RPC with chain id 1/);
  } finally {
    s.closeAllConnections();
    await new Promise<void>((r) => s.close(() => r()));
  }
});

describe.skipIf(!hasAnvil)("x402 on local Anvil", () => {
  let anvil: AnvilHandle;
  const dir = mkdtempSync(join(tmpdir(), "demo-x402-anvil-"));
  beforeAll(async () => { anvil = await startAnvil(); }, 20_000);
  afterAll(async () => { await anvil?.stop(); rmSync(dir, { recursive: true, force: true }); });

  it("walkthrough: 402 -> pay and sign -> 200 -> replay rejected", async () => {
    const lines: string[] = [];
    const { allPassed } = await runX402AnvilDemo((s) => lines.push(s), { rpcUrl: anvil.rpcUrl });
    expect(allPassed, lines.join("\n")).toBe(true);
    expect(lines.join("\n")).toContain("duplicate_settlement");
    for (const l of lines) expect(l.length, l).toBeLessThanOrEqual(100);
  }, 30_000);

  it("web server accepts a real Anvil proof in RPC mode and rejects its replay", async () => {
    const x402 = await x402OptionsFromEnv({ MOBILE_WEB3_X402_RPC_URL: anvil.rpcUrl, X402_CONSUMPTION_DB: join(dir, "web.sqlite") });
    const s = await createDemoWebServer(undefined, { x402 });
    try {
      const url = `${await s.listen(0)}/api/x402/quote`;
      const { chain, publicClient } = await connectAnvil(anvil.rpcUrl);
      const account = privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a"); // Anvil public dev key #4
      const client = createX402NativeClient({ walletClient: createWalletClient({ account, chain, transport: http(anvil.rpcUrl) }), publicClient });
      const paid = await client.fetch(url);
      expect(paid.response.status).toBe(200);
      expect(paid.paymentResponse?.success).toBe(true);
      expect((await paid.response.json()).paid).toBe(true);
      const replay = await fetch(url, { headers: { "PAYMENT-SIGNATURE": paid.paymentSignatureHeader! } });
      expect(replay.status).toBe(402);
      expect((await replay.json()).error).toBe(TP_ERR.duplicate);
    } finally {
      await s.close();
      await x402?.store?.close?.();
    }
  }, 30_000);
});
