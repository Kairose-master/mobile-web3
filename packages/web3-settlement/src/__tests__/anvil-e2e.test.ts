import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, encodeAbiParameters, hashTypedData, http, keccak256, parseAbi, toFunctionSelector, toHex, zeroHash, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import {
  OKRW_CONVERSION_POOL_ABI, OWNER_APPROVAL_COMPONENTS, OkrwConversionPoolClient, conversionIdFromKey, inboundEscrowKey, ONE_OKRW_WEI,
  type OwnerApprovalRequest, type SignedOwnerApproval,
} from "../index.js";

const here = dirname(fileURLToPath(import.meta.url));
const outDir = process.env.FOUNDRY_OUT ?? resolve(here, "../../../../contracts/out");
const artifact = resolve(outDir, "OkrwConversionPool.sol/OkrwConversionPool.json");
const walletArtifact = resolve(outDir, "Mock1271Wallet.sol/Mock1271Wallet.json");
const bytecodeFrom = (path: string): Hex => JSON.parse(readFileSync(path, "utf8")).bytecode.object;
const anvilBin = [resolve(homedir(), ".foundry/bin/anvil")].find(existsSync) ?? "anvil";
// Anvil's publicly documented deterministic dev keys (test-only, hold no real value).
const KEYS: Hex[] = [
  "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
];
const W = ONE_OKRW_WEI;

const freePort = () => new Promise<number>((res, rej) => {
  const s = createServer(); s.unref(); s.on("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
});

const canRun = existsSync(artifact);
const hasWalletArtifact = existsSync(walletArtifact);
if ((!canRun || !hasWalletArtifact) && process.env.REQUIRE_ANVIL_E2E === "1") {
  throw new Error("REQUIRE_ANVIL_E2E=1 but the compiled pool or ERC-1271 wallet artifact is missing. Run: cd contracts && forge build");
}
let anvil: ChildProcess | undefined;

describe.skipIf(!canRun)("anvil e2e: OkrwConversionPool (native OKRW)", () => {
  let rpc = "";
  const chain = defineChain({ id: 31337, name: "anvil", nativeCurrency: { name: "Testnet OKRW", symbol: "tOKRW", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1"] } } });

  beforeAll(async () => {
    const port = await freePort();
    rpc = `http://127.0.0.1:${port}`;
    anvil = spawn(anvilBin, ["--port", String(port), "--chain-id", "31337", "--silent"], { stdio: "ignore" });
    const pc = createPublicClient({ transport: http(rpc) });
    for (let i = 0; i < 100; i++) {
      try { await pc.getChainId(); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    throw new Error("anvil did not start");
  }, 20_000);

  afterAll(() => { anvil?.kill("SIGKILL"); });

  async function deployPool() {
    const pc = createPublicClient({ chain, transport: http(rpc) });
    const issuer = privateKeyToAccount(KEYS[0]!);
    const coordKey = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a" as Hex; // anvil #2
    const payerKey = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6" as Hex; // anvil #3
    const coord = privateKeyToAccount(coordKey);
    const payer = privateKeyToAccount(payerKey);
    const recipient = "0x00000000000000000000000000000000000beef1" as const;
    const wIssuer = createWalletClient({ account: issuer, chain, transport: http(rpc) });
    const wCoord = createWalletClient({ account: coord, chain, transport: http(rpc) });
    const wPayer = createWalletClient({ account: payer, chain, transport: http(rpc) });

    const bytecode = bytecodeFrom(artifact);
    const deployHash = await wIssuer.deployContract({ abi: OKRW_CONVERSION_POOL_ABI, bytecode, args: [issuer.address, coord.address, 1000n * W] });
    const pool = (await pc.waitForTransactionReceipt({ hash: deployHash })).contractAddress!;

    const asIssuer = new OkrwConversionPoolClient(pc, wIssuer, pool);
    const asCoord = new OkrwConversionPoolClient(pc, wCoord, pool);
    const asPayer = new OkrwConversionPoolClient(pc, wPayer, pool);

    await asIssuer.fund(500n * W);
    return { pc, issuer, payer, recipient, wIssuer, wCoord, asIssuer, asCoord, asPayer, pool };
  }

  it("isolates inbound escrows and retries for two payers sharing an ID", async () => {
    const { pc, issuer, payer, recipient, asIssuer, asCoord, pool } = await deployPool();
    const settler = asCoord.toOkrwPoolSettler();
    const key = "shared-inbound";
    const id = conversionIdFromKey(key);
    const payment = { appId: "a", quoteId: "q", payer: payer.address, appPoolAddress: pool, amountOkrwMinor: 20n * W, idempotencyKey: `${key}:pay` };
    const release = { payer: payer.address, idempotencyKey: `${key}:release` };

    await expect(asIssuer.depositInbound(id, payer.address, 1n)).rejects.toThrow(/NotPayerOrCoordinator/);
    await asIssuer.depositInbound(id, issuer.address, 1n);
    expect((await settler.payIntoAppPool(payment)).txHash).not.toBe(zeroHash);
    expect((await settler.payIntoAppPool(payment)).txHash).toBe(zeroHash);
    await expect(settler.payIntoAppPool({ ...payment, amountOkrwMinor: 21n * W })).rejects.toThrow("IDEMPOTENCY_KEY_CONFLICT");
    expect(await settler.getInboundEscrowStatus(key, payer.address)).toMatchObject({ status: "escrowed", amount: 20n * W });
    expect(await asCoord.getInboundEscrow(issuer.address, id)).toEqual({ state: "escrowed", payer: issuer.address, amount: 1n });
    const issuerKey = inboundEscrowKey(issuer.address, id);
    expect(await pc.readContract({ address: pool, abi: OKRW_CONVERSION_POOL_ABI, functionName: "inboundEscrowKey", args: [issuer.address, id] })).toBe(issuerKey);
    expect(await pc.readContract({ address: pool, abi: OKRW_CONVERSION_POOL_ABI, functionName: "escrows", args: [issuerKey] })).toEqual([1, issuer.address, 1n]);

    // Legacy JavaScript callers must fail rather than resolving to either payer.
    await expect(Reflect.apply(settler.getInboundEscrowStatus, undefined, [key])).rejects.toThrow("INBOUND_PAYER_REQUIRED");
    await expect(Reflect.apply(settler.releaseInbound, undefined, [{ idempotencyKey: key }])).rejects.toThrow("INBOUND_PAYER_REQUIRED");
    await expect(settler.releaseInbound({ ...release, payer: recipient })).rejects.toThrow("ESCROW_BAD_STATE: none");
    const refund = { ...payment, payer: issuer.address, amountOkrwMinor: 1n, reason: "test refund", idempotencyKey: `${key}:refund` };
    await expect(settler.refundFromAppPool({ ...refund, payer: recipient })).rejects.toThrow("ESCROW_BAD_STATE: none");
    const before = await pc.getBalance({ address: issuer.address });
    await settler.refundFromAppPool(refund);
    expect((await settler.refundFromAppPool(refund)).txHash).toBe(zeroHash);
    expect(await pc.getBalance({ address: issuer.address })).toBe(before + 1n);
    expect((await settler.getInboundEscrowStatus(key, payer.address)).state).toBe("escrowed");
    await settler.releaseInbound(release);
    expect((await settler.releaseInbound(release)).txHash).toBe(zeroHash);
    expect((await settler.getInboundEscrowStatus(key, payer.address)).state).toBe("released");
    expect((await settler.getInboundEscrowStatus(key, issuer.address)).state).toBe("refunded");
  }, 60_000);

  it("registers partner owners, settles, escrows, releases and refunds with real native balances", async () => {
    const { pc, issuer, payer, recipient, wCoord, asIssuer, asCoord, asPayer, pool } = await deployPool();
    expect(await pc.getBalance({ address: pool })).toBe(500n * W);

    // Test-only owner key (anvil #4). The coordinator never signs as the owner.
    const owner = privateKeyToAccount("0x47e179ec197488593b187f80a00eb0da91f1b9d0b13f8733639f19c30a34926a");
    const partnerIdHash = keccak256(toHex("partner-e2e"));
    const sign = async (message: SignedOwnerApproval["message"]): Promise<SignedOwnerApproval> => ({
      message,
      signature: await owner.signTypedData({
        domain: { name: "MobileWeb3App2App", version: "1", chainId: chain.id, verifyingContract: pool, salt: partnerIdHash },
        types: { OwnerApproval: OWNER_APPROVAL_COMPONENTS },
        primaryType: "OwnerApproval",
        message: {
          ...message, amountIn: BigInt(message.amountIn), amountOut: BigInt(message.amountOut),
          nonce: BigInt(message.nonce), deadline: BigInt(message.deadline),
        },
      }),
    });
    let nonce = 0;
    const approve = (r: OwnerApprovalRequest) => sign({
      conversionId: r.conversionId, quoteHash: keccak256(toHex(r.quoteId)), partnerIdHash,
      owner: owner.address, agent: payer.address, agentIdHash: keccak256(toHex("agent-e2e")), direction: 0,
      amountIn: "700", amountOut: r.amountOutWei.toString(), recipient: r.recipient,
      nonce: String(++nonce), deadline: Math.floor(Date.now() / 1000) + 3600,
    });

    // outbound via coordinator-compatible settler
    const out = { appId: "a", quoteId: "q1", recipient, amountOkrwMinor: 7n * W, idempotencyKey: "out-1" };
    const ownerApproval = await approve({ ...out, conversionId: conversionIdFromKey(out.idempotencyKey), amountOutWei: out.amountOkrwMinor });
    const accountIdHash = keccak256(toHex("account-e2e"));
    const otherPartner = keccak256(toHex("other-partner"));
    expect(await asCoord.isRegisteredOwner(partnerIdHash, owner.address)).toBe(false);
    await expect(asCoord.settleOutboundWithOwnerApproval(ownerApproval)).rejects.toThrow(/OwnerNotRegistered/);
    await expect(asPayer.registerOwner(partnerIdHash, owner.address, accountIdHash)).rejects.toThrow(/NotIssuerOrRegistrar/);
    await expect(asIssuer.registerOwner(partnerIdHash, owner.address, zeroHash)).rejects.toThrow(/ZeroAccountId/);
    await asIssuer.registerOwner(partnerIdHash, owner.address, accountIdHash);
    expect(await asCoord.isRegisteredOwner(partnerIdHash, owner.address)).toBe(true);
    expect(await asCoord.registeredOwnerAccount(partnerIdHash, owner.address)).toBe(accountIdHash);
    expect(await asCoord.isRegisteredOwner(otherPartner, owner.address)).toBe(false);

    await asIssuer.setPartnerRegistrar(partnerIdHash, payer.address);
    await asPayer.revokeOwner(partnerIdHash, owner.address);
    expect(await asCoord.isRegisteredOwner(partnerIdHash, owner.address)).toBe(false);
    expect(await asCoord.registeredOwnerAccount(partnerIdHash, owner.address)).toBe(zeroHash);
    await expect(asCoord.settleOutboundWithOwnerApproval(ownerApproval)).rejects.toThrow(/OwnerNotRegistered/);
    await expect(asPayer.registerOwners(partnerIdHash, [owner.address], [])).rejects.toThrow(/ArrayLengthMismatch/);
    await asPayer.registerOwners(partnerIdHash, [owner.address], [accountIdHash]);
    expect(await asCoord.registeredOwnerAccount(partnerIdHash, owner.address)).toBe(accountIdHash);

    await expect(asCoord.toOkrwPoolSettler().settleFromConversionPool(out)).rejects.toThrow("OWNER_APPROVAL_REQUIRED");
    const changed = (change: Partial<OwnerApprovalRequest>) =>
      asCoord.toOkrwPoolSettler({ getOwnerApproval: (r) => approve({ ...r, ...change }) }).settleFromConversionPool(out);
    await expect(changed({ amountOutWei: 8n * W })).rejects.toThrow("OWNER_APPROVAL_MISMATCH");
    await expect(changed({ recipient: payer.address })).rejects.toThrow("OWNER_APPROVAL_MISMATCH");
    await expect(changed({ conversionId: conversionIdFromKey("other") })).rejects.toThrow("OWNER_APPROVAL_MISMATCH");
    const forged = asCoord.toOkrwPoolSettler({
      getOwnerApproval: async (r) => { const a = await approve(r); return { ...a, message: { ...a.message, agent: issuer.address } }; },
    });
    await expect(forged.settleFromConversionPool(out)).rejects.toThrow(/InvalidSignature/);
    expect(await pc.getBalance({ address: recipient })).toBe(0n);

    const settler = asCoord.toOkrwPoolSettler();
    await settler.settleFromConversionPool({ ...out, ownerApproval });
    expect(await pc.getBalance({ address: recipient })).toBe(7n * W);
    expect(await settler.getOutboundSettlementStatus("out-1")).toEqual({ status: "settled", isSettled: true, recipient: expect.stringMatching(/beef1$/i), amount: 7n * W });
    // idempotent retry does not double pay
    await settler.settleFromConversionPool(out);
    expect(await pc.getBalance({ address: recipient })).toBe(7n * W);
    // a new, validly signed approval cannot pay the same conversion again
    const again = await approve({ ...out, conversionId: conversionIdFromKey("out-1"), amountOutWei: 1n });
    await expect(asCoord.settleOutboundWithOwnerApproval(again)).rejects.toThrow(/DuplicateConversion/);
    // only the coordinator submits, even with a valid approval
    const unused = await approve({ ...out, conversionId: conversionIdFromKey("out-2"), amountOutWei: 1n });
    await expect(asPayer.settleOutboundWithOwnerApproval(unused)).rejects.toThrow(/NotCoordinator/);

    // the removed unsigned settle(bytes32,address,uint256): a real coordinator transaction reverts and pays nothing
    expect(OKRW_CONVERSION_POOL_ABI.some((e) => e.type === "function" && (e.name as string) === "settle")).toBe(false);
    const legacyArgs = encodeAbiParameters(
      [{ type: "bytes32" }, { type: "address" }, { type: "uint256" }], [conversionIdFromKey("legacy"), recipient, W],
    );
    const legacyHash = await wCoord.sendTransaction({
      to: pool, data: `${toFunctionSelector("settle(bytes32,address,uint256)")}${legacyArgs.slice(2)}`, gas: 500_000n,
    });
    expect((await pc.waitForTransactionReceipt({ hash: legacyHash })).status).toBe("reverted");
    expect(await pc.getBalance({ address: recipient })).toBe(7n * W);
    expect((await asCoord.getOutboundStatus(conversionIdFromKey("legacy"))).isSettled).toBe(false);

    // inbound deposit -> release
    const idA = conversionIdFromKey("in-A:pay");
    const before = await pc.getBalance({ address: payer.address });
    await asPayer.depositInbound(idA, payer.address, 20n * W);
    expect(await asPayer.getInboundEscrow(payer.address, idA)).toEqual({ state: "escrowed", payer: payer.address, amount: 20n * W });
    expect((await asIssuer.getPoolBalance()).escrowed).toBe(20n * W);
    await expect(asIssuer.withdraw(issuer.address, 494n * W)).rejects.toThrow(/InsufficientLiquidity/);
    await settler.releaseInbound({ payer: payer.address, idempotencyKey: "in-A:release" });
    expect((await asCoord.getInboundEscrow(payer.address, idA)).state).toBe("released");
    expect(await asIssuer.getPoolBalance()).toEqual({ total: 513n * W, available: 513n * W, escrowed: 0n });

    // inbound deposit -> refund (via settler; :pay and :refund map to the same id)
    await asPayer.depositInbound(conversionIdFromKey("in-B"), payer.address, 30n * W);
    const mid = await pc.getBalance({ address: payer.address });
    await settler.refundFromAppPool({ appId: "a", quoteId: "q2", payer: payer.address, appPoolAddress: pool, amountOkrwMinor: 30n * W, reason: "credit failed", idempotencyKey: "in-B:refund" });
    expect(await pc.getBalance({ address: payer.address })).toBe(mid + 30n * W);
    expect((await settler.getInboundEscrowStatus("in-B:pay", payer.address)).state).toBe("refunded");
    // payer net: paid 20 (released) + gas; refund restored the 30
    const after = await pc.getBalance({ address: payer.address });
    expect(before - after > 20n * W).toBe(true);
    expect(before - after < 21n * W).toBe(true);
    expect(await pc.getBalance({ address: pool })).toBe(513n * W);

    await asIssuer.withdraw(issuer.address, 13n * W);
    expect(await pc.getBalance({ address: pool })).toBe(500n * W);
  }, 60_000);

  it.skipIf(!hasWalletArtifact)("settles for a registered ERC-1271 wallet using a non-65-byte signature", async () => {
    const { pc, payer, recipient, wIssuer, asIssuer, asCoord, pool } = await deployPool();
    const walletAbi = parseAbi(["constructor(uint8 mode)", "function approve(bytes32 digest, bytes signature)"]);
    const hash = await wIssuer.deployContract({ abi: walletAbi, bytecode: bytecodeFrom(walletArtifact), args: [0] });
    const owner = (await pc.waitForTransactionReceipt({ hash })).contractAddress!;
    const appId = "contract-wallet-partner";
    const partnerIdHash = keccak256(toHex(appId));
    await asIssuer.registerOwner(partnerIdHash, owner, keccak256(toHex("contract-wallet-account")));

    const idempotencyKey = "contract-wallet-outbound";
    const quoteId = "contract-wallet-quote";
    const message = {
      conversionId: conversionIdFromKey(idempotencyKey), quoteHash: keccak256(toHex(quoteId)), partnerIdHash,
      owner, agent: payer.address, agentIdHash: keccak256(toHex("agent-e2e")), direction: 0,
      amountIn: 100n, amountOut: W, recipient, nonce: 1n, deadline: (await pc.getBlock()).timestamp + 3600n,
    };
    const digest = hashTypedData({
      domain: { name: "MobileWeb3App2App", version: "1", chainId: chain.id, verifyingContract: pool, salt: partnerIdHash },
      types: { OwnerApproval: OWNER_APPROVAL_COMPONENTS }, primaryType: "OwnerApproval", message,
    });
    const signature = "0x123456";
    const configure = await wIssuer.writeContract({ address: owner, abi: walletAbi, functionName: "approve", args: [digest, signature] });
    expect((await pc.waitForTransactionReceipt({ hash: configure })).status).toBe("success");
    const settler = asCoord.toOkrwPoolSettler();
    const input = { appId, quoteId, recipient, amountOkrwMinor: W, idempotencyKey };
    await expect(settler.settleFromConversionPool({ ...input, ownerApproval: { message, signature: "0x123457" } })).rejects.toThrow(/InvalidSignature/);
    const before = await pc.getBalance({ address: recipient });
    await settler.settleFromConversionPool({ ...input, ownerApproval: { message, signature } });
    expect(await pc.getBalance({ address: recipient })).toBe(before + W);
    expect(await settler.getOutboundSettlementStatus(idempotencyKey)).toMatchObject({ status: "settled", amount: W });
  }, 60_000);
});
