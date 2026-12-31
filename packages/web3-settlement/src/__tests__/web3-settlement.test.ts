import { describe, it, expect } from "vitest";
import {
  loadMarooConfigFromEnv, createLocalSimMarooConfig, validateMarooConfig, TESTNET_RESET_NOTICE,
  MarooLocalSimulatorAdapter, MarooViemAdapter, marooChainFromConfig,
  OKRW_DECIMALS, ONE_OKRW_WEI, conversionIdFromKey, normalizeConversionKey, OKRW_CONVERSION_POOL_ABI,
  challengeToPaymentRequired, encodeChallengeHeader, decodeChallengeHeader, encodeProofHeader, decodeProofHeader, build402Response, X402_VERSION,
} from "../index.js";

const A = (n: number) => (`0x${n.toString(16).padStart(40, "0")}`) as `0x${string}`;
const issuer = A(1), user = A(2), merchant = A(3), worker = A(4), evaluator = A(5), agent = A(6);
const env = {
  MAROO_CHAIN_ID: "987654", MAROO_RPC_URL: "https://rpc.example.invalid",
  MAROO_OKRW_ADDRESS: A(0x11), MAROO_PCL_ADDRESS: A(0x12), MAROO_IDENTITY_REGISTRY_ADDRESS: A(0x13),
  MAROO_REPUTATION_REGISTRY_ADDRESS: A(0x14), MAROO_CONVERSION_POOL_ADDRESS: A(0x15),
};

describe("config", () => {
  it("loads dynamically from env", () => {
    const c = loadMarooConfigFromEnv(env);
    expect(c.chainId).toBe(987654);
    expect(c.okrwAddress).toBe(A(0x11));
    expect(c.conversionPoolAddress).toBe(A(0x15));
    expect(c.testnetResetNotice).toContain("2026-12-30 14:00-16:00 KST");
    expect(TESTNET_RESET_NOTICE).toMatch(/not affiliated/);
  });
  it("picks up a changed chain id after reset", () => {
    expect(loadMarooConfigFromEnv({ ...env, MAROO_CHAIN_ID: "111" }).chainId).toBe(111);
  });
  it("rejects missing/invalid values", () => {
    expect(() => loadMarooConfigFromEnv({ ...env, MAROO_CHAIN_ID: undefined })).toThrow(/MAROO_CHAIN_ID/);
    expect(() => validateMarooConfig({ ...createLocalSimMarooConfig(), okrwAddress: "0x12" as `0x${string}` })).toThrow();
    expect(() => createLocalSimMarooConfig({ chainId: -1 })).toThrow();
  });
});

const W = ONE_OKRW_WEI;
async function setup() {
  const s = new MarooLocalSimulatorAdapter();
  await s.mintDevOkrw(issuer, 1_000_000n * W);
  await s.mintDevOkrw(user, 100_000n * W);
  return s;
}

describe("native OKRW units", () => {
  it("uses 18 decimals", () => {
    expect(OKRW_DECIMALS).toBe(18);
    expect(ONE_OKRW_WEI).toBe(1_000_000_000_000_000_000n);
  });
  it("normalizes coordinator suffixes to one conversion id", () => {
    expect(normalizeConversionKey("k1:pay")).toBe("k1");
    expect(conversionIdFromKey("k1:pay")).toBe(conversionIdFromKey("k1:refund"));
    expect(conversionIdFromKey("k1:release")).toBe(conversionIdFromKey("k1"));
    expect(conversionIdFromKey("k1")).not.toBe(conversionIdFromKey("k2"));
    expect(OKRW_CONVERSION_POOL_ABI.some((x) => x.type === "function" && x.name === "depositInbound")).toBe(true);
  });
});

describe("simulator inbound escrow + outbound status", () => {
  it("deposit -> release adds pool liquidity", async () => {
    const s = await setup();
    await s.depositInbound({ idempotencyKey: "in1:pay", payer: user, amountWei: 10n * W });
    expect(await s.getOkrwBalance(user)).toBe(99_990n * W);
    expect((await s.getInboundEscrowStatus("in1", user)).state).toBe("escrowed");
    expect(await s.getTotalEscrowed()).toBe(10n * W);
    await s.releaseInbound({ idempotencyKey: "in1:release", payer: user });
    expect((await s.getInboundEscrowStatus("in1:pay", user)).state).toBe("released");
    expect(await s.getConversionPoolBalance()).toBe(10n * W);
    await expect(s.refundInbound({ idempotencyKey: "in1:refund", payer: user })).rejects.toThrow(/BAD_STATE/);
  });
  it("deposit -> refund restores payer; duplicate rejected", async () => {
    const s = await setup();
    await s.depositInbound({ idempotencyKey: "in2:pay", payer: user, amountWei: 5n * W });
    await expect(s.depositInbound({ idempotencyKey: "in2", payer: user, amountWei: 5n * W })).rejects.toThrow(/DUPLICATE/);
    await s.refundInbound({ idempotencyKey: "in2:refund", payer: user });
    expect(await s.getOkrwBalance(user)).toBe(100_000n * W);
    expect((await s.getInboundEscrowStatus("in2", user)).state).toBe("refunded");
    expect(await s.getTotalEscrowed()).toBe(0n);
  });
  it("isolates deposits and refunds by payer for a shared conversion ID", async () => {
    const s = await setup();
    await s.depositInbound({ idempotencyKey: "shared:pay", payer: issuer, amountWei: 1n });
    await s.depositInbound({ idempotencyKey: "shared:pay", payer: user, amountWei: 5n * W });
    await expect(s.releaseInbound({ idempotencyKey: "shared:release", payer: merchant })).rejects.toThrow("ESCROW_BAD_STATE: none");
    await s.refundInbound({ idempotencyKey: "shared:refund", payer: issuer });
    expect(await s.getInboundEscrowStatus("shared", issuer)).toEqual({ state: "refunded", payer: issuer, amount: 1n });
    expect(await s.getInboundEscrowStatus("shared", user)).toEqual({ state: "escrowed", payer: user, amount: 5n * W });
    expect(await s.getTotalEscrowed()).toBe(5n * W);
  });
  it("reports outbound settlement status", async () => {
    const s = await setup();
    await s.fundConversionPool(issuer, 100n * W);
    expect((await s.getOutboundSettlementStatus("o1")).isSettled).toBe(false);
    await s.settleFromConversionPool({ appId: "a", quoteId: "q", recipient: merchant, amountOkrwMinor: 3n * W, idempotencyKey: "o1" });
    expect(await s.getOutboundSettlementStatus("o1")).toEqual({ isSettled: true, recipient: merchant, amount: 3n * W });
  });
});

describe("conversion pool", () => {
  it("issuer funds and settles (wei)", async () => {
    const s = await setup();
    expect(await s.fundConversionPool(issuer, 500_000n * W)).toBe(500_000n * W);
    const r = await s.settleFromConversionPool({ appId: "app", quoteId: "q1", recipient: merchant, amountOkrwMinor: 10_000n * W, idempotencyKey: "k1" });
    expect(r.mode).toBe("maroo-local-simulation");
    expect(await s.getOkrwBalance(merchant)).toBe(10_000n * W);
    expect(await s.getConversionPoolBalance()).toBe(490_000n * W);
  });
  it("fails on insufficient pool", async () => {
    const s = await setup();
    await s.fundConversionPool(issuer, 100n);
    await expect(s.settleFromConversionPool({ appId: "a", quoteId: "q", recipient: merchant, amountOkrwMinor: 101n, idempotencyKey: "k" })).rejects.toThrow(/POOL_INSUFFICIENT/);
    expect(await s.getOkrwBalance(merchant)).toBe(0n);
  });
  it("is idempotent and detects key conflicts", async () => {
    const s = await setup();
    await s.fundConversionPool(issuer, 1000n);
    const inp = { appId: "a", quoteId: "q", recipient: merchant, amountOkrwMinor: 100n, idempotencyKey: "same" };
    const r1 = await s.settleFromConversionPool(inp);
    const r2 = await s.settleFromConversionPool(inp);
    expect(r2.txHash).toBe(r1.txHash);
    expect(await s.getOkrwBalance(merchant)).toBe(100n);
    await expect(s.settleFromConversionPool({ ...inp, amountOkrwMinor: 200n })).rejects.toThrow(/CONFLICT/);
  });
  it("rolls back on simulated failure", async () => {
    const s = await setup();
    await s.fundConversionPool(issuer, 1000n);
    s.simulateNextFailure("rpc timeout");
    await expect(s.settleFromConversionPool({ appId: "a", quoteId: "q", recipient: merchant, amountOkrwMinor: 100n, idempotencyKey: "f" })).rejects.toThrow(/rpc timeout/);
    expect(await s.getConversionPoolBalance()).toBe(1000n);
    const r = await s.settleFromConversionPool({ appId: "a", quoteId: "q", recipient: merchant, amountOkrwMinor: 100n, idempotencyKey: "f" });
    expect(r.txHash).toMatch(/^0x/);
  });
  it("enforces PCL limits by appId and agent", async () => {
    const s = await setup();
    await s.fundConversionPool(issuer, 10_000n);
    await s.setAppSpendingPolicy("app", { maxPerTxOkrwMinor: 500n, maxPerPeriodOkrwMinor: 800n, periodSeconds: 3600 });
    await expect(s.settleFromConversionPool({ appId: "app", quoteId: "q", recipient: merchant, amountOkrwMinor: 600n, idempotencyKey: "1" })).rejects.toThrow(/PER_TX/);
    await s.settleFromConversionPool({ appId: "app", quoteId: "q", recipient: merchant, amountOkrwMinor: 500n, idempotencyKey: "2" });
    await expect(s.settleFromConversionPool({ appId: "app", quoteId: "q", recipient: merchant, amountOkrwMinor: 400n, idempotencyKey: "3" })).rejects.toThrow(/PERIOD/);
    await s.setSpendingPolicy({ agentAddress: agent, maxPerTxOkrwMinor: 50n, maxPerPeriodOkrwMinor: 1000n, periodSeconds: 60 });
    await expect(s.settleFromConversionPool({ appId: "other", quoteId: "q", recipient: merchant, amountOkrwMinor: 60n, idempotencyKey: "4", agentAddress: agent })).rejects.toThrow(/PER_TX/);
  });
});

describe("PCL on transfers", () => {
  it("enforces per-tx, period and recipient allowlist", async () => {
    let t = 0;
    const s = new MarooLocalSimulatorAdapter({ now: () => t });
    await s.mintDevOkrw(user, 10_000n);
    await s.setSpendingPolicy({ agentAddress: user, maxPerTxOkrwMinor: 100n, maxPerPeriodOkrwMinor: 150n, periodSeconds: 10, allowedRecipients: [merchant] });
    await expect(s.transferOkrw({ from: user, to: merchant, amountMinor: 101n })).rejects.toThrow(/PER_TX/);
    await expect(s.transferOkrw({ from: user, to: worker, amountMinor: 1n })).rejects.toThrow(/RECIPIENT/);
    await s.transferOkrw({ from: user, to: merchant, amountMinor: 100n });
    await expect(s.transferOkrw({ from: user, to: merchant, amountMinor: 100n })).rejects.toThrow(/PERIOD/);
    t = 11_000;
    await s.transferOkrw({ from: user, to: merchant, amountMinor: 100n });
    expect(await s.getOkrwBalance(merchant)).toBe(200n);
  });
});

describe("ERC-8004", () => {
  it("registers and aggregates reputation", async () => {
    const s = await setup();
    const a = await s.registerAgent({ ownerAddress: worker, agentUri: "https://agent.example/card.json" });
    expect((await s.getAgent(a.agentId))?.agentUri).toContain("card.json");
    await s.submitReputationFeedback({ agentId: a.agentId, from: user, score: 80 });
    const r = await s.submitReputationFeedback({ agentId: a.agentId, from: merchant, score: 100 });
    expect(r.averageScore).toBe(90);
    await expect(s.submitReputationFeedback({ agentId: a.agentId, from: worker, score: 100 })).rejects.toThrow(/SELF/);
    await expect(s.submitReputationFeedback({ agentId: a.agentId, from: user, score: 101 })).rejects.toThrow();
  });
});

describe("x402", () => {
  it("challenge -> fulfill -> verify with @x402/core headers", async () => {
    const s = await setup();
    const ch = await s.createPaymentChallenge({ payTo: merchant, amountMinor: 500n, resource: "https://api.example/data" });
    const pr = challengeToPaymentRequired(ch);
    expect(pr.x402Version).toBe(X402_VERSION);
    expect(pr.accepts[0]!.network).toBe(`eip155:${s.config.chainId}`);
    expect(decodeChallengeHeader(encodeChallengeHeader(ch)).accepts[0]!.amount).toBe("500");
    expect(build402Response(ch).status).toBe(402);
    const proof = await s.fulfillPaymentChallenge({ challenge: ch, payer: user });
    expect((await s.verifyPaymentProof(ch, proof)).valid).toBe(true);
    expect((await s.verifyPaymentProof(ch, { ...proof, txHash: "0xdead" })).valid).toBe(false);
    expect(decodeProofHeader(encodeProofHeader(ch, proof)).payload.txHash).toBe(proof.txHash);
    await expect(s.fulfillPaymentChallenge({ challenge: ch, payer: user })).rejects.toThrow(/ALREADY/);
  });
});

describe("escrow", () => {
  it("releases on approval", async () => {
    const s = await setup();
    const e = await s.createEscrow({ payer: user, worker, evaluator, amountOkrwMinor: 1000n, taskDescription: "t" });
    await expect(s.evaluateEscrow({ escrowId: e.escrowId, evaluator: user, approve: true })).rejects.toThrow(/ONLY_EVALUATOR/);
    await s.submitWork({ escrowId: e.escrowId, worker, deliverableHash: "h" });
    const r = await s.evaluateEscrow({ escrowId: e.escrowId, evaluator, approve: true });
    expect(r.state).toBe("released");
    expect(await s.getOkrwBalance(worker)).toBe(1000n);
  });
  it("refunds on rejection and requires distinct roles", async () => {
    const s = await setup();
    const e = await s.createEscrow({ payer: user, worker, evaluator, amountOkrwMinor: 1000n, taskDescription: "t" });
    await s.submitWork({ escrowId: e.escrowId, worker, deliverableHash: "h" });
    expect((await s.evaluateEscrow({ escrowId: e.escrowId, evaluator, approve: false })).state).toBe("refunded");
    expect(await s.getOkrwBalance(user)).toBe(100_000n * W);
    await expect(s.createEscrow({ payer: user, worker, evaluator: worker, amountOkrwMinor: 1n, taskDescription: "t" })).rejects.toThrow(/DISTINCT/);
  });
});

describe("MarooViemAdapter", () => {
  it("instantiates from env config with dynamic chain", () => {
    const c = loadMarooConfigFromEnv(env);
    const v = new MarooViemAdapter(c);
    expect(v.chain.id).toBe(987654);
    expect(v.chain.rpcUrls.default.http[0]).toBe(env.MAROO_RPC_URL);
    expect(marooChainFromConfig({ ...c, chainId: 42 }).id).toBe(42);
    expect(v.publicClient.okrw).toBeDefined();
    expect(v.chain.nativeCurrency).toEqual({ name: "Testnet OKRW", symbol: "tOKRW", decimals: 18 });
    expect(marooChainFromConfig({ ...c, nativeSymbol: "OKRW" }).nativeCurrency.symbol).toBe("OKRW");
    expect(typeof v.verifyTestnetReadOnly).toBe("function");
    const p = v.buildSpendingPolicy({ agentAddress: agent, maxPerTxOkrwMinor: 1n, maxPerPeriodOkrwMinor: 2n, periodSeconds: 60 });
    expect(p).toBeDefined();
  });
});
