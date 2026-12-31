/**
 * Full ConversionCoordinator E2E on a real local EVM (anvil) using the native-OKRW OkrwConversionPool contract.
 * Signs only with anvil's publicly documented deterministic dev keys (test-only, no real value).
 * Skips automatically if the compiled artifact or anvil binary is unavailable.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createPublicClient, createWalletClient, defineChain, http, keccak256, toHex, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { ApprovalAuthority, PolicyEngine } from "@mobile-web3/policy-ifc";
import { ConversionCoordinator, InMemoryValueApp, ReceiptIssuer, verifyReceipt, type ConvertInput } from "@mobile-web3/app2app";
import {
  OKRW_CONVERSION_POOL_ABI, OWNER_APPROVAL_COMPONENTS, OkrwConversionPoolClient, conversionIdFromKey, ONE_OKRW_WEI,
} from "@mobile-web3/web3-settlement";

const here = dirname(fileURLToPath(import.meta.url));
const artifact = resolve(process.env.FOUNDRY_OUT ?? resolve(here, "../../../../contracts/out"), "OkrwConversionPool.sol/OkrwConversionPool.json");
const foundryAnvil = resolve(homedir(), ".foundry/bin/anvil");
const anvilBin = existsSync(foundryAnvil) ? foundryAnvil : "anvil";
const hasAnvil = existsSync(foundryAnvil) || spawnSync("anvil", ["--version"], { stdio: "ignore" }).status === 0;
const canRun = existsSync(artifact) && hasAnvil;
if (!canRun && process.env.REQUIRE_ANVIL_E2E === "1") {
  throw new Error("REQUIRE_ANVIL_E2E=1 but anvil or the compiled pool contract is missing. Install Foundry and run: cd contracts && forge build");
}

// Anvil public dev keys #0 (issuer), #1 (coordinator), #2 (payer), #3 (owner).
const ISSUER_KEY: Hex = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const COORD_KEY: Hex = "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d";
const PAYER_KEY: Hex = "0x5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a";
const OWNER_KEY: Hex = "0x7c852118294e51e653712a81e05800f419141751be58f605c371e15141b007a6";
const W = ONE_OKRW_WEI;
const USER = "user-e2e";
const PARTNER = "app.starlight.quest.anvil";
const partnerIdHash = keccak256(toHex(PARTNER));

const freePort = () => new Promise<number>((res, rej) => {
  const s = createServer(); s.unref(); s.on("error", rej);
  s.listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => res(p)); });
});

describe.skipIf(!canRun)("ConversionCoordinator × OkrwConversionPool on anvil (native OKRW)", () => {
  let anvil: ChildProcess | undefined;
  let rpc = "";
  const chain = defineChain({ id: 31337, name: "anvil", nativeCurrency: { name: "Testnet OKRW", symbol: "tOKRW", decimals: 18 }, rpcUrls: { default: { http: ["http://127.0.0.1"] } } });
  const issuer = privateKeyToAccount(ISSUER_KEY);
  const coordAcct = privateKeyToAccount(COORD_KEY);
  const payer = privateKeyToAccount(PAYER_KEY);
  const recipient = "0x00000000000000000000000000000000000c0de1" as const;

  const owner = privateKeyToAccount(OWNER_KEY);
  async function ownerSigns(quote: ReturnType<ConversionCoordinator["buildConsentPayload"]>["quote"], conversionId: Hex): Promise<NonNullable<ConvertInput["ownerApproval"]>> {
    const domain = { name: "MobileWeb3App2App", version: "1", chainId: chain.id, verifyingContract: pool, salt: partnerIdHash } as const;
    const message = {
      conversionId, quoteHash: quote.quoteHash, partnerIdHash,
      owner: owner.address, agent: payer.address, agentIdHash: keccak256(toHex("owner")), direction: 0 as const,
      amountIn: quote.amountIn, amountOut: quote.amountOut, recipient,
      nonce: BigInt(conversionId).toString(), deadline: quote.expiresAt,
    };
    const signature = await owner.signTypedData({
      domain, types: { OwnerApproval: OWNER_APPROVAL_COMPONENTS }, primaryType: "OwnerApproval",
      message: { ...message, amountIn: BigInt(message.amountIn), amountOut: BigInt(message.amountOut), nonce: BigInt(message.nonce), deadline: BigInt(message.deadline) },
    });
    return { protocolVersion: "1.0", scheme: "eip712", domain, message, signature };
  }

  const publicClient = (url: string) => createPublicClient({ chain, transport: http(url) });
  let pc: ReturnType<typeof publicClient>;
  let pool: `0x${string}`;
  let poolClient: OkrwConversionPoolClient;
  let authority: ApprovalAuthority;
  let receiptIssuer: ReceiptIssuer;
  let coordinator: ConversionCoordinator;
  let app: InMemoryValueApp;
  let seq = 0;
  const key = (p: string) => `${p}-${Date.now()}-${++seq}`;

  beforeAll(async () => {
    const port = await freePort();
    rpc = `http://127.0.0.1:${port}`;
    anvil = spawn(anvilBin, ["--port", String(port), "--chain-id", "31337", "--silent"], { stdio: "ignore" });
    pc = publicClient(rpc);
    let up = false;
    for (let i = 0; i < 100 && !up; i++) {
      try { await pc.getChainId(); up = true; } catch { await new Promise((r) => setTimeout(r, 100)); }
    }
    if (!up) throw new Error("anvil did not start");

    const wIssuer = createWalletClient({ account: issuer, chain, transport: http(rpc) });
    const wCoord = createWalletClient({ account: coordAcct, chain, transport: http(rpc) });
    const bytecode = JSON.parse(readFileSync(artifact, "utf8")).bytecode.object as Hex;
    const hash = await wIssuer.deployContract({ abi: OKRW_CONVERSION_POOL_ABI, bytecode, args: [issuer.address, coordAcct.address, 100_000n * W] });
    pool = (await pc.waitForTransactionReceipt({ hash })).contractAddress!;
    const issuerPool = new OkrwConversionPoolClient(pc, wIssuer, pool);
    await issuerPool.fund(1_000n * W);
    await issuerPool.registerOwner(partnerIdHash, owner.address, keccak256(toHex(USER)));
    poolClient = new OkrwConversionPoolClient(pc, wCoord, pool);

    authority = new ApprovalAuthority(undefined, { chainId: chain.id, verifyingContract: pool });
    const policy = new PolicyEngine({ authority, spendingLimits: { maxPerTxOkrwMinor: 10_000n * W, maxPerPeriodOkrwMinor: 50_000n * W } });
    receiptIssuer = new ReceiptIssuer();
    coordinator = new ConversionCoordinator({
      receiptIssuer,
      policyEvaluator: { evaluate: (req) => policy.evaluateActionPolicy(req) },
      settler: poolClient.toOkrwPoolSettler(),
    });
    app = new InMemoryValueApp({
      appId: PARTNER, displayName: "Starlight Quest (anvil)", assetSymbol: "GOLD",
      initialBalances: { [USER]: 50_000n },
      terms: {
        inboundRateNumerator: 100n, inboundRateDenominator: W, inboundBonusBps: 1000,
        outboundRateNumerator: W, outboundRateDenominator: 100n,
        maxInboundPerTxOkrwMinor: 1_000n * W, maxOutboundPerTxOkrwMinor: 1_000n * W,
        appPoolAddress: pool,
      },
    });
    coordinator.registerApp(app);
  }, 30_000);

  afterAll(() => {
    anvil?.kill("SIGKILL");
  });

  it("outbound: a forwarded owner approval settles and commits without an approval callback", async () => {
    const before = await pc.getBalance({ address: recipient });
    const poolBefore = await pc.getBalance({ address: pool });
    const quote = await app.getQuote({ userId: USER, amountIn: 2_500n }); // 25 OKRW
    expect(quote.amountOutOkrwMinor).toBe(25n * W);
    const payload = coordinator.buildConsentPayload(quote, recipient);
    const token = await authority.issueOneTimeApproval({ actionType: "payment", action: "value.convert", callerAgentId: "owner", recipient, payload, ttlSeconds: 120 });
    const idem = key("out");
    expect(token.message.conversionId).not.toBe(conversionIdFromKey(idem));
    const ownerApproval = await ownerSigns(payload.quote, conversionIdFromKey(idem));
    const r = await coordinator.convert({ appId: app.manifest.appId, quoteId: quote.quoteId, recipient, callerAgentId: "owner", idempotencyKey: idem, approvalToken: token, ownerApproval });
    expect(r.ok, JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(true);
    if (!r.ok) return;
    expect(r.hold.status).toBe("committed");
    expect(r.mode).toBe("maroo-viem-rpc");
    expect(await pc.getBalance({ address: recipient })).toBe(before + 25n * W);
    expect(await pc.getBalance({ address: pool })).toBe(poolBefore - 25n * W);
    expect((await poolClient.getOutboundStatus(conversionIdFromKey(idem))).isSettled).toBe(true);
    expect(verifyReceipt(r.receipt, receiptIssuer.publicKeyPem)).toBe(true);
    const bal = await app.getBalance(USER);
    expect(bal.available).toBe(47_500n);
    expect(bal.held).toBe(0n);
  }, 60_000);

  it("outbound without the owner's EIP-712 approval pays nothing, even with a valid coordinator token", async () => {
    const before = await pc.getBalance({ address: recipient });
    const quote = await app.getQuote({ userId: USER, amountIn: 100n });
    const payload = coordinator.buildConsentPayload(quote, recipient);
    const token = await authority.issueOneTimeApproval({ actionType: "payment", action: "value.convert", callerAgentId: "owner", recipient, payload, ttlSeconds: 120 });
    const idem = key("out-unsigned");
    const r = await coordinator.convert({ appId: app.manifest.appId, quoteId: quote.quoteId, recipient, callerAgentId: "owner", idempotencyKey: idem, approvalToken: token });
    expect(r.ok).toBe(false);
    expect(r).toMatchObject({ error: expect.stringContaining("OWNER_APPROVAL_REQUIRED"), compensated: true, hold: { status: "released" } });
    expect(await pc.getBalance({ address: recipient })).toBe(before);
    expect((await poolClient.getOutboundStatus(conversionIdFromKey(idem))).isSettled).toBe(false);
  }, 60_000);

  it("inbound: on-chain depositInbound escrow → app credit base+bonus → releaseInbound", async () => {
    const poolBefore = await poolClient.getPoolBalance();
    const balBefore = await app.getBalance(USER);
    const quote = await app.getInboundQuote({ userId: USER, amountInOkrwMinor: 10n * W });
    expect(quote.baseAmountOut).toBe(1_000n);
    expect(quote.bonusAmountOut).toBe(100n);
    const payload = coordinator.buildInboundConsentPayload(quote, payer.address);
    const token = await authority.issueOneTimeApproval({ actionType: "payment", action: "value.convert.inbound", callerAgentId: "owner", recipient: quote.appPoolAddress, payload, ttlSeconds: 120 });
    const idem = key("in");
    const r = await coordinator.convertInbound({ appId: app.manifest.appId, quoteId: quote.quoteId, payer: payer.address, callerAgentId: "owner", idempotencyKey: idem, approvalToken: token });
    expect(r.ok, JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v))).toBe(true);
    if (!r.ok) return;
    expect(verifyReceipt(r.receipt, receiptIssuer.publicKeyPem)).toBe(true);
    const escrow = await poolClient.getInboundEscrow(payer.address, conversionIdFromKey(idem));
    expect(escrow.state).toBe("released");
    expect(escrow.amount).toBe(10n * W);
    const poolAfter = await poolClient.getPoolBalance();
    expect(poolAfter.total).toBe(poolBefore.total + 10n * W);
    expect(poolAfter.escrowed).toBe(0n);
    const balAfter = await app.getBalance(USER);
    expect(balAfter.available - balBefore.available).toBe(1_000n); // convertible
    expect(balAfter.bonus - balBefore.bonus).toBe(100n); // non-convertible
  }, 60_000);

  it("inbound failure: depositInbound → forced credit failure → on-chain refundInbound to payer", async () => {
    const payerBefore = await pc.getBalance({ address: payer.address });
    const poolBefore = await poolClient.getPoolBalance();
    const balBefore = await app.getBalance(USER);
    const quote = await app.getInboundQuote({ userId: USER, amountInOkrwMinor: 7n * W });
    const payload = coordinator.buildInboundConsentPayload(quote, payer.address);
    const token = await authority.issueOneTimeApproval({ actionType: "payment", action: "value.convert.inbound", callerAgentId: "owner", recipient: quote.appPoolAddress, payload, ttlSeconds: 120 });
    app.simulateNextCreditFailure("SIMULATED_APP_CREDIT_OUTAGE");
    const idem = key("in-fail");
    const r = await coordinator.convertInbound({ appId: app.manifest.appId, quoteId: quote.quoteId, payer: payer.address, callerAgentId: "owner", idempotencyKey: idem, approvalToken: token });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.compensated, r.error).toBe(true);
    expect(r.refundTxHash).toMatch(/^0x[0-9a-f]{64}$/i);
    expect(r.receipt && verifyReceipt(r.receipt, receiptIssuer.publicKeyPem)).toBe(true);
    expect((await poolClient.getInboundEscrow(payer.address, conversionIdFromKey(idem))).state).toBe("refunded");
    // Coordinator wallet funded the escrow on the payer's behalf; the refund lands on the payer on-chain.
    expect(await pc.getBalance({ address: payer.address })).toBe(payerBefore + 7n * W);
    expect(await poolClient.getPoolBalance()).toEqual(poolBefore);
    const balAfter = await app.getBalance(USER);
    expect(balAfter.available).toBe(balBefore.available);
    expect(balAfter.bonus).toBe(balBefore.bonus);
  }, 60_000);
});
