import { afterEach, describe, expect, it } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, type Server } from "node:http";
import { createHash } from "node:crypto";
import { hashMessage, recoverMessageAddress, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import type { PaymentPayload, PaymentRequirements } from "@x402/core/types";
import {
  ERC7528_NATIVE_ASSET, InMemoryConsumptionStore, SqliteConsumptionStore, TP_ERR, X402NativeFacilitator, buildTransactionProofBinding,
  canonicalBindingBytes, canonicalizeBinding, createX402NativeClient, createX402NodeMiddleware, jcs, nativePaymentRequirements,
  transactionProofConsumptionKey, type NativeChainReader,
} from "../index.js";

// Anvil public dev keys (test-only).
const PAYER = privateKeyToAccount("0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6");
const OTHER = privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a");
const PAY_TO = "0x9965507D1a55bcC2695C58ba16FB37d819B0A4dc" as Hex;
const AMOUNT = 1000n;
const TX = ("0x" + "Ab".repeat(32)) as Hex;
const BLOCK_TIME = 1_000_000;
const RH = "0728d95cc572f28747725dbbb951cb49139051c4599e6e7dd3ddcd5d98488fa1";
const RH2 = "f2ddfb087d8bbc95f0a3e29af93e4f44628ac956a5d5819591619611a5b0ed9e";

const dirs: string[] = [];
const tmpStore = () => { const d = mkdtempSync(join(tmpdir(), "x402-store-")); dirs.push(d); return join(d, "consumed.sqlite"); };
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

interface FakeTx { from: Hex; to: Hex; value: bigint; status?: "success" | "reverted"; blockNumber?: bigint }
function fakeReader(o: { txs?: Record<string, FakeTx>; head?: { n: bigint }; chainId?: number; blockTime?: number } = {}) {
  const txs = o.txs ?? { [TX.toLowerCase()]: { from: PAYER.address, to: PAY_TO, value: AMOUNT } };
  const head = o.head ?? { n: 10n };
  const get = (hash: string) => { const t = txs[hash.toLowerCase()]; if (!t) throw new Error("not found"); return t; };
  const calls = { getTransaction: 0 };
  const reader = {
    getChainId: async () => o.chainId ?? 31337,
    getTransaction: async ({ hash }: { hash: string }) => { calls.getTransaction++; return get(hash); },
    getTransactionReceipt: async ({ hash }: { hash: string }) => { const t = get(hash); return { status: t.status ?? "success", blockNumber: t.blockNumber ?? 5n }; },
    getBlock: async () => ({ timestamp: BigInt(o.blockTime ?? BLOCK_TIME) }),
    getBlockNumber: async () => head.n,
  } as unknown as NativeChainReader;
  return { reader, head, calls };
}

const baseReq = (extra: Record<string, unknown> = {}, maxTimeoutSeconds = 300) =>
  nativePaymentRequirements({ chainId: 31337, payTo: PAY_TO, amount: AMOUNT, maxTimeoutSeconds, extra });

async function proof(req: PaymentRequirements, o: { signer?: typeof PAYER; payer?: Hex; tx?: Hex; requestHash?: string; accepted?: PaymentRequirements; payloadExtra?: Record<string, unknown> } = {}): Promise<PaymentPayload> {
  const payer = o.payer ?? PAYER.address;
  const binding = buildTransactionProofBinding({ amount: req.amount, network: req.network, payTo: req.payTo, payer, transactionId: o.tx ?? TX,
    requestHash: o.requestHash ?? ((req.extra?.requestHash as string | undefined) ?? "") });
  const signature = await (o.signer ?? PAYER).signMessage({ message: { raw: canonicalBindingBytes(binding) } });
  return { x402Version: 2, accepted: o.accepted ?? req, payload: { transactionId: o.tx ?? TX, payer, signature, ...(o.payloadExtra ?? {}) } };
}

const fac = (o: { reader?: NativeChainReader; now?: number; minConfirmations?: number; store?: InMemoryConsumptionStore | SqliteConsumptionStore } = {}) =>
  new X402NativeFacilitator({ publicClient: o.reader ?? fakeReader().reader, store: o.store ?? new InMemoryConsumptionStore(),
    now: () => o.now ?? BLOCK_TIME + 10, minConfirmations: o.minConfirmations });

describe("spec test vector (scheme_exact_evm.md §4)", () => {
  it("reproduces request hash, binding bytes, EIP-191 hash, signature and ecrecover", async () => {
    const reqObj = { bodyHash: createHash("sha256").update("").digest("hex"), domain: "x402:exact:transaction-proof:http:1", headers: [], method: "GET", url: "https://api.example.com/premium-data" };
    expect(jcs(reqObj)).toBe('{"bodyHash":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855","domain":"x402:exact:transaction-proof:http:1","headers":[],"method":"GET","url":"https://api.example.com/premium-data"}');
    expect(createHash("sha256").update(jcs(reqObj)).digest("hex")).toBe(RH);
    expect(createHash("sha256").update(jcs({ ...reqObj, url: "https://api.example.com/other-data" })).digest("hex")).toBe(RH2);
    const key = privateKeyToAccount("0x0000000000000000000000000000000000000000000000000000000000000001");
    const b = buildTransactionProofBinding({ amount: "10000", asset: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", network: "eip155:8453",
      payTo: "0x209693Bc6afc0C5328bA36FaF03C514EF312287C", payer: "0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf", requestHash: RH,
      transactionId: "0x260fedcc6061979671aac8f3542d87e11cc9f666acc9de4e529d63a49fc3c1a2" });
    expect(canonicalizeBinding(b)).toBe('{"amount":"10000","asset":"0x833589fcd6edb6e08f4c7c32d4f71b54bda02913","domain":"x402:exact:transaction-proof:1","network":"eip155:8453","payTo":"0x209693bc6afc0c5328ba36faf03c514ef312287c","payer":"0x7e5f4552091a69125d5dfcb7b8c2659029395bdf","requestHash":"0728d95cc572f28747725dbbb951cb49139051c4599e6e7dd3ddcd5d98488fa1","transactionId":"0x260fedcc6061979671aac8f3542d87e11cc9f666acc9de4e529d63a49fc3c1a2"}');
    const raw = canonicalBindingBytes(b);
    expect(hashMessage({ raw })).toBe("0x105958a42bd6ede82d1114fc410cafcc734fb9089431b039871935c22ca6293d");
    const sig = "0xc889fd082e05463d6e184e38790196230877389153b2d37eb8f52fde07c6fa3a40161fa4a3e4f884a35a16737e91c9c3fc52c2057d143bbdedfe1b325b49fde31b";
    expect(await key.signMessage({ message: { raw } })).toBe(sig);
    expect(await recoverMessageAddress({ message: { raw }, signature: sig })).toBe("0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf");
    const other = canonicalBindingBytes({ ...b, requestHash: RH2 });
    expect(await recoverMessageAddress({ message: { raw: other }, signature: sig })).not.toBe("0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf");
  });
});

describe("facilitator /settle", () => {
  it("settles and uses network:txid:payTo:payer lowercase consumption key", async () => {
    const store = new InMemoryConsumptionStore();
    const r = await fac({ store }).settle(await proof(baseReq()), baseReq());
    expect(r).toMatchObject({ success: true, transaction: TX.toLowerCase(), network: "eip155:31337", payer: PAYER.address });
    const key = transactionProofConsumptionKey("eip155:31337", TX, PAY_TO, PAYER.address);
    expect(key).toBe(`eip155:31337:${TX.toLowerCase()}:${PAY_TO.toLowerCase()}:${PAYER.address.toLowerCase()}`);
    expect(store.has(key)).toBe(true);
  });

  it("duplicate_settlement on replay; concurrent claims: exactly one succeeds", async () => {
    const f = fac({ store: new SqliteConsumptionStore(tmpStore()) });
    const pp = await proof(baseReq());
    const rs = await Promise.all(Array.from({ length: 8 }, () => f.settle(pp, baseReq())));
    expect(rs.filter((r) => r.success)).toHaveLength(1);
    expect(rs.filter((r) => r.errorReason === TP_ERR.duplicate)).toHaveLength(7);
  });

  it("durable store survives restart (close + new facilitator on same file)", async () => {
    const path = tmpStore();
    const s1 = new SqliteConsumptionStore(path);
    expect((await fac({ store: s1 }).settle(await proof(baseReq()), baseReq())).success).toBe(true);
    s1.close();
    const s2 = new SqliteConsumptionStore(path);
    expect(s2.has(transactionProofConsumptionKey("eip155:31337", TX, PAY_TO, PAYER.address))).toBe(true);
    expect((await fac({ store: s2 }).settle(await proof(baseReq()), baseReq())).errorReason).toBe(TP_ERR.duplicate);
    s2.close();
    // two independent store handles on one file: atomic across handles too
    const a = new SqliteConsumptionStore(path), b = new SqliteConsumptionStore(path);
    expect([a.tryConsume("k"), b.tryConsume("k")].filter(Boolean)).toHaveLength(1);
    a.close(); b.close();
  });

  it("default store is durable sqlite at storePath, lazily created", async () => {
    const path = tmpStore();
    const f = new X402NativeFacilitator({ publicClient: fakeReader().reader, storePath: path, now: () => BLOCK_TIME });
    expect(f.store).toBeInstanceOf(SqliteConsumptionStore);
    expect(f.store.durable).toBe(true);
    expect(new InMemoryConsumptionStore().durable).toBe(false);
    expect((await f.settle(await proof(baseReq()), baseReq())).success).toBe(true);
    (f.store as SqliteConsumptionStore).close();
  });

  it("proof age bound: boundary now == blockTime+max+skew ok, +1 expired", async () => {
    const edge = BLOCK_TIME + 300 + 60;
    expect((await fac({ now: edge }).settle(await proof(baseReq()), baseReq())).success).toBe(true);
    expect((await fac({ now: edge + 1 }).settle(await proof(baseReq()), baseReq())).errorReason).toBe(TP_ERR.expired);
  });

  it("re-checks expiry at claim step (window passes between step 3 and step 5)", async () => {
    let t = BLOCK_TIME + 360; const store = new InMemoryConsumptionStore();
    const { reader } = fakeReader();
    const slow = { ...reader, getBlockNumber: async () => { t = BLOCK_TIME + 361; return 10n; } } as NativeChainReader;
    const f = new X402NativeFacilitator({ publicClient: slow, store, now: () => t });
    expect((await f.settle(await proof(baseReq()), baseReq())).errorReason).toBe(TP_ERR.expired);
    expect(store.has(transactionProofConsumptionKey("eip155:31337", TX, PAY_TO, PAYER.address))).toBe(false);
  });

  it("rejects maxTimeoutSeconds different from advertised", async () => {
    const req = baseReq({}, 600);
    expect((await fac().settle(await proof(req), req)).errorReason).toBe(TP_ERR.maxTimeout);
  });

  it("requestHash comes from requirements; payload requestHash is rejected; wrong-hash signature fails", async () => {
    const rb = { requestBindingProfile: "http:1", requestBindingParams: { headers: [] }, requestHash: RH };
    const req = baseReq(rb);
    expect((await fac().settle(await proof(req, { payloadExtra: { requestHash: RH2 } }), req)).errorReason).toBe(TP_ERR.payload);
    expect((await fac().settle(await proof(req, { requestHash: RH2 }), req)).errorReason).toBe(TP_ERR.signature);
    // signature over no request hash while server binds -> signature failure
    expect((await fac().settle(await proof(req, { requestHash: "" }), req)).errorReason).toBe(TP_ERR.signature);
    expect((await fac().settle(await proof(req), req)).success).toBe(true);
  });

  it("request binding well-formedness and accepted/requirements equality", async () => {
    const rb = { requestBindingProfile: "http:1", requestBindingParams: { headers: [] }, requestHash: RH };
    const partial = baseReq({ requestHash: RH });
    expect((await fac().settle(await proof(partial), partial)).errorReason).toBe(TP_ERR.requestBinding);
    const badProfile = baseReq({ ...rb, requestBindingProfile: "grpc:1" });
    expect((await fac().settle(await proof(badProfile), badProfile)).errorReason).toBe(TP_ERR.requestBinding);
    const upper = baseReq({ ...rb, requestHash: RH.toUpperCase() });
    expect((await fac().settle(await proof(upper, { requestHash: "" }), upper)).errorReason).toBe(TP_ERR.requestBinding);
    const req = baseReq(rb);
    expect((await fac().settle(await proof(req, { accepted: baseReq({ ...rb, requestHash: RH2 }) }), req)).errorReason).toBe(TP_ERR.requestMismatch);
    expect((await fac().settle(await proof(req, { accepted: baseReq() }), req)).errorReason).toBe(TP_ERR.requestMismatch);
  });

  it("requirements mismatch, payment flow, binding mode, payload checks", async () => {
    const req = baseReq();
    const f = fac();
    expect((await f.settle(await proof(req, { accepted: { ...req, amount: "999" } }), req)).errorReason).toBe(TP_ERR.requirementsMismatch);
    expect((await f.settle(await proof(req, { accepted: { ...req, payTo: OTHER.address } }), req)).errorReason).toBe(TP_ERR.requirementsMismatch);
    expect((await f.settle(await proof(req, { accepted: { ...req, network: "eip155:1" } }), req)).errorReason).toBe(TP_ERR.requirementsMismatch);
    // checksum vs lowercase on the wire is NOT a mismatch
    expect((await f.verify(await proof(req, { accepted: { ...req, payTo: PAY_TO.toLowerCase() } }), req)).isValid).toBe(true);
    const flow = baseReq({ paymentFlow: "deferred" });
    expect((await f.settle(await proof(flow), flow)).errorReason).toBe(TP_ERR.paymentFlow);
    expect((await f.settle(await proof(req, { accepted: { ...req, extra: { ...req.extra, paymentFlow: undefined } } }), req)).errorReason).toBe(TP_ERR.paymentFlow);
    const commit = baseReq({ bindingMode: "commitment" });
    expect((await f.settle(await proof(commit), commit)).errorReason).toBe(TP_ERR.bindingMode);
    expect((await f.settle(await proof(req, { accepted: { ...req, extra: { ...req.extra, bindingMode: "instrument" } } }), req)).errorReason).toBe(TP_ERR.bindingMode);
    const noMode = baseReq({ bindingMode: undefined });
    expect((await f.verify(await proof(noMode), noMode)).isValid).toBe(true); // default signature
    const pp = await proof(req);
    expect((await f.settle({ ...pp, payload: { ...pp.payload, transactionId: "0x1234" } }, req)).errorReason).toBe(TP_ERR.payload);
    expect((await f.settle({ ...pp, payload: { ...pp.payload, payer: "0xabc" } }, req)).errorReason).toBe(TP_ERR.payload);
    expect((await f.settle({ ...pp, payload: { ...pp.payload, signature: "zz" } }, req)).errorReason).toBe(TP_ERR.payload);
    expect((await f.settle(await proof(req, { signer: OTHER }), req)).errorReason).toBe(TP_ERR.signature);
    const wrongChain = fac({ reader: fakeReader({ chainId: 1 }).reader });
    expect((await wrongChain.settle(await proof(req), req)).errorReason).toBe(TP_ERR.network);
  });

  it("transaction checks: not found, failed, transfer mismatch, insufficient amount", async () => {
    const req = baseReq();
    const mk = (t: Partial<FakeTx>) => fac({ reader: fakeReader({ txs: { [TX.toLowerCase()]: { from: PAYER.address, to: PAY_TO, value: AMOUNT, ...t } } }).reader });
    expect((await fac({ reader: fakeReader({ txs: {} }).reader }).settle(await proof(req), req)).errorReason).toBe(TP_ERR.notFound);
    expect((await mk({ status: "reverted" }).settle(await proof(req), req)).errorReason).toBe(TP_ERR.failed);
    expect((await mk({ to: OTHER.address }).settle(await proof(req), req)).errorReason).toBe(TP_ERR.transferMismatch);
    expect((await mk({ from: OTHER.address }).settle(await proof(req), req)).errorReason).toBe(TP_ERR.transferMismatch);
    expect((await mk({ value: AMOUNT - 1n }).settle(await proof(req), req)).errorReason).toBe(TP_ERR.insufficientAmount);
    expect((await mk({ value: AMOUNT + 1n }).settle(await proof(req), req)).success).toBe(true);
  });

  it("settlement_pending records nothing; same payload succeeds once final", async () => {
    const { reader, head } = fakeReader({ head: { n: 5n } });
    const store = new InMemoryConsumptionStore();
    const f = fac({ reader, store, minConfirmations: 3 });
    const pp = await proof(baseReq());
    const r1 = await f.settle(pp, baseReq());
    expect(r1).toMatchObject({ success: false, errorReason: TP_ERR.pending, transaction: TX.toLowerCase(), network: "eip155:31337" });
    expect(store.has(transactionProofConsumptionKey("eip155:31337", TX, PAY_TO, PAYER.address))).toBe(false);
    head.n = 7n;
    expect((await f.settle(pp, baseReq())).success).toBe(true);
    expect((await f.settle(pp, baseReq())).errorReason).toBe(TP_ERR.duplicate);
  });

  it("verify() never consumes", async () => {
    const store = new InMemoryConsumptionStore();
    const f = fac({ store });
    const pp = await proof(baseReq());
    expect((await f.verify(pp, baseReq())).isValid).toBe(true);
    expect((await f.verify(pp, baseReq())).isValid).toBe(true);
    expect((await f.settle(pp, baseReq())).success).toBe(true);
  });

  it("ERC-1271 contract payer accepted when reader supports getCode/readContract", async () => {
    const WALLET = "0x00000000000000000000000000000000000c0de1" as Hex;
    const { reader } = fakeReader({ txs: { [TX.toLowerCase()]: { from: WALLET, to: PAY_TO, value: AMOUNT } } });
    let seenHash: string | undefined;
    const r1271 = { ...reader, getCode: async () => "0x6000", readContract: async ({ args }: { args: [Hex, Hex] }) => { seenHash = args[0]; return "0x1626ba7e"; } } as unknown as NativeChainReader;
    const req = baseReq();
    const pp = await proof(req, { payer: WALLET, signer: OTHER });
    expect((await fac({ reader: r1271 }).settle(pp, req)).success).toBe(true);
    const b = buildTransactionProofBinding({ amount: req.amount, network: req.network, payTo: req.payTo, payer: WALLET, transactionId: TX });
    expect(seenHash).toBe(hashMessage({ raw: canonicalBindingBytes(b) }));
    expect((await fac({ reader }).settle(pp, req)).errorReason).toBe(TP_ERR.signature); // no getCode -> unsupported
  });
});

describe("client", () => {
  let server: Server | undefined;
  afterEach(async () => { await new Promise<void>((r) => (server ? server.close(() => r()) : r())); server = undefined; });

  async function setup(o: { minConfirmations?: number; extra?: Record<string, unknown> } = {}) {
    const fr = fakeReader({ head: { n: 5n } });
    const req = baseReq(o.extra);
    const f = new X402NativeFacilitator({ publicClient: fr.reader, store: new InMemoryConsumptionStore(), now: () => BLOCK_TIME + 10, minConfirmations: o.minConfirmations ?? 1 });
    const settles: string[] = [];
    const paid = createX402NodeMiddleware({ facilitator: { settle: async (pp, r) => { const s = await f.settle(pp, r); settles.push(s.errorReason ?? "ok"); fr.head.n++; return s; } }, requirements: req })(
      (_q, res) => { res.writeHead(200); res.end("ok"); });
    server = createServer((q, s) => void paid(q, s));
    await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(server!.address() as { port: number }).port}/`;
    let sent = 0;
    const walletClient = {
      account: PAYER, chain: { id: 31337 },
      sendTransaction: async () => { sent++; return TX; },
      signMessage: ({ message }: { message: { raw: Uint8Array } }) => PAYER.signMessage({ message }),
    } as never;
    const publicClient = { waitForTransactionReceipt: async () => ({ status: "success" }) } as never;
    return { url, settles, sent: () => sent, walletClient, publicClient };
  }

  it("retries settlement_pending with the same payload, never rebroadcasts, then succeeds", async () => {
    const s = await setup({ minConfirmations: 3 });
    const out = await createX402NativeClient({ walletClient: s.walletClient, publicClient: s.publicClient, retryDelayMs: 10 }).fetch(s.url);
    expect(out.response.status).toBe(200);
    expect(s.settles).toEqual([TP_ERR.pending, TP_ERR.pending, "ok"]);
    expect(out.attempts).toBe(3);
    expect(s.sent()).toBe(1);
    const pp = JSON.parse(Buffer.from(out.paymentSignatureHeader!, "base64").toString());
    expect(Object.keys(pp.payload).sort()).toEqual(["payer", "signature", "transactionId"]);
  });

  it("duplicate_settlement is terminal; maxRetries bounds pending retries", async () => {
    const s = await setup({ minConfirmations: 100 });
    const out = await createX402NativeClient({ walletClient: s.walletClient, publicClient: s.publicClient, retryDelayMs: 1, maxRetries: 2 }).fetch(s.url);
    expect(out.response.status).toBe(402);
    expect(out.attempts).toBe(3);
    expect(s.sent()).toBe(1);
    const d = await setup();
    const c = createX402NativeClient({ walletClient: d.walletClient, publicClient: d.publicClient, retryDelayMs: 1 });
    expect((await c.fetch(d.url)).response.status).toBe(200);
    const again = await c.fetch(d.url); // fake wallet returns the same tx hash -> duplicate
    expect(again.paymentResponse?.errorReason).toBe(TP_ERR.duplicate);
    expect(again.attempts).toBe(1);
  });

  it("validates entry before broadcasting (request binding, cap, payTo, chain)", async () => {
    const rb = { requestBindingProfile: "http:1", requestBindingParams: { headers: [] }, requestHash: RH };
    const s = await setup({ extra: rb });
    const mk = (o: object) => createX402NativeClient({ walletClient: s.walletClient, publicClient: s.publicClient, retryDelayMs: 1, ...o });
    await expect(mk({}).fetch(s.url)).rejects.toThrow(/UNVERIFIED_REQUEST_BINDING/);
    await expect(mk({ requestHash: RH2 }).fetch(s.url)).rejects.toThrow(/REQUEST_HASH_MISMATCH/);
    await expect(mk({ requestHash: RH, maxAmountWei: AMOUNT - 1n }).fetch(s.url)).rejects.toThrow(/AMOUNT_EXCEEDS_CAP/);
    await expect(mk({ requestHash: RH, allowedPayTo: [OTHER.address] }).fetch(s.url)).rejects.toThrow(/PAY_TO_NOT_ALLOWED/);
    expect(s.sent()).toBe(0);
    expect((await mk({ requestHash: RH }).fetch(s.url)).response.status).toBe(200);
    expect(s.sent()).toBe(1);
  });
});

it("ERC7528 constant is the native asset", () => { expect(ERC7528_NATIVE_ASSET.toLowerCase()).toBe("0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"); });
