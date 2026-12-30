import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createNetServer } from "node:net";
import { createServer, type Server } from "node:http";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { createPublicClient, createWalletClient, defineChain, http, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { decodePaymentRequiredHeader, decodePaymentSignatureHeader, encodePaymentSignatureHeader } from "@x402/core/http";
import type { PaymentPayload } from "@x402/core/types";
import {
  ERC7528_NATIVE_ASSET, ONE_OKRW_WEI, SqliteConsumptionStore, TP_ERR, X402NativeFacilitator, X402ClientError, transactionProofConsumptionKey, buildTransactionProofBinding, canonicalBindingBytes,
  createX402NativeClient, createX402NodeMiddleware, nativePaymentRequirements,
} from "../index.js";

// Probe by running the binary: a bare "anvil" fallback says nothing about whether it is installed.
const isRunnable = (bin: string) => spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0;
const runnableAnvil = [resolve(homedir(), ".foundry/bin/anvil"), "anvil"].find(isRunnable);
const canRun = runnableAnvil !== undefined;
const anvilBin = runnableAnvil ?? "anvil";
if (!canRun && process.env.REQUIRE_ANVIL_E2E === "1") {
  throw new Error("REQUIRE_ANVIL_E2E=1 but no runnable anvil was found in ~/.foundry/bin or on PATH. Install Foundry.");
}
// Anvil's publicly documented deterministic dev keys (test-only, hold no real value).
const PAYER_KEY = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as Hex; // anvil #3
const OTHER_KEY = "0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a" as Hex; // anvil #4
const MERCHANT = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc" as Hex; // anvil #5 address
const STRANGER = "0x976EA74026E726554dB657fA54763abd0C3a0aa9" as Hex; // anvil #6 address
const PRICE = 3n * ONE_OKRW_WEI;

const freePort = () => new Promise<number>((res, rej) => {
  const s = createNetServer(); s.unref(); s.on("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
});
let anvil: ChildProcess | undefined;
let server: Server | undefined;
let storeDir = "";
let store: SqliteConsumptionStore | undefined;

describe.skipIf(!canRun)("anvil e2e: x402 v2 exact transaction-proof (native OKRW)", () => {
  const chain = defineChain({ id: 31337, name: "anvil", nativeCurrency: { name: "Testnet OKRW", symbol: "tOKRW", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1"] } } });
  let rpc = "", url = "";
  let pc: ReturnType<typeof createPublicClient>;
  const payerWallet = () => createWalletClient({ account: privateKeyToAccount(PAYER_KEY), chain, transport: http(rpc) });
  const client = (maxAmountWei?: bigint) => createX402NativeClient({ walletClient: payerWallet(), publicClient: pc, maxAmountWei });
  const requirements = nativePaymentRequirements({ chainId: 31337, payTo: MERCHANT, amount: PRICE });
  const send = (h?: string) => fetch(url, { headers: h ? { "PAYMENT-SIGNATURE": h } : {} });

  /** Pays `value` to `to` from `key` and builds a signed PAYMENT-SIGNATURE header. */
  async function manualPayment(o: { key: Hex; to: Hex; value: bigint; signKey?: Hex; txHash?: Hex }) {
    const acct = privateKeyToAccount(o.key);
    const wc = createWalletClient({ account: acct, chain, transport: http(rpc) });
    const hash = o.txHash ?? await wc.sendTransaction({ to: o.to, value: o.value });
    await pc.waitForTransactionReceipt({ hash });
    const binding = buildTransactionProofBinding({ amount: PRICE, network: requirements.network, payTo: MERCHANT, payer: acct.address, transactionId: hash });
    const signature = await privateKeyToAccount(o.signKey ?? o.key).signMessage({ message: { raw: canonicalBindingBytes(binding) } });
    const pp: PaymentPayload = { x402Version: 2, accepted: requirements, payload: { transactionId: hash, payer: acct.address, signature } };
    return { hash, header: encodePaymentSignatureHeader(pp) };
  }

  beforeAll(async () => {
    const port = await freePort();
    rpc = `http://127.0.0.1:${port}`;
    anvil = spawn(anvilBin, ["--port", String(port), "--chain-id", "31337", "--silent"], { stdio: "ignore" });
    pc = createPublicClient({ chain, transport: http(rpc) });
    let up = false;
    for (let i = 0; i < 100 && !up; i++) { try { await pc.getChainId(); up = true; } catch { await new Promise((r) => setTimeout(r, 100)); } }
    if (!up) throw new Error("anvil did not start");
    storeDir = mkdtempSync(join(tmpdir(), "x402-anvil-"));
    store = new SqliteConsumptionStore(join(storeDir, "consumed.sqlite"));
    const facilitator = new X402NativeFacilitator({ publicClient: pc, minConfirmations: 1, store });
    const paid = createX402NodeMiddleware({ facilitator, requirements })((_req, res, s) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ quote: "1 OKRW = 1 KRW", paidTx: s.transaction }));
    });
    server = createServer((req, res) => {
      if (req.url === "/paid/quote") { void paid(req, res); return; }
      res.writeHead(404); res.end();
    });
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}/paid/quote`;
  }, 20_000);

  afterAll(async () => {
    await new Promise<void>((r) => (server ? server.close(() => r()) : r()));
    anvil?.kill("SIGKILL");
    store?.close();
    if (storeDir) rmSync(storeDir, { recursive: true, force: true });
  });

  let paidHeader = "";
  let paidHash: Hex = "0x";

  it("unpaid request returns 402 with PAYMENT-REQUIRED (ERC-7528, transaction-proof, upfront)", async () => {
    const r = await send();
    expect(r.status).toBe(402);
    const pr = decodePaymentRequiredHeader(r.headers.get("PAYMENT-REQUIRED")!);
    expect(pr.x402Version).toBe(2);
    const a = pr.accepts[0]!;
    expect(a.scheme).toBe("exact");
    expect(a.asset).toBe(ERC7528_NATIVE_ASSET);
    expect(a.amount).toBe(PRICE.toString());
    expect(a.extra).toMatchObject({ assetTransferMethod: "transaction-proof", paymentFlow: "upfront", bindingMode: "signature", symbol: "OKRW" });
    expect((await r.json()).accepts[0].asset).toBe(ERC7528_NATIVE_ASSET);
  });

  it("client pays native OKRW, signs EIP-191 binding, retries -> 200 + PAYMENT-RESPONSE", async () => {
    const before = await pc.getBalance({ address: MERCHANT });
    const out = await client(10n * ONE_OKRW_WEI).fetch(url);
    expect(out.response.status).toBe(200);
    expect(out.paymentResponse?.success).toBe(true);
    expect(out.paymentResponse?.transaction).toBe(out.transactionHash!.toLowerCase());
    expect(out.paymentResponse?.payer?.toLowerCase()).toBe(privateKeyToAccount(PAYER_KEY).address.toLowerCase());
    expect((await out.response.json()).paidTx).toBe(out.transactionHash!.toLowerCase());
    expect((await pc.getBalance({ address: MERCHANT })) - before).toBe(PRICE);
    paidHeader = out.paymentSignatureHeader!; paidHash = out.transactionHash!;
  });

  it("rejects replay of same PAYMENT-SIGNATURE and same txHash with a fresh signature", async () => {
    const r1 = await send(paidHeader);
    expect(r1.status).toBe(402);
    expect((await r1.json()).error).toBe(TP_ERR.duplicate);
    const fresh = await manualPayment({ key: PAYER_KEY, to: MERCHANT, value: PRICE, txHash: paidHash });
    const r2 = await send(fresh.header);
    expect(r2.status).toBe(402);
    expect((await r2.json()).error).toBe(TP_ERR.duplicate);
  });

  it("consumption is durable: a new facilitator on the same store file still rejects the paid tx", async () => {
    const key = transactionProofConsumptionKey("eip155:31337", paidHash, MERCHANT, privateKeyToAccount(PAYER_KEY).address);
    const reopened = new SqliteConsumptionStore(store!.path);
    expect(reopened.has(key)).toBe(true);
    const f2 = new X402NativeFacilitator({ publicClient: pc, store: reopened });
    const r = await f2.settle(decodePaymentSignatureHeader(paidHeader), requirements);
    expect(r.errorReason).toBe(TP_ERR.duplicate);
    reopened.close();
  });

  it("rejects underpayment", async () => {
    const { header } = await manualPayment({ key: PAYER_KEY, to: MERCHANT, value: PRICE - 1n });
    const r = await send(header);
    expect(r.status).toBe(402);
    expect((await r.json()).error).toBe(TP_ERR.insufficientAmount);
  });

  it("rejects wrong recipient", async () => {
    const { header } = await manualPayment({ key: PAYER_KEY, to: STRANGER, value: PRICE });
    const r = await send(header);
    expect(r.status).toBe(402);
    expect((await r.json()).error).toBe(TP_ERR.transferMismatch);
  });

  it("rejects binding signed by a different key and tampered signature", async () => {
    const { header } = await manualPayment({ key: PAYER_KEY, to: MERCHANT, value: PRICE, signKey: OTHER_KEY });
    const r = await send(header);
    expect(r.status).toBe(402);
    expect((await r.json()).error).toBe(TP_ERR.signature);

    const good = await manualPayment({ key: PAYER_KEY, to: MERCHANT, value: PRICE });
    const pp = decodePaymentSignatureHeader(good.header);
    const sig = String(pp.payload.signature);
    const tampered = sig.slice(0, 10) + (sig[10] === "a" ? "b" : "a") + sig.slice(11);
    const r2 = await send(encodePaymentSignatureHeader({ ...pp, payload: { ...pp.payload, signature: tampered } }));
    expect(r2.status).toBe(402);
    expect((await r2.json()).error).toBe(TP_ERR.signature);
    // the untampered proof is still unconsumed and valid
    expect((await send(good.header)).status).toBe(200);
  });

  it("rejects a tx sent by someone other than the claimed payer", async () => {
    // OTHER pays merchant, but PAYER claims and signs the binding for that tx
    const other = createWalletClient({ account: privateKeyToAccount(OTHER_KEY), chain, transport: http(rpc) });
    const hash = await other.sendTransaction({ to: MERCHANT, value: PRICE });
    const { header } = await manualPayment({ key: PAYER_KEY, to: MERCHANT, value: PRICE, txHash: hash });
    const r = await send(header);
    expect(r.status).toBe(402);
    expect((await r.json()).error).toBe(TP_ERR.transferMismatch);
  });

  it("client refuses to pay when amount exceeds maxAmountWei", async () => {
    const nonceBefore = await pc.getTransactionCount({ address: privateKeyToAccount(PAYER_KEY).address });
    await expect(client(PRICE - 1n).fetch(url)).rejects.toBeInstanceOf(X402ClientError);
    expect(await pc.getTransactionCount({ address: privateKeyToAccount(PAYER_KEY).address })).toBe(nonceBefore);
  });
});
