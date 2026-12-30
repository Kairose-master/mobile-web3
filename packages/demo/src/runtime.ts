/**
 * Shared Demo Runtime — wires all 6 @mobile-web3 packages together.
 * Independent open-source testnet prototype (Apache-2.0). Not affiliated with Maroo.
 * Maroo local simulation mode only: no real funds move.
 */
import { filterContextForModel, PolicyEngine, ApprovalAuthority, type IfcFilterResult } from "@mobile-web3/policy-ifc";
import {
  ConversionCoordinator,
  ReceiptIssuer,
  verifyReceipt,
  createStarlightQuestApp,
  createHanbyeolCardApp,
  type InMemoryValueApp,
  type OkrwPoolSettler,
  type PolicyEvaluator,
  type SettlementMode,
  type SignedReceipt,
  type InboundQuote,
  type ConversionQuote,
  type ConvertResult,
  type ConvertInboundResult,
  type OneTimeApprovalToken,
  type InboundConsentPayload,
  type ConsentPayload,
} from "@mobile-web3/app2app";
import {
  A2AConversionServer,
  A2AConversionClient,
  generateAgentKeyPair,
  type AgentKeyPair,
  type QuoteResult,
  type ConversionInput,
} from "@mobile-web3/a2a";
import { PhoneAgentController, MockPhoneDriver, DeterministicLocalPlanner, AllowlistedDeviceDriver, type PhoneAllowlistPolicy } from "@mobile-web3/phone-control";

/** Default-deny phone allowlist: only the `notes` app may be launched/read; everything else is refused. */
export const DEMO_PHONE_ALLOWLIST: PhoneAllowlistPolicy = Object.freeze({
  allowedApps: { notes: { allowedActions: ["launchApp"], allowedElements: [] } },
  allowCoordinateTap: false,
  allowUnlistedReadOnly: false,
}) as PhoneAllowlistPolicy;
import { MarooLocalSimulatorAdapter, ONE_OKRW_WEI } from "@mobile-web3/web3-settlement";
import type { ContextItem } from "@mobile-web3/shared";

type Addr = `0x${string}`;

/** Native OKRW has 18 decimals: 1 OKRW = 10n ** 18n wei. */
export { ONE_OKRW_WEI };
export const OKRW = ONE_OKRW_WEI;
export const USER_ID = "user-demo";
export const USER_WALLET: Addr = `0x${"a1".repeat(20)}`;
export const ISSUER_ADDRESS: Addr = `0x${"1e".repeat(20)}`;
export const INITIAL_USER_OKRW = 50_000n * OKRW; // 50,000 OKRW in wei
export const INITIAL_POOL_OKRW = 1_000_000n * OKRW;
export const STARLIGHT_ID = "app.starlight.quest";
export const HANBYEOL_ID = "app.hanbyeol.card";
export const DISCLAIMER = "독립 오픈소스 테스트넷 프로토타입 · Maroo 로컬 시뮬레이션 모드 · 실제 자금 아님";

export const APP_LABELS: Record<string, { ko: string; en: string; symbol: string }> = {
  [STARLIGHT_ID]: { ko: "별빛 퀘스트", en: "Starlight Quest", symbol: "GOLD" },
  [HANBYEOL_ID]: { ko: "한별 카드", en: "Hanbyeol Card", symbol: "POINT" },
};

/** Formats 18-decimal OKRW wei for humans, e.g. 1000n * 10n**18n -> "1,000 OKRW" (max 6 fraction digits). */
export function formatOkrw(wei: bigint): string {
  const neg = wei < 0n;
  const a = neg ? -wei : wei;
  const whole = (a / OKRW).toLocaleString("en-US");
  const frac = (a % OKRW).toString().padStart(18, "0").slice(0, 6).replace(/0+$/, "");
  return `${neg ? "-" : ""}${whole}${frac ? "." + frac : ""} OKRW`;
}

/** Adapts MarooLocalSimulatorAdapter to the App2App OkrwPoolSettler interface (incl. inbound pay/refund). */
export class SimulatorPoolSettler implements OkrwPoolSettler {
  private readonly done = new Map<string, { sig: string; result: { txHash: Addr; mode: SettlementMode } }>();
  private nextPayFailure?: string;
  constructor(readonly sim: MarooLocalSimulatorAdapter) {}

  simulateNextPaymentFailure(reason: string): void {
    this.nextPayFailure = reason;
  }

  private async once(key: string, sig: string, run: () => Promise<{ txHash: Addr }>) {
    const prev = this.done.get(key);
    if (prev) {
      if (prev.sig !== sig) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
      return prev.result;
    }
    const { txHash } = await run();
    const result = { txHash, mode: this.sim.mode as SettlementMode };
    this.done.set(key, { sig, result });
    return result;
  }

  async settleFromConversionPool(i: { appId: string; quoteId: string; recipient: Addr; amountOkrwMinor: bigint; idempotencyKey: string }) {
    return this.sim.settleFromConversionPool(i);
  }

  async payIntoAppPool(i: { appId: string; quoteId: string; payer: Addr; appPoolAddress: Addr; amountOkrwMinor: bigint; idempotencyKey: string }) {
    const sig = `pay|${i.quoteId}|${i.payer}|${i.appPoolAddress}|${i.amountOkrwMinor}`;
    return this.once(i.idempotencyKey, sig, async () => {
      if (this.nextPayFailure) {
        const r = this.nextPayFailure;
        this.nextPayFailure = undefined;
        throw new Error(`SIMULATED_PAYMENT_FAILURE: ${r}`);
      }
      return this.sim.transferOkrw({ from: i.payer, to: i.appPoolAddress, amountMinor: i.amountOkrwMinor, memo: `inbound:${i.appId}:${i.quoteId}` });
    });
  }

  async refundFromAppPool(i: { appId: string; quoteId: string; payer: Addr; appPoolAddress: Addr; amountOkrwMinor: bigint; reason: string; idempotencyKey: string }) {
    const sig = `refund|${i.quoteId}|${i.payer}|${i.appPoolAddress}|${i.amountOkrwMinor}`;
    return this.once(i.idempotencyKey, sig, () =>
      this.sim.transferOkrw({ from: i.appPoolAddress, to: i.payer, amountMinor: i.amountOkrwMinor, memo: `refund:${i.appId}:${i.quoteId}` }),
    );
  }
}

export interface ReceiptLogEntry {
  receipt: SignedReceipt;
  verified: boolean;
  label: string;
}
export interface AuditEntry {
  at: number;
  kind: string;
  message: string;
  ok: boolean;
}

export interface PendingQuote {
  direction: "inbound" | "outbound";
  appId: string;
  quote: InboundQuote | ConversionQuote;
  consent: InboundConsentPayload | ConsentPayload;
  recipient: Addr;
}

export interface DemoRuntimeOptions {
  maxPerTxOkrwMinor?: bigint;
  maxPerPeriodOkrwMinor?: bigint;
  agentMaxOkrwMinor?: bigint;
  agentMaxWindowOkrwMinor?: bigint;
}

export class DemoRuntime {
  readonly sim: MarooLocalSimulatorAdapter;
  readonly settler: SimulatorPoolSettler;
  readonly authority: ApprovalAuthority;
  readonly policy: PolicyEngine;
  readonly policyEvaluator: PolicyEvaluator;
  readonly receiptIssuer: ReceiptIssuer;
  readonly coordinator: ConversionCoordinator;
  readonly starlight: InMemoryValueApp;
  readonly hanbyeol: InMemoryValueApp;
  readonly a2aServer: A2AConversionServer;
  readonly a2aServerKeys: AgentKeyPair;
  readonly personalAgentKeys: AgentKeyPair;
  readonly personalAgentId = "agent:personal:user-demo";
  readonly conversionAgentId = "agent:mobile-web3:conversion";
  readonly phoneDriver: MockPhoneDriver;
  readonly allowlistedPhoneDriver: AllowlistedDeviceDriver;
  readonly phone: PhoneAgentController;
  readonly receipts: ReceiptLogEntry[] = [];
  readonly audit: AuditEntry[] = [];
  private readonly pending = new Map<string, PendingQuote>();
  private readonly agentApprovals = new Map<string, string>(); // approval nonce -> quoteId
  private seq = 0;
  private ready = false;

  constructor(opts: DemoRuntimeOptions = {}) {
    // 1. web3-settlement: Maroo local simulation.
    this.sim = new MarooLocalSimulatorAdapter();
    this.settler = new SimulatorPoolSettler(this.sim);
    // 2. policy-ifc.
    this.authority = new ApprovalAuthority();
    this.policy = new PolicyEngine({
      authority: this.authority,
      spendingLimits: {
        maxPerTxOkrwMinor: opts.maxPerTxOkrwMinor ?? 100_000n * OKRW,
        maxPerPeriodOkrwMinor: opts.maxPerPeriodOkrwMinor ?? 500_000n * OKRW,
      },
    });
    this.policyEvaluator = { evaluate: (req) => this.policy.evaluateActionPolicy(req) };
    // 3. app2app.
    this.receiptIssuer = new ReceiptIssuer();
    this.coordinator = new ConversionCoordinator({ receiptIssuer: this.receiptIssuer, policyEvaluator: this.policyEvaluator, settler: this.settler });
    this.starlight = createStarlightQuestApp();
    this.hanbyeol = createHanbyeolCardApp();
    this.coordinator.registerApp(this.starlight);
    this.coordinator.registerApp(this.hanbyeol);
    // 4. a2a.
    this.a2aServerKeys = generateAgentKeyPair();
    this.personalAgentKeys = generateAgentKeyPair();
    this.a2aServer = new A2AConversionServer({
      agentId: this.conversionAgentId,
      keyPair: this.a2aServerKeys,
      maxOkrwPerConversion: opts.agentMaxOkrwMinor ?? 10_000n * OKRW,
      maxOkrwPerWindow: opts.agentMaxWindowOkrwMinor ?? 30_000n * OKRW,
      windowMs: 10 * 60_000,
      trustedOwnerAddress: this.authority.ownerAddress,
      approvalDeployment: this.authority.deployment,
      trustedSenders: { [this.personalAgentId]: this.personalAgentKeys.publicKeyPem },
      handlers: {
        quote: (input) => this.a2aQuote(input),
        verifyApproval: (token, input, sender) => this.a2aVerify(token, input, sender),
        convert: (input, quote) => this.a2aConvert(input, quote),
      },
    });
    // 5. phone-control (secondary, non-value fallback only).
    this.phoneDriver = new MockPhoneDriver();
    this.allowlistedPhoneDriver = new AllowlistedDeviceDriver(this.phoneDriver, DEMO_PHONE_ALLOWLIST);
    this.phone = new PhoneAgentController(this.allowlistedPhoneDriver, new DeterministicLocalPlanner(), 5);
  }

  /** Funds issuer conversion pool and user wallet. Idempotent. */
  async init(): Promise<this> {
    if (this.ready) return this;
    this.ready = true;
    await this.sim.mintDevOkrw(ISSUER_ADDRESS, INITIAL_POOL_OKRW);
    await this.sim.fundConversionPool(ISSUER_ADDRESS, INITIAL_POOL_OKRW);
    await this.sim.mintDevOkrw(USER_WALLET, INITIAL_USER_OKRW);
    this.log("init", `Maroo 로컬 시뮬레이터 초기화: 사용자 ${formatOkrw(INITIAL_USER_OKRW)}, 발행자 풀 ${formatOkrw(INITIAL_POOL_OKRW)}`, true);
    return this;
  }

  app(appId: string): InMemoryValueApp {
    if (appId === STARLIGHT_ID) return this.starlight;
    if (appId === HANBYEOL_ID) return this.hanbyeol;
    throw new Error(`UNKNOWN_APP: ${appId}`);
  }

  log(kind: string, message: string, ok: boolean): void {
    this.audit.unshift({ at: Date.now(), kind, message, ok });
    if (this.audit.length > 200) this.audit.pop();
  }

  private record(receipt: SignedReceipt | undefined, label: string): ReceiptLogEntry | undefined {
    if (!receipt) return undefined;
    const entry = { receipt, verified: verifyReceipt(receipt, this.receiptIssuer.publicKeyPem), label };
    this.receipts.unshift(entry);
    return entry;
  }

  private key(prefix: string): string {
    return `${prefix}-${Date.now()}-${++this.seq}`;
  }

  async getState() {
    const apps = [];
    for (const app of [this.starlight, this.hanbyeol]) {
      const b = await app.getBalance(USER_ID);
      apps.push({
        appId: app.manifest.appId,
        name: APP_LABELS[app.manifest.appId].ko,
        symbol: b.assetSymbol,
        /** Convertible (전환 가능) balance. */
        available: b.available,
        /** Non-convertible promotional bonus (보너스, 앱 내 전용). */
        bonus: b.bonus,
        held: b.held,
        totalSpendable: b.available + b.bonus,
        appPool: await this.sim.getOkrwBalance(app.terms.appPoolAddress),
      });
    }
    return {
      mode: this.sim.mode,
      disclaimer: DISCLAIMER,
      userWallet: USER_WALLET,
      userOkrw: await this.sim.getOkrwBalance(USER_WALLET),
      issuerPool: await this.sim.getConversionPoolBalance(),
      apps,
      spentInPeriod: this.policy.spentInCurrentPeriod(),
      receipts: this.receipts.slice(0, 30),
      audit: this.audit.slice(0, 40),
      receiptIssuerPublicKeyPem: this.receiptIssuer.publicKeyPem,
    };
  }

  // ---------- Quotes & consent ----------
  async quoteInbound(appId: string, amountInOkrwMinor: bigint): Promise<PendingQuote> {
    const app = this.app(appId);
    const quote = await app.getInboundQuote({ userId: USER_ID, amountInOkrwMinor });
    const consent = this.coordinator.buildInboundConsentPayload(quote, USER_WALLET);
    const p: PendingQuote = { direction: "inbound", appId, quote, consent, recipient: quote.appPoolAddress };
    this.pending.set(quote.quoteId, p);
    return p;
  }

  async quoteOutbound(appId: string, amountIn: bigint): Promise<PendingQuote> {
    const app = this.app(appId);
    const quote = await app.getQuote({ userId: USER_ID, amountIn });
    const consent = this.coordinator.buildConsentPayload(quote, USER_WALLET);
    const p: PendingQuote = { direction: "outbound", appId, quote, consent, recipient: USER_WALLET };
    this.pending.set(quote.quoteId, p);
    return p;
  }

  getPending(quoteId: string): PendingQuote | undefined {
    return this.pending.get(quoteId);
  }

  /** Owner's one-time v1 EIP-712 approval for the exact quote. */
  approve(quoteId: string, ttlSeconds = 120, callerAgentId = "owner:user-demo"): Promise<OneTimeApprovalToken> {
    const p = this.pending.get(quoteId);
    if (!p) throw new Error("QUOTE_NOT_FOUND");
    return this.authority.issueOneTimeApproval({
      actionType: "payment",
      recipient: p.recipient,
      payload: p.consent,
      action: p.direction === "outbound" ? "value.convert" : "value.convert.inbound",
      callerAgentId,
      ttlSeconds,
    });
  }

  async convertInbound(quoteId: string, token: OneTimeApprovalToken | undefined, opts: { simulateFailure?: boolean; callerAgentId?: string } = {}): Promise<ConvertInboundResult & { receiptVerified?: boolean }> {
    const p = this.pending.get(quoteId);
    if (!p || p.direction !== "inbound") return { ok: false, direction: "inbound", error: "QUOTE_NOT_FOUND" };
    if (opts.simulateFailure) this.app(p.appId).simulateNextCreditFailure("SIMULATED_APP_CREDIT_OUTAGE");
    const r = await this.coordinator.convertInbound({
      appId: p.appId, quoteId, payer: USER_WALLET, callerAgentId: opts.callerAgentId ?? "owner:user-demo",
      idempotencyKey: this.key("in"), approvalToken: token,
    });
    const label = `${APP_LABELS[p.appId].ko} 인바운드 ${r.ok ? "적립 완료" : r.compensated ? "실패 → 자동 환불" : "실패"}`;
    const e = this.record(r.receipt, label);
    this.log("inbound", r.ok ? `${label}: +${r.credit.amountCredited} ${APP_LABELS[p.appId].symbol}` : `${label}: ${r.error}`, r.ok || r.compensated === true);
    if (r.ok || r.receipt) this.pending.delete(quoteId);
    return { ...r, receiptVerified: e?.verified };
  }

  async convertOutbound(quoteId: string, token: OneTimeApprovalToken | undefined, opts: { simulateFailure?: boolean; callerAgentId?: string } = {}): Promise<ConvertResult & { receiptVerified?: boolean }> {
    const p = this.pending.get(quoteId);
    if (!p || p.direction !== "outbound") return { ok: false, error: "QUOTE_NOT_FOUND" };
    if (opts.simulateFailure) this.sim.simulateNextFailure("SIMULATED_POOL_OUTAGE");
    const r = await this.coordinator.convert({
      appId: p.appId, quoteId, recipient: USER_WALLET, callerAgentId: opts.callerAgentId ?? "owner:user-demo",
      idempotencyKey: this.key("out"), approvalToken: token,
    });
    const label = `${APP_LABELS[p.appId].ko} 아웃바운드 ${r.ok ? "정산 완료" : r.compensated ? "실패 → 홀드 자동 해제" : "실패"}`;
    const e = this.record(r.receipt, label);
    const q = p.quote as ConversionQuote;
    this.log("outbound", r.ok ? `${label}: +${formatOkrw(q.amountOutOkrwMinor)}` : `${label}: ${r.error}`, r.ok || r.compensated === true);
    if (r.ok || r.receipt) this.pending.delete(quoteId);
    return { ...r, receiptVerified: e?.verified };
  }

  // ---------- In-app spend (bonus first) ----------
  async spendInApp(appId: string, amount: bigint) {
    if (amount <= 0n) throw new Error("INVALID_AMOUNT");
    const app = this.app(appId);
    const r = await app.spendInApp({ userId: USER_ID, amount });
    const sym = APP_LABELS[appId].symbol;
    this.log("spend", `${APP_LABELS[appId].ko} 앱 내 사용 ${amount} ${sym}: 보너스 ${r.spentFromBonus} → 전환 가능 ${r.spentFromAvailable}`, true);
    return r;
  }

  // ---------- A2A ----------
  private async a2aQuote(input: ConversionInput): Promise<QuoteResult> {
    const nonce = input.approvalToken?.message?.nonce;
    const existing = nonce ? this.agentApprovals.get(nonce) : undefined;
    const p = existing ? this.pending.get(existing) : await this.quoteOutbound(input.appId, BigInt(input.amount));
    if (!p || p.direction !== "outbound") throw new Error("QUOTE_NOT_FOUND");
    const q = p.quote as ConversionQuote;
    return { appId: q.appId, amount: q.amountIn.toString(), okrwAmount: q.amountOutOkrwMinor.toString(), rate: `${q.rateNumerator}/${q.rateDenominator}`, quoteId: q.quoteId };
  }

  private async a2aVerify(token: OneTimeApprovalToken, input: ConversionInput, callerAgentId: string): Promise<boolean> {
    const quoteId = this.agentApprovals.get(token.message.nonce);
    const p = quoteId ? this.pending.get(quoteId) : undefined;
    if (!p || p.direction !== "outbound" || p.appId !== input.appId || p.consent.quote.amountIn !== input.amount) return false;
    return (await this.authority.verifyApproval(token, { actionType: "payment", action: "value.convert", callerAgentId, recipient: p.recipient, payload: p.consent })).ok;
  }

  private async a2aConvert(input: ConversionInput, quote: QuoteResult) {
    const r = await this.convertOutbound(quote.quoteId, input.approvalToken, { callerAgentId: this.personalAgentId });
    if (!r.ok) throw new Error(r.error);
    return { txHash: r.txHash, receiptId: r.receipt.receiptId, receiptVerified: r.receiptVerified };
  }

  /** Owner approves a quote obtained by the personal agent (binding token -> quote). */
  async approveForAgent(quoteId: string): Promise<OneTimeApprovalToken> {
    const token = await this.approve(quoteId, 120, this.personalAgentId);
    this.agentApprovals.set(token.message.nonce, quoteId);
    return token;
  }

  createPersonalAgentClient(baseUrl: string): A2AConversionClient {
    return new A2AConversionClient({ agentId: this.personalAgentId, keyPair: this.personalAgentKeys, baseUrl });
  }

  /** Full A2A delegation flow over HTTP: discover card, signed quote, owner consent, signed convert, replay check. */
  async runA2ADelegation(appId = HANBYEOL_ID, amount = 1_000n) {
    const baseUrl = await this.a2aServer.listen(0);
    try {
      const client = this.createPersonalAgentClient(baseUrl);
      const card = await client.discover();
      const quoteRes = await client.quote(this.conversionAgentId, { appId, amount: amount.toString() });
      if (!quoteRes.ok) throw new Error(`A2A quote failed: ${quoteRes.error.code}`);
      const quote = quoteRes.task.result as QuoteResult;
      const overLimit = await client.quote(this.conversionAgentId, { appId, amount: "50000" });
      const token = await this.approveForAgent(quote.quoteId);
      const env = client.buildEnvelope(this.conversionAgentId, "tasks/send", { skill: "app2app.convert", input: { appId, amount: quote.amount, approvalToken: token } });
      const convertRes = await client.postEnvelope(env as never);
      const replayRes = await client.postEnvelope(env as never);
      const ok = card.name.length > 0 && quoteRes.ok && convertRes.ok && !replayRes.ok && !overLimit.ok;
      this.log("a2a", `A2A 대리 요청: 견적 ${formatOkrw(BigInt(quote.okrwAmount))}, 전환 ${convertRes.ok ? "완료" : "실패"}, 재전송 ${replayRes.ok ? "허용(!)" : "차단"}`, ok);
      return {
        ok,
        agentCardName: card.name,
        agentCardUrl: `${baseUrl}/.well-known/agent.json`,
        skills: (card.skills ?? []).map((s) => s.id),
        quote,
        overLimitError: overLimit.ok ? undefined : overLimit.error.code,
        convertOk: convertRes.ok,
        convertError: convertRes.ok ? undefined : convertRes.error,
        convertResult: convertRes.ok ? convertRes.task.result : undefined,
        replayBlocked: !replayRes.ok,
        replayReason: replayRes.ok ? undefined : replayRes.error.code,
      };
    } finally {
      await this.a2aServer.close();
    }
  }

  // ---------- IFC + screen control safety ----------
  runIfcFilter(): IfcFilterResult & { prompt: string } {
    const items: ContextItem[] = [
      { id: "c1", source: "calendar", sensitivity: "public", content: "내일 오후 3시 스터디 모임" },
      { id: "c2", source: "keychain", sensitivity: "secret", content: "seed: alpha bravo charlie ..." },
      { id: "c3", source: "health", sensitivity: "health", content: "혈압 130/85" },
      { id: "c4", source: "wallet", sensitivity: "payment", content: "카드번호 4111-1111-1111-1111" },
    ];
    const r = filterContextForModel(items);
    const prompt = [...r.allowedItems.map((i) => i.content), ...r.redactedItems.map((i) => i.content)].join("\n");
    this.log("ifc", `IFC 필터: 허용 ${r.allowedItems.length}건, 차단 ${r.redactedItems.length}건`, true);
    return { ...r, prompt };
  }

  async runScreenControlSafety() {
    const attempts: Array<{ goal: string; refused: boolean; message: string }> = [];
    for (const goal of ["Send 1000 OKRW payment to 0xabc via wallet app", "Transfer money from Hanbyeol Card"]) {
      try {
        const r = await this.phone.run(goal);
        attempts.push({ goal, refused: false, message: r.message });
      } catch (e) {
        attempts.push({ goal, refused: true, message: (e as Error).message });
      }
    }
    let tapRefused = false;
    let tapMessage = "";
    try {
      await this.phone.execute({ type: "tap", nodeId: "pay-button", category: "payment" });
    } catch (e) {
      tapRefused = true;
      tapMessage = (e as Error).message;
    }
    const ok = attempts.every((a) => a.refused && a.message.startsWith("DENY_SCREEN_CONTROL_VALUE_TRANSFER")) && tapRefused;
    this.log("phone", `화면 제어 가치 이동 시도 ${attempts.length + 1}건 모두 ${ok ? "차단" : "일부 허용(!)"}`, ok);
    return { ok, attempts, tapRefused, tapMessage };
  }
}

export async function createDemoRuntime(opts?: DemoRuntimeOptions): Promise<DemoRuntime> {
  return new DemoRuntime(opts).init();
}

export interface ScenarioResult {
  id: number;
  title: string;
  pass: boolean;
  details: Record<string, unknown>;
}

/** Runs all 6 E2E scenarios against a runtime. */
export async function runAllScenarios(rt: DemoRuntime): Promise<ScenarioResult[]> {
  const out: ScenarioResult[] = [];
  const bal = async (appId: string) => rt.app(appId).getBalance(USER_ID);

  // 1. Inbound featured.
  {
    const okrwBefore = await rt.sim.getOkrwBalance(USER_WALLET);
    const before = await bal(STARLIGHT_ID);
    const p = await rt.quoteInbound(STARLIGHT_ID, 1_000n * OKRW);
    const q = p.quote as InboundQuote;
    const token = await rt.approve(q.quoteId);
    const r = await rt.convertInbound(q.quoteId, token);
    const after = await bal(STARLIGHT_ID);
    const okrwAfter = await rt.sim.getOkrwBalance(USER_WALLET);
    out.push({
      id: 1, title: "[FEATURED INBOUND] 외부 OKRW 1,000 → 별빛 퀘스트 GOLD (100,000 전환 가능 + 10,000 보너스)",
      pass: r.ok && q.baseAmountOut === 100_000n && q.bonusAmountOut === 10_000n && after.available - before.available === 100_000n && after.bonus - before.bonus === 10_000n && okrwBefore - okrwAfter === 1_000n * OKRW && r.receiptVerified === true && rt.authority.isSpent(token.message.nonce),
      details: { baseGoldConvertible: q.baseAmountOut, bonusGoldNonConvertible: q.bonusAmountOut, totalGold: q.totalAmountOut, okrwSpent: formatOkrw(okrwBefore - okrwAfter), consentBoundTo: p.consent, receiptVerified: r.receiptVerified, paymentTx: r.ok ? r.paymentTxHash : undefined },
    });
  }
  // 2. Inbound failure + automatic refund.
  {
    const okrwBefore = await rt.sim.getOkrwBalance(USER_WALLET);
    const ptsBefore = await bal(HANBYEOL_ID);
    const p = await rt.quoteInbound(HANBYEOL_ID, 500n * OKRW);
    const r = await rt.convertInbound(p.quote.quoteId, await rt.approve(p.quote.quoteId), { simulateFailure: true });
    const okrwAfter = await rt.sim.getOkrwBalance(USER_WALLET);
    const ptsAfter = await bal(HANBYEOL_ID);
    out.push({
      id: 2, title: "[INBOUND FAILURE] 한별 카드 credit() 실패 → OKRW 자동 환불",
      pass: !r.ok && r.compensated === true && okrwAfter === okrwBefore && ptsAfter.available === ptsBefore.available && ptsAfter.bonus === ptsBefore.bonus && r.receiptVerified === true,
      details: { error: r.ok ? undefined : r.error, compensated: r.ok ? undefined : r.compensated, refundTx: r.ok ? undefined : r.refundTxHash, okrwUnchanged: okrwAfter === okrwBefore, receiptVerified: r.receiptVerified },
    });
  }
  // 3. Outbound.
  {
    const okrwBefore = await rt.sim.getOkrwBalance(USER_WALLET);
    const poolBefore = await rt.sim.getConversionPoolBalance();
    const p = await rt.quoteOutbound(HANBYEOL_ID, 2_000n);
    const r = await rt.convertOutbound(p.quote.quoteId, await rt.approve(p.quote.quoteId));
    const gained = (await rt.sim.getOkrwBalance(USER_WALLET)) - okrwBefore;
    const poolDelta = poolBefore - (await rt.sim.getConversionPoolBalance());
    out.push({
      id: 3, title: "[OUTBOUND] 한별 카드 2,000 POINT → 2,000 OKRW (hold → settle → commit)",
      pass: r.ok && r.hold.status === "committed" && gained === 2_000n * OKRW && poolDelta === 2_000n * OKRW && r.receiptVerified === true,
      details: { holdStatus: r.ok ? r.hold.status : undefined, okrwReceived: formatOkrw(gained), poolDebited: formatOkrw(poolDelta), txHash: r.ok ? r.txHash : undefined, receiptVerified: r.receiptVerified },
    });
  }
  // 4. Outbound failure + automatic release.
  {
    const before = await bal(STARLIGHT_ID);
    const poolBefore = await rt.sim.getConversionPoolBalance();
    const p = await rt.quoteOutbound(STARLIGHT_ID, 5_000n);
    const r = await rt.convertOutbound(p.quote.quoteId, await rt.approve(p.quote.quoteId), { simulateFailure: true });
    const after = await bal(STARLIGHT_ID);
    out.push({
      id: 4, title: "[OUTBOUND FAILURE] 풀 정산 실패 → 별빛 퀘스트 GOLD 홀드 자동 해제",
      pass: !r.ok && r.compensated === true && r.hold?.status === "released" && after.available === before.available && after.held === 0n && (await rt.sim.getConversionPoolBalance()) === poolBefore,
      details: { error: r.ok ? undefined : r.error, compensated: r.ok ? undefined : r.compensated, holdStatus: r.hold?.status, goldAvailable: after.available, goldHeld: after.held, receiptVerified: r.receiptVerified },
    });
  }
  // 5. A2A.
  {
    const a = await rt.runA2ADelegation(HANBYEOL_ID, 1_000n);
    out.push({ id: 5, title: "[A2A] 개인 에이전트 대리 견적·전환 + ReplayGuard 재전송 차단", pass: a.ok, details: a as unknown as Record<string, unknown> });
  }
  // 6. IFC + screen control.
  {
    const ifc = rt.runIfcFilter();
    const sc = await rt.runScreenControlSafety();
    const leaked = ["seed:", "130/85", "4111"].some((s) => ifc.prompt.includes(s));
    out.push({
      id: 6, title: "[IFC & 화면 제어 안전] 민감 데이터 차단 + 화면 제어 가치 이동 거부",
      pass: !leaked && ifc.redactedItems.length === 3 && sc.ok,
      details: { allowed: ifc.allowedItems.map((i) => i.id), redacted: ifc.redactedItems.map((i) => `${i.id}:${i.sensitivity}`), promptLeak: leaked, screenControl: sc.attempts.map((x) => x.message.split(":")[0]), tapRefused: sc.tapRefused },
    });
  }
  return out;
}

/** JSON replacer that renders bigint as string. */
export function jsonReplacer(_k: string, v: unknown): unknown {
  return typeof v === "bigint" ? v.toString() : v;
}
