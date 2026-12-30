/**
 * "pnpm --filter @mobile-web3/demo demo:x402-anvil": an x402 v2 native-coin payment on a local Anvil chain.
 * Spawns Anvil, or uses ANVIL_RPC_URL if set. Local dev chain only: no real funds.
 */
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { createWalletClient, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  buildTransactionProofBinding, canonicalBindingBytes, createX402NodeMiddleware, nativePaymentRequirements,
  ONE_OKRW_WEI, SqliteConsumptionStore, TP_ERR, X402NativeFacilitator,
} from "@mobile-web3/web3-settlement";
import { ANVIL_CHAIN_ID, connectAnvil, startAnvil } from "./anvil.js";
import { formatOkrw } from "./runtime.js";

/** DEV ONLY: Anvil's publicly documented account #3. Anyone can spend from it; never fund it on a real chain. */
const ANVIL_DEV_KEY: Hex = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";
/** Anvil account #5 plays the merchant. */
const MERCHANT: Hex = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc";
const PRICE = 3n * ONE_OKRW_WEI;
const RULE = "-".repeat(80);

const encode = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64");
const decode = (h: string | null) => {
  if (!h) throw new Error("Expected x402 header is missing");
  return JSON.parse(Buffer.from(h, "base64").toString("utf8"));
};
const short = (s: string, len = 44) => (s.length > len ? `${s.slice(0, len)}... (${s.length} chars)` : s);

export interface X402AnvilDemoOptions {
  /** Existing Anvil RPC. Omit to spawn a temporary one. */
  rpcUrl?: string;
  /** Aborting stops the demo; cleanup still runs. */
  signal?: AbortSignal;
}

export async function runX402AnvilDemo(print: (s: string) => void = console.log, opts: X402AnvilDemoOptions = {}): Promise<{ allPassed: boolean }> {
  const cleanup: Array<() => void | Promise<void>> = [];
  const checks: boolean[] = [];
  const check = (pass: boolean, text: string) => { checks.push(pass); print(`  ${pass ? "[OK]    " : "[FAILED]"} ${text}`); };
  const step = (title: string) => { opts.signal?.throwIfAborted(); print(""); print(RULE); print(title); print(RULE); };

  try {
    print("x402 v2 native-coin payment on local Anvil");
    print("Local dev chain, public dev key, no real funds.");
    print("");
    let rpcUrl = opts.rpcUrl;
    if (!rpcUrl) {
      const anvil = await startAnvil();
      cleanup.push(anvil.stop);
      rpcUrl = anvil.rpcUrl;
    }
    const { chain, publicClient } = await connectAnvil(rpcUrl);
    print(`Anvil     ${rpcUrl} (chain ${ANVIL_CHAIN_ID}, ${opts.rpcUrl ? "yours, left running" : "temporary"})`);

    const storeDir = mkdtempSync(join(tmpdir(), "mobile-web3-x402-demo-"));
    cleanup.push(() => rmSync(storeDir, { recursive: true, force: true }));
    const store = new SqliteConsumptionStore(join(storeDir, "consumed.sqlite"));
    cleanup.push(() => store.close());

    let served = 0;
    const requirements = nativePaymentRequirements({ chainId: ANVIL_CHAIN_ID, payTo: MERCHANT, amount: PRICE });
    const paid = createX402NodeMiddleware({ facilitator: new X402NativeFacilitator({ publicClient, store }), requirements })((_req, res, settlement) => {
      served++;
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ quote: "1 point = 1 OKRW", paidBy: settlement.payer }));
    });
    const server = createServer((req, res) => void paid(req, res).catch(() => res.destroy()));
    await new Promise<void>((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
    cleanup.push(() => new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); }));
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/paid/quote`;
    print(`Server    ${url}`);
    const request = (signature?: string) => fetch(url, { headers: signature ? { "PAYMENT-SIGNATURE": signature } : {}, signal: opts.signal });

    step("1. Request without payment");
    const unpaid = await request();
    const challenge = decode(unpaid.headers.get("PAYMENT-REQUIRED"));
    await unpaid.body?.cancel();
    const accepted = challenge.accepts[0];
    print("  GET /paid/quote");
    check(unpaid.status === 402, `HTTP ${unpaid.status} ${unpaid.statusText}`);
    print(`  PAYMENT-REQUIRED: ${short(unpaid.headers.get("PAYMENT-REQUIRED")!)}`);
    print(`    price    ${formatOkrw(BigInt(accepted.amount))} (native coin)`);
    print(`    pay to   ${accepted.payTo}`);
    print(`    network  ${accepted.network}`);
    print(`    method   ${accepted.scheme} / ${accepted.extra.assetTransferMethod}`);

    step("2. Pay on-chain, then sign the proof");
    const account = privateKeyToAccount(ANVIL_DEV_KEY);
    const wallet = createWalletClient({ account, chain, transport: http(rpcUrl) });
    print(`  Payer     ${account.address}`);
    print("            DEV ONLY: Anvil's public test account #3. Never use it with real funds.");
    const transactionId = await wallet.sendTransaction({ to: accepted.payTo, value: BigInt(accepted.amount) });
    const receipt = await publicClient.waitForTransactionReceipt({ hash: transactionId, timeout: 30_000 });
    check(receipt.status === "success", `Sent ${formatOkrw(BigInt(accepted.amount))} in block ${receipt.blockNumber}`);
    print(`  tx        ${transactionId}`);
    const binding = buildTransactionProofBinding({
      amount: accepted.amount, asset: accepted.asset, network: accepted.network, payTo: accepted.payTo, payer: account.address, transactionId,
    });
    const signature = await account.signMessage({ message: { raw: canonicalBindingBytes(binding) } });
    print("  Signed with EIP-191 over the JCS-canonical JSON binding of:");
    print(`    ${Object.keys(binding).join(", ")}`);
    print(`  signature ${short(signature)}`);

    step("3. Retry with the payment proof");
    const proof = encode({ x402Version: 2, resource: challenge.resource, accepted, payload: { transactionId, payer: account.address, signature } });
    const ok = await request(proof);
    print("  GET /paid/quote");
    print(`  PAYMENT-SIGNATURE: ${short(proof)}`);
    check(ok.status === 200, `HTTP ${ok.status} ${ok.statusText}`);
    const settled = decode(ok.headers.get("PAYMENT-RESPONSE"));
    print(`  PAYMENT-RESPONSE: ${short(ok.headers.get("PAYMENT-RESPONSE")!)}`);
    check(settled.success === true && settled.transaction === transactionId.toLowerCase(), `Settled: success=${settled.success}${settled.errorReason ? `, ${settled.errorReason}` : ""}`);
    print(`  body      ${await ok.text()}`);

    step("4. Replay the same proof");
    const replay = await request(proof);
    const replayBody = await replay.json() as { error?: string };
    print("  GET /paid/quote (same PAYMENT-SIGNATURE)");
    check(replay.status === 402 && replayBody.error === TP_ERR.duplicate, `HTTP ${replay.status} rejected: ${replayBody.error}`);
    check(served === 1, `One payment, ${served} paid response${served === 1 ? "" : "s"}`);

    const allPassed = checks.every(Boolean);
    print("");
    print(`${checks.filter(Boolean).length}/${checks.length} checks passed.`);
    return { allPassed };
  } finally {
    for (const fn of cleanup.reverse()) {
      try { await fn(); } catch (e) { print(`Cleanup problem: ${(e as Error).message}`); }
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const abort = new AbortController();
  let exitCode = 0;
  const stop = (codeOnStop: number) => () => { exitCode = codeOnStop; abort.abort(new Error("Interrupted")); };
  process.on("SIGINT", stop(130));
  process.on("SIGTERM", stop(143));
  runX402AnvilDemo(console.log, { rpcUrl: process.env.ANVIL_RPC_URL || undefined, signal: abort.signal })
    .then(({ allPassed }) => process.exit(exitCode || (allPassed ? 0 : 1)))
    .catch((e) => {
      console.error(`\n${e instanceof Error ? e.message : e}`);
      process.exit(exitCode || 1);
    });
}
