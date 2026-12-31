import { ERC7528_NATIVE_ASSET } from "./x402.js";
import { randomBytes } from "node:crypto";
import { sha256Hex } from "@mobile-web3/shared";
import type {
  AgentIdentityRecord, EscrowRecord, PclSpendingPolicy, ReputationSummary,
  SettlementAdapter, X402Challenge, X402PaymentProof,
} from "@mobile-web3/shared";
import { createLocalSimMarooConfig, type MarooSettlementConfig } from "./config.js";
import { conversionIdFromKey, inboundEscrowKey, normalizeConversionKey, type InboundEscrowState } from "./pool-contract.js";

type Addr = `0x${string}`;
const lc = (a: string) => a.toLowerCase();
const txh = (x: unknown): Addr => `0x${sha256Hex({ x, r: randomBytes(8).toString("hex") })}`;

export interface ConversionSettleInput {
  appId: string; quoteId: string; recipient: Addr; amountOkrwMinor: bigint; idempotencyKey: string; agentAddress?: Addr;
}
export interface ConversionSettleResult { txHash: Addr; mode: "maroo-local-simulation" }

/**
 * Local simulation of Maroo with NATIVE OKRW semantics: all amounts are wei (18 decimals, ONE_OKRW_WEI = 10n**18n).
 * Field names keep the historical `...OkrwMinor` suffix; "minor unit" == wei.
 */
export class MarooLocalSimulatorAdapter implements SettlementAdapter {
  readonly mode = "maroo-local-simulation" as const;
  readonly config: MarooSettlementConfig;
  private balances = new Map<string, bigint>();
  private policies = new Map<string, PclSpendingPolicy>();
  private spent = new Map<string, { start: number; total: bigint }>();
  private agents = new Map<string, AgentIdentityRecord>();
  private rep = new Map<string, ReputationSummary>();
  private challenges = new Map<string, X402Challenge>();
  private paid = new Map<string, X402PaymentProof>();
  private escrows = new Map<string, EscrowRecord>();
  private pool = 0n;
  private poolSettlements = new Map<string, { input: ConversionSettleInput; result: ConversionSettleResult }>();
  private inbound = new Map<string, { state: InboundEscrowState; payer: Addr; amount: bigint }>();
  private totalEscrowed = 0n;
  private nextFailure: string | null = null;
  private seq = 0;
  private now: () => number;

  constructor(opts: { config?: MarooSettlementConfig; now?: () => number } = {}) {
    this.config = opts.config ?? createLocalSimMarooConfig();
    this.now = opts.now ?? Date.now;
  }

  private escrowVault(): string { return lc(this.config.escrowAddress ?? "0x" + "e".repeat(40)); }
  private bal(a: string) { return this.balances.get(lc(a)) ?? 0n; }
  private add(a: string, v: bigint) { this.balances.set(lc(a), this.bal(a) + v); }

  /** Test hook: next settleFromConversionPool call fails after reservation and rolls back. */
  simulateNextFailure(reason: string): void { this.nextFailure = reason; }

  // ---- PCL ----
  async setSpendingPolicy(p: PclSpendingPolicy): Promise<void> {
    if (p.maxPerTxOkrwMinor < 0n || p.maxPerPeriodOkrwMinor < 0n || p.periodSeconds <= 0) throw new Error("PCL: invalid policy");
    this.policies.set(lc(p.agentAddress), { ...p });
  }
  /** Policy can be keyed by agent address or by appId. */
  async setAppSpendingPolicy(appId: string, p: Omit<PclSpendingPolicy, "agentAddress">): Promise<void> {
    this.policies.set(`app:${appId}`, { ...p, agentAddress: "0x" + "0".repeat(40) as Addr });
  }
  private checkPcl(key: string, to: string, amt: bigint): () => void {
    const p = this.policies.get(key);
    if (!p) return () => {};
    if (amt > p.maxPerTxOkrwMinor) throw new Error(`PCL_PER_TX_LIMIT: ${amt} > ${p.maxPerTxOkrwMinor}`);
    if (p.allowedRecipients && !p.allowedRecipients.map(lc).includes(lc(to))) throw new Error("PCL_RECIPIENT_NOT_ALLOWED");
    const t = this.now();
    let w = this.spent.get(key);
    if (!w || t - w.start >= p.periodSeconds * 1000) w = { start: t, total: 0n };
    if (w.total + amt > p.maxPerPeriodOkrwMinor) throw new Error("PCL_PERIOD_LIMIT");
    const win = w;
    return () => { win.total += amt; this.spent.set(key, win); };
  }

  // ---- OKRW ----
  async mintDevOkrw(to: Addr, amt: bigint): Promise<bigint> {
    if (amt <= 0n) throw new Error("amount must be positive");
    this.add(to, amt); return this.bal(to);
  }
  async getOkrwBalance(a: Addr): Promise<bigint> { return this.bal(a); }
  async transferOkrw(i: { from: Addr; to: Addr; amountMinor: bigint; memo?: string }): Promise<{ txHash: Addr }> {
    if (i.amountMinor <= 0n) throw new Error("amount must be positive");
    const commit = this.checkPcl(lc(i.from), i.to, i.amountMinor);
    if (this.bal(i.from) < i.amountMinor) throw new Error("OKRW_INSUFFICIENT_BALANCE");
    this.add(i.from, -i.amountMinor); this.add(i.to, i.amountMinor); commit();
    return { txHash: txh(i) };
  }

  // ---- Conversion pool ----
  async fundConversionPool(issuer: Addr, amt: bigint): Promise<bigint> {
    if (amt <= 0n) throw new Error("amount must be positive");
    if (this.bal(issuer) < amt) throw new Error("OKRW_INSUFFICIENT_BALANCE: issuer");
    this.add(issuer, -amt); this.pool += amt; return this.pool;
  }
  async getConversionPoolBalance(): Promise<bigint> { return this.pool; }
  async settleFromConversionPool(i: ConversionSettleInput): Promise<ConversionSettleResult> {
    const prev = this.poolSettlements.get(i.idempotencyKey);
    if (prev) {
      if (prev.input.recipient !== i.recipient || prev.input.amountOkrwMinor !== i.amountOkrwMinor || prev.input.quoteId !== i.quoteId)
        throw new Error("IDEMPOTENCY_KEY_CONFLICT");
      return prev.result;
    }
    if (i.amountOkrwMinor <= 0n) throw new Error("amount must be positive");
    if (this.pool < i.amountOkrwMinor) throw new Error(`POOL_INSUFFICIENT_LIQUIDITY: ${this.pool} < ${i.amountOkrwMinor}`);
    const commits = [this.checkPcl(`app:${i.appId}`, i.recipient, i.amountOkrwMinor)];
    if (i.agentAddress) commits.push(this.checkPcl(lc(i.agentAddress), i.recipient, i.amountOkrwMinor));
    // reserve
    this.pool -= i.amountOkrwMinor;
    if (this.nextFailure) {
      const r = this.nextFailure; this.nextFailure = null;
      this.pool += i.amountOkrwMinor; // compensation rollback
      throw new Error(`SIMULATED_SETTLEMENT_FAILURE: ${r}`);
    }
    this.add(i.recipient, i.amountOkrwMinor);
    commits.forEach((c) => c());
    const result: ConversionSettleResult = { txHash: txh(i), mode: "maroo-local-simulation" };
    this.poolSettlements.set(i.idempotencyKey, { input: { ...i }, result });
    return result;
  }

  async getOutboundSettlementStatus(idempotencyKey: string): Promise<{ isSettled: boolean; recipient: Addr; amount: bigint }> {
    const p = this.poolSettlements.get(idempotencyKey) ?? this.poolSettlements.get(normalizeConversionKey(idempotencyKey));
    return p ? { isSettled: true, recipient: p.input.recipient, amount: p.input.amountOkrwMinor } : { isSettled: false, recipient: ("0x" + "0".repeat(40)) as Addr, amount: 0n };
  }

  // ---- Inbound escrow (mirrors OkrwConversionPool.depositInbound/releaseInbound/refundInbound) ----
  async getAvailablePoolBalance(): Promise<bigint> { return this.pool; }
  async getTotalEscrowed(): Promise<bigint> { return this.totalEscrowed; }
  async depositInbound(i: { idempotencyKey: string; payer: Addr; amountWei: bigint }): Promise<{ txHash: Addr }> {
    const k = inboundEscrowKey(i.payer, conversionIdFromKey(i.idempotencyKey));
    if (i.amountWei <= 0n) throw new Error("amount must be positive");
    if (this.inbound.has(k)) throw new Error(`DUPLICATE_CONVERSION: ${k}`);
    if (this.bal(i.payer) < i.amountWei) throw new Error("OKRW_INSUFFICIENT_BALANCE");
    this.add(i.payer, -i.amountWei); this.totalEscrowed += i.amountWei;
    this.inbound.set(k, { state: "escrowed", payer: i.payer, amount: i.amountWei });
    return { txHash: txh(i) };
  }
  async releaseInbound(i: { idempotencyKey: string; payer: Addr }): Promise<{ txHash: Addr; mode: "maroo-local-simulation" }> {
    const e = this.inbound.get(inboundEscrowKey(i.payer, conversionIdFromKey(i.idempotencyKey)));
    if (!e || e.state !== "escrowed") throw new Error(`ESCROW_BAD_STATE: ${e?.state ?? "none"}`);
    e.state = "released"; this.totalEscrowed -= e.amount; this.pool += e.amount;
    return { txHash: txh(i), mode: this.mode };
  }
  async refundInbound(i: { idempotencyKey: string; payer: Addr }): Promise<{ txHash: Addr; mode: "maroo-local-simulation" }> {
    const e = this.inbound.get(inboundEscrowKey(i.payer, conversionIdFromKey(i.idempotencyKey)));
    if (!e || e.state !== "escrowed") throw new Error(`ESCROW_BAD_STATE: ${e?.state ?? "none"}`);
    e.state = "refunded"; this.totalEscrowed -= e.amount; this.add(e.payer, e.amount);
    return { txHash: txh(i), mode: this.mode };
  }
  async getInboundEscrowStatus(idempotencyKey: string, payer: Addr): Promise<{ state: InboundEscrowState; payer: Addr; amount: bigint }> {
    const e = this.inbound.get(inboundEscrowKey(payer, conversionIdFromKey(idempotencyKey)));
    return e ? { ...e } : { state: "none", payer: ("0x" + "0".repeat(40)) as Addr, amount: 0n };
  }

  // ---- ERC-8004 ----
  async registerAgent(i: { ownerAddress: Addr; agentUri: string; metadata?: Record<string, string> }): Promise<AgentIdentityRecord> {
    const rec: AgentIdentityRecord = { agentId: String(++this.seq), ownerAddress: i.ownerAddress, agentUri: i.agentUri, metadata: i.metadata, registeredAt: this.now() };
    this.agents.set(rec.agentId, rec);
    this.rep.set(rec.agentId, { agentId: rec.agentId, feedbackCount: 0, averageScore: 0, scores: [] });
    return rec;
  }
  async getAgent(id: string) { return this.agents.get(id) ?? null; }
  async submitReputationFeedback(i: { agentId: string; from: Addr; score: number; tag?: string; comment?: string }): Promise<ReputationSummary> {
    const a = this.agents.get(i.agentId);
    if (!a) throw new Error("AGENT_NOT_FOUND");
    if (lc(a.ownerAddress) === lc(i.from)) throw new Error("SELF_FEEDBACK_NOT_ALLOWED");
    if (!Number.isFinite(i.score) || i.score < 0 || i.score > 100) throw new Error("SCORE_OUT_OF_RANGE");
    const s = this.rep.get(i.agentId)!;
    s.scores.push({ from: i.from, score: i.score, tag: i.tag, comment: i.comment, timestamp: this.now() });
    s.feedbackCount = s.scores.length;
    s.averageScore = s.scores.reduce((x, y) => x + y.score, 0) / s.feedbackCount;
    return { ...s, scores: [...s.scores] };
  }
  async getReputationSummary(id: string): Promise<ReputationSummary> {
    const s = this.rep.get(id);
    if (!s) throw new Error("AGENT_NOT_FOUND");
    return { ...s, scores: [...s.scores] };
  }

  // ---- x402 ----
  async createPaymentChallenge(i: { payTo: Addr; amountMinor: bigint; resource: string; ttlSeconds?: number }): Promise<X402Challenge> {
    const ch: X402Challenge = {
      version: "x402-maroo-1", challengeId: randomBytes(16).toString("hex"), network: this.config.networkName, chainId: this.config.chainId,
      asset: "OKRW", tokenAddress: ERC7528_NATIVE_ASSET, payTo: i.payTo, amountMinor: i.amountMinor.toString(), resource: i.resource,
      expiresAt: this.now() + (i.ttlSeconds ?? 300) * 1000, nonce: randomBytes(16).toString("hex"),
    };
    this.challenges.set(ch.challengeId, ch); return ch;
  }
  async fulfillPaymentChallenge(i: { challenge: X402Challenge; payer: Addr }): Promise<X402PaymentProof> {
    const ch = this.challenges.get(i.challenge.challengeId);
    if (!ch) throw new Error("CHALLENGE_UNKNOWN");
    if (this.now() > ch.expiresAt) throw new Error("CHALLENGE_EXPIRED");
    if (this.paid.has(ch.challengeId)) throw new Error("CHALLENGE_ALREADY_PAID");
    const { txHash } = await this.transferOkrw({ from: i.payer, to: ch.payTo, amountMinor: BigInt(ch.amountMinor), memo: ch.challengeId });
    const proof: X402PaymentProof = { challengeId: ch.challengeId, payer: i.payer, txHash, amountMinor: ch.amountMinor, timestamp: this.now(), mode: this.mode };
    this.paid.set(ch.challengeId, proof); return proof;
  }
  async verifyPaymentProof(ch: X402Challenge, p: X402PaymentProof): Promise<{ valid: boolean; reason?: string }> {
    const rec = this.paid.get(ch.challengeId);
    if (!rec) return { valid: false, reason: "NO_PAYMENT_RECORDED" };
    if (p.challengeId !== ch.challengeId) return { valid: false, reason: "CHALLENGE_MISMATCH" };
    if (p.txHash !== rec.txHash || lc(p.payer) !== lc(rec.payer)) return { valid: false, reason: "PROOF_MISMATCH" };
    if (p.amountMinor !== ch.amountMinor) return { valid: false, reason: "AMOUNT_MISMATCH" };
    return { valid: true };
  }

  // ---- Escrow (evaluator-separated) ----
  async createEscrow(i: { payer: Addr; worker: Addr; evaluator: Addr; amountOkrwMinor: bigint; taskDescription: string }): Promise<EscrowRecord> {
    const parties = [i.payer, i.worker, i.evaluator].map(lc);
    if (new Set(parties).size !== 3) throw new Error("ESCROW_ROLES_MUST_BE_DISTINCT");
    if (i.amountOkrwMinor <= 0n) throw new Error("amount must be positive");
    if (this.bal(i.payer) < i.amountOkrwMinor) throw new Error("OKRW_INSUFFICIENT_BALANCE");
    this.add(i.payer, -i.amountOkrwMinor); this.add(this.escrowVault(), i.amountOkrwMinor);
    const e: EscrowRecord = { escrowId: `esc-${++this.seq}`, ...i, state: "funded", createdAt: this.now() };
    this.escrows.set(e.escrowId, e); return { ...e };
  }
  async submitWork(i: { escrowId: string; worker: Addr; deliverableHash: string }): Promise<EscrowRecord> {
    const e = this.escrows.get(i.escrowId);
    if (!e) throw new Error("ESCROW_NOT_FOUND");
    if (lc(e.worker) !== lc(i.worker)) throw new Error("ONLY_WORKER");
    if (e.state !== "funded") throw new Error("ESCROW_BAD_STATE");
    e.deliverableHash = i.deliverableHash; e.state = "submitted"; return { ...e };
  }
  async evaluateEscrow(i: { escrowId: string; evaluator: Addr; approve: boolean; note?: string }): Promise<EscrowRecord> {
    const e = this.escrows.get(i.escrowId);
    if (!e) throw new Error("ESCROW_NOT_FOUND");
    if (lc(e.evaluator) !== lc(i.evaluator)) throw new Error("ONLY_EVALUATOR");
    if (e.state !== "submitted" && !(e.state === "funded" && !i.approve)) throw new Error("ESCROW_BAD_STATE");
    this.add(this.escrowVault(), -e.amountOkrwMinor);
    if (i.approve) { this.add(e.worker, e.amountOkrwMinor); e.state = "released"; }
    else { this.add(e.payer, e.amountOkrwMinor); e.state = "refunded"; }
    e.settledAt = this.now(); return { ...e };
  }
  async getEscrow(id: string) { const e = this.escrows.get(id); return e ? { ...e } : null; }
}
