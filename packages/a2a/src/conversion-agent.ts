import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import {
  AgentCard as AgentCardCodec,
  Role,
  TaskState,
  A2A_VERSION_HEADER,
  type AgentCard,
  type Message,
  type Part,
  type Task,
  type TaskStatus,
} from "@a2a-js/sdk";
import {
  AgentEvent,
  DefaultRequestHandler,
  InMemoryTaskStore,
  JsonRpcTransportHandler,
  ServerCallContext,
  type AgentExecutor,
  type ExecutionEventBus,
  type RequestContext,
} from "@a2a-js/sdk/server";
import { LegacyJsonRpcTransportHandler } from "@a2a-js/sdk/compat/v0_3/server";
import { ClientFactory, ClientFactoryOptions, JsonRpcTransportFactory, type Client } from "@a2a-js/sdk/client";
import { agentIdHash, verifyOwnerApproval, type DomainParams, type OwnerApprovalEnvelope } from "@mobile-web3/protocol";
import type { SignedA2AEnvelope } from "@mobile-web3/shared";
import { buildConversionAgentCard, SKILL_CONVERT, SKILL_QUOTE, type ConversionSkillId } from "./agent-card.js";
import {
  generateAgentKeyPair,
  ReplayGuard,
  signEnvelope,
  verifyEnvelopeSignature,
  type AgentKeyPair,
  type ReplayGuardOptions,
} from "./security.js";

/** Lowercase task states mirroring @a2a-js/sdk TaskState. */
export type ConversionTaskState = "submitted" | "working" | "completed" | "failed" | "canceled" | "unknown";

/** Data-part / metadata key that carries our Ed25519 signed request envelope inside an A2A message. */
export const ENVELOPE_KEY = "mobileWeb3Envelope";
/** HTTP header carrying a base64(JSON) signed envelope for GetTask / CancelTask calls (which have no message). */
export const ENVELOPE_HEADER = "x-mobile-web3-envelope";

export interface ConversionInput {
  appId: string;
  /** In-app value amount as decimal integer string. */
  amount: string;
  /** OKRW requested/expected; when omitted it is derived from the quote rate. */
  okrwAmount?: string;
  approvalToken?: OwnerApprovalEnvelope;
}

export interface SendTaskPayload {
  skill: ConversionSkillId;
  input: ConversionInput;
}
export interface TaskRefPayload {
  taskId: string;
}

/** Simplified view of an A2A Task for callers. `raw` is the SDK Task. */
export interface ConversionTask {
  id: string;
  state: ConversionTaskState;
  result?: unknown;
  error?: { code: string; message: string };
  raw: Task;
}

export type A2AResponse =
  | { ok: true; task: ConversionTask }
  | { ok: false; error: { code: string; message: string }; task?: ConversionTask };

export interface QuoteResult {
  appId: string;
  amount: string;
  okrwAmount: string;
  rate: string;
  quoteId: string;
}

export interface ConversionHandlers {
  quote?: (input: ConversionInput) => Promise<QuoteResult> | QuoteResult;
  /** Required for conversion. Bind the verified approval to the stored quote and intended conversion. */
  verifyApproval?: (token: OwnerApprovalEnvelope, input: ConversionInput, senderAgentId: string) => Promise<boolean> | boolean;
  convert?: (input: ConversionInput, quote: QuoteResult) => Promise<unknown> | unknown;
}

type ApprovalDeployment = Pick<DomainParams, "chainId" | "verifyingContract">;
const SIMULATION_APPROVAL_DEPLOYMENT: ApprovalDeployment = {
  chainId: 31337, verifyingContract: "0x000000000000000000000000000000000000a221",
};

export interface A2AConversionServerOptions {
  agentId: string;
  /** Server agent's Ed25519 transport key pair; generated if omitted. */
  keyPair?: AgentKeyPair;
  /** Agent-level max OKRW per request (integer string or bigint). */
  maxOkrwPerConversion: bigint | string;
  /** Cumulative executed OKRW per sender per sliding window. Default maxOkrwPerConversion * 3. */
  maxOkrwPerWindow?: bigint | string;
  /** Sliding window length in ms. Default 60_000. */
  windowMs?: number;
  /** Allowlist of senderAgentId -> Ed25519 SPKI public key PEM. When set, unknown senders are rejected. */
  trustedSenders?: Record<string, string>;
  /** Pinned EVM owner address. Required for conversion along with handlers.verifyApproval. */
  trustedOwnerAddress?: OwnerApprovalEnvelope["message"]["owner"];
  /** Expected EIP-712 deployment; defaults to the off-chain simulation namespace. */
  approvalDeployment?: ApprovalDeployment;
  replay?: ReplayGuardOptions;
  /** okrw = amount * rateNum / rateDen. Default 1:1. */
  rateNum?: bigint;
  rateDen?: bigint;
  handlers?: ConversionHandlers;
  baseUrl?: string;
  now?: () => number;
}

class SkillError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

function parseInt10(v: unknown): bigint | undefined {
  if (typeof v !== "string" || !/^\d+$/.test(v)) return undefined;
  return BigInt(v);
}

const STATE_NAMES: Partial<Record<TaskState, ConversionTaskState>> = {
  [TaskState.TASK_STATE_SUBMITTED]: "submitted",
  [TaskState.TASK_STATE_WORKING]: "working",
  [TaskState.TASK_STATE_COMPLETED]: "completed",
  [TaskState.TASK_STATE_FAILED]: "failed",
  [TaskState.TASK_STATE_CANCELED]: "canceled",
};

function dataPart(value: unknown): Part {
  return { content: { $case: "data", value }, metadata: undefined, filename: "", mediaType: "application/json" };
}

function agentMessage(taskId: string, contextId: string, value: unknown): Message {
  return {
    messageId: randomUUID(), contextId, taskId, role: Role.ROLE_AGENT, parts: [dataPart(value)],
    metadata: undefined, extensions: [], referenceTaskIds: [],
  };
}

function status(state: TaskState, message?: Message): TaskStatus {
  return { state, message, timestamp: new Date().toISOString() };
}

function firstData(parts: Part[] | undefined): any {
  for (const p of parts ?? []) if (p.content?.$case === "data") return p.content.value;
  return undefined;
}

/** Converts an SDK Task into our simplified result view. */
export function toConversionResponse(task: Task): A2AResponse {
  const state = (task.status && STATE_NAMES[task.status.state]) ?? "unknown";
  const statusData = firstData(task.status?.message?.parts);
  const artifact = task.artifacts.find((a) => a.name === "result");
  const view: ConversionTask = { id: task.id, state, raw: task };
  if (artifact) view.result = firstData(artifact.parts);
  if (statusData?.error) view.error = statusData.error;
  if (state === "failed") {
    return { ok: false, error: view.error ?? { code: "failed", message: "task failed" }, task: view };
  }
  return { ok: true, task: view };
}

type AuthResult = { ok: true; env: SignedA2AEnvelope<unknown> } | { ok: false; code: string; message: string };

/**
 * A2A conversion agent built on @a2a-js/sdk: AgentExecutor + DefaultRequestHandler +
 * InMemoryTaskStore + JsonRpcTransportHandler (A2A v1.0 `SendMessage`/`GetTask`/`CancelTask`)
 * and LegacyJsonRpcTransportHandler (A2A v0.3 `message/send`/`tasks/get`/`tasks/cancel`).
 */
export class A2AConversionServer implements AgentExecutor {
  readonly agentId: string;
  readonly keyPair: AgentKeyPair;
  private readonly guard: ReplayGuard;
  private readonly maxOkrw: bigint;
  private readonly maxWindow: bigint;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly trustedOwnerAddress?: string;
  private readonly approvalDeployment: ApprovalDeployment;
  private readonly approvalNonces = new Set<string>();
  private readonly spent = new Map<string, { at: number; amount: bigint }[]>();
  private readonly taskOwners = new Map<string, string>();
  private readonly canceled = new Set<string>();
  private readonly taskStore = new InMemoryTaskStore();
  private requestHandler!: DefaultRequestHandler;
  private jsonRpc!: JsonRpcTransportHandler;
  private legacyJsonRpc!: LegacyJsonRpcTransportHandler;
  private server?: Server;
  private baseUrl: string;

  constructor(private readonly opts: A2AConversionServerOptions) {
    this.agentId = opts.agentId;
    this.keyPair = opts.keyPair ?? generateAgentKeyPair();
    this.now = opts.now ?? Date.now;
    this.trustedOwnerAddress = opts.trustedOwnerAddress?.toLowerCase();
    this.approvalDeployment = { ...(opts.approvalDeployment ?? SIMULATION_APPROVAL_DEPLOYMENT) };
    this.guard = new ReplayGuard({ now: this.now, ...opts.replay });
    this.maxOkrw = BigInt(opts.maxOkrwPerConversion);
    this.maxWindow = opts.maxOkrwPerWindow !== undefined ? BigInt(opts.maxOkrwPerWindow) : this.maxOkrw * 3n;
    this.windowMs = opts.windowMs ?? 60_000;
    this.baseUrl = opts.baseUrl ?? "http://127.0.0.1";
    this.rebuildHandlers();
  }

  private rebuildHandlers(): void {
    this.requestHandler = new DefaultRequestHandler(this.agentCard, this.taskStore, this);
    this.jsonRpc = new JsonRpcTransportHandler(this.requestHandler);
    this.legacyJsonRpc = new LegacyJsonRpcTransportHandler(this.requestHandler);
  }

  get agentCard(): AgentCard {
    return buildConversionAgentCard({ baseUrl: this.baseUrl, maxOkrwPerConversion: this.maxOkrw.toString() });
  }

  /** Allowlist + Ed25519 signature + recipient + replay checks. Consumes the nonce on success. */
  authenticate(raw: unknown, method: SignedA2AEnvelope["method"]): AuthResult {
    const env = raw as SignedA2AEnvelope<unknown>;
    if (!env || typeof env !== "object" || typeof env.senderAgentId !== "string") {
      return { ok: false, code: "invalid-envelope", message: "missing or malformed signed envelope" };
    }
    if (env.method !== method) return { ok: false, code: "invalid-envelope", message: "envelope method mismatch" };
    if (env.recipientAgentId !== this.agentId) {
      return { ok: false, code: "wrong-recipient", message: "envelope not addressed to this agent" };
    }
    let trustedKey: string | undefined;
    if (this.opts.trustedSenders) {
      trustedKey = Object.prototype.hasOwnProperty.call(this.opts.trustedSenders, env.senderAgentId)
        ? this.opts.trustedSenders[env.senderAgentId] : undefined;
      if (!trustedKey) return { ok: false, code: "untrusted-sender", message: "sender agent is not trusted" };
    }
    if (!verifyEnvelopeSignature(env, trustedKey)) {
      return { ok: false, code: "invalid-signature", message: "envelope signature verification failed" };
    }
    const replay = this.guard.check(env.senderAgentId, env.nonce, env.timestamp);
    if (!replay.ok) return { ok: false, code: replay.reason, message: `replay guard rejected request: ${replay.reason}` };
    return { ok: true, env };
  }

  // ---------------------------------------------------------------- AgentExecutor
  async execute(ctx: RequestContext, bus: ExecutionEventBus): Promise<void> {
    const { taskId, contextId } = ctx;
    const userMessage = ctx.userMessage;
    bus.publish(AgentEvent.task({
      id: taskId, contextId, status: status(TaskState.TASK_STATE_SUBMITTED), artifacts: [],
      history: [userMessage], metadata: undefined,
    }));
    const finish = (state: TaskState, value: unknown) => {
      bus.publish(AgentEvent.statusUpdate({
        taskId, contextId, status: status(state, agentMessage(taskId, contextId, value)), metadata: undefined,
      }));
      bus.finished();
    };
    const failWith = (code: string, message: string) => finish(TaskState.TASK_STATE_FAILED, { error: { code, message } });

    const rawEnv = firstData(userMessage.parts)?.[ENVELOPE_KEY] ?? userMessage.metadata?.[ENVELOPE_KEY];
    const auth = this.authenticate(rawEnv, "tasks/send");
    if (!auth.ok) return failWith(auth.code, auth.message);
    const sender = auth.env.senderAgentId;
    this.taskOwners.set(taskId, sender);

    bus.publish(AgentEvent.statusUpdate({ taskId, contextId, status: status(TaskState.TASK_STATE_WORKING), metadata: undefined }));
    let reserved: { at: number; amount: bigint } | undefined;
    try {
      const result = await this.runSkill(auth.env, taskId, (r) => (reserved = r));
      if (this.canceled.has(taskId)) throw new SkillError("task-canceled", "task was canceled");
      bus.publish(AgentEvent.artifactUpdate({
        taskId, contextId, append: false, lastChunk: true, metadata: undefined,
        artifact: { artifactId: randomUUID(), name: "result", description: "", parts: [dataPart(result)], metadata: undefined, extensions: [] },
      } as any));
      finish(TaskState.TASK_STATE_COMPLETED, { ok: true });
    } catch (e) {
      if (reserved) this.release(sender, reserved);
      const code = e instanceof SkillError ? e.code : "handler-error";
      failWith(code, (e as Error).message);
    }
  }

  async cancelTask(taskId: string, bus: ExecutionEventBus): Promise<void> {
    this.canceled.add(taskId);
    const t = await this.taskStore.load(taskId, new ServerCallContext()).catch(() => undefined);
    bus.publish(AgentEvent.statusUpdate({
      taskId, contextId: t?.contextId ?? "", status: status(TaskState.TASK_STATE_CANCELED), metadata: undefined,
    }));
    bus.finished();
  }

  // ---------------------------------------------------------------- skills
  private defaultQuote(input: ConversionInput): QuoteResult {
    const amount = parseInt10(input.amount)!;
    const num = this.opts.rateNum ?? 1n;
    const den = this.opts.rateDen ?? 1n;
    return { appId: input.appId, amount: input.amount, okrwAmount: ((amount * num) / den).toString(), rate: `${num}/${den}`, quoteId: randomUUID() };
  }

  private windowSpent(sender: string, now: number): bigint {
    const list = (this.spent.get(sender) ?? []).filter((e) => now - e.at < this.windowMs);
    this.spent.set(sender, list);
    return list.reduce((s, e) => s + e.amount, 0n);
  }

  private release(sender: string, entry: { at: number; amount: bigint }): void {
    const list = this.spent.get(sender);
    if (list) this.spent.set(sender, list.filter((e) => e !== entry));
  }

  /** OKRW executed by `sender` within the current window. */
  spentInWindow(sender: string): bigint {
    return this.windowSpent(sender, this.now());
  }

  private async runSkill(env: SignedA2AEnvelope<unknown>, _taskId: string, onReserve: (r: { at: number; amount: bigint }) => void): Promise<unknown> {
    const payload = env.payload as SendTaskPayload;
    if (!payload || (payload.skill !== SKILL_QUOTE && payload.skill !== SKILL_CONVERT)) {
      throw new SkillError("unknown-skill", "unknown or missing skill");
    }
    const input = payload.input;
    if (!input || typeof input.appId !== "string" || parseInt10(input.amount) === undefined) {
      throw new SkillError("invalid-input", "input requires appId and integer amount string");
    }
    if (input.okrwAmount !== undefined && parseInt10(input.okrwAmount) === undefined) {
      throw new SkillError("invalid-input", "okrwAmount must be an integer string");
    }
    const quote = await (this.opts.handlers?.quote ?? ((i: ConversionInput) => this.defaultQuote(i)))(input);
    const quoted = parseInt10(quote?.okrwAmount);
    if (quoted === undefined) throw new SkillError("invalid-quote", "quote handler returned invalid okrwAmount");
    const requested = input.okrwAmount !== undefined ? BigInt(input.okrwAmount) : quoted;
    const quotedOrRequested = quoted > requested ? quoted : requested;
    if (quotedOrRequested > this.maxOkrw) {
      throw new SkillError("spending-limit-exceeded", `OKRW ${quotedOrRequested} exceeds per-request agent limit ${this.maxOkrw}`);
    }
    if (payload.skill === SKILL_QUOTE) return quote;

    const token = await this.checkApproval(input, env.senderAgentId);
    const { direction, amountIn, amountOut } = token.message;
    const approvedOkrw = BigInt(direction === 0 ? amountOut : amountIn);
    const effective = approvedOkrw > quotedOrRequested ? approvedOkrw : quotedOrRequested;
    if (effective > this.maxOkrw) {
      throw new SkillError("spending-limit-exceeded", `OKRW ${effective} exceeds per-request agent limit ${this.maxOkrw}`);
    }

    const sender = env.senderAgentId;
    const now = this.now();
    const used = this.windowSpent(sender, now);
    if (used + effective > this.maxWindow) {
      throw new SkillError("window-limit-exceeded",
        `OKRW ${used} + ${effective} exceeds agent limit ${this.maxWindow} per ${this.windowMs}ms window`);
    }
    // Reserve synchronously (before any await) so concurrent requests cannot jointly exceed the cap.
    const entry = { at: now, amount: effective };
    this.spent.get(sender)!.push(entry);
    onReserve(entry);
    await this.bindApproval(token, input, sender);
    if (token.message.deadline < Math.floor(this.now() / 1000)) {
      throw new SkillError("approval-expired", "approval expired before conversion");
    }
    const receipt = this.opts.handlers?.convert ? await this.opts.handlers.convert(input, quote) : { status: "simulated" };
    return { quote, receipt, approvalNonce: token.message.nonce };
  }

  private async checkApproval(input: ConversionInput, sender: string): Promise<OwnerApprovalEnvelope> {
    const token = input.approvalToken;
    if (token == null) {
      throw new SkillError("approval-required", "app2app.convert requires a v1 EIP-712 owner approval");
    }
    if (!this.trustedOwnerAddress || !this.opts.handlers?.verifyApproval) {
      throw new SkillError("approval-verifier-not-configured", "owner address and conversion approval verifier are both required");
    }
    const verified = await verifyOwnerApproval(token, {
      ...this.approvalDeployment, partnerId: input.appId, nowSec: Math.floor(this.now() / 1000),
    });
    if (!verified.valid) {
      const code = verified.code === "MW3_APPROVAL_EXPIRED" ? "approval-expired"
        : verified.code === "MW3_DOMAIN_MISMATCH" ? "approval-domain-mismatch" : "approval-invalid";
      throw new SkillError(code, verified.error);
    }
    if (token.message.owner.toLowerCase() !== this.trustedOwnerAddress) {
      throw new SkillError("approval-untrusted-issuer", "approval was not signed by the configured owner");
    }
    if (token.message.agentIdHash.toLowerCase() !== agentIdHash(sender)) {
      throw new SkillError("approval-invalid", "approval is not for the authenticated sender");
    }
    return token;
  }

  private async bindApproval(token: OwnerApprovalEnvelope, input: ConversionInput, sender: string): Promise<void> {
    // Equivalent decimal encodings must not bypass the one-use uint256 nonce check.
    const nonce = BigInt(token.message.nonce).toString();
    if (this.approvalNonces.has(nonce)) throw new SkillError("approval-replayed", "approval nonce already used");
    this.approvalNonces.add(nonce);
    let approved = false;
    try {
      approved = (await this.opts.handlers?.verifyApproval?.(token, input, sender)) === true;
    } catch {
      // A failed application check must not authorize the conversion.
    }
    if (approved) return;
    this.approvalNonces.delete(nonce);
    throw new SkillError("approval-invalid", "approval token rejected");
  }

  // ---------------------------------------------------------------- HTTP
  async listen(port = 0, host = "127.0.0.1"): Promise<string> {
    this.server = createServer((req, res) => void this.route(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }));
    await new Promise<void>((resolve) => this.server!.listen(port, host, resolve));
    const addr = this.server.address() as AddressInfo;
    this.baseUrl = `http://${host}:${addr.port}`;
    this.rebuildHandlers();
    return this.baseUrl;
  }

  async close(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve, reject) => this.server!.close((e) => (e ? reject(e) : resolve())));
    this.server = undefined;
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (statusCode: number, body: unknown) => {
      res.writeHead(statusCode, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && (path === "/.well-known/agent-card.json" || path === "/.well-known/agent.json")) {
      return send(200, AgentCardCodec.toJSON(this.agentCard));
    }
    if (req.method !== "POST" || path !== "/a2a") return send(404, { error: "not found" });

    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 1_000_000) return send(413, { error: "body too large" });
      chunks.push(c as Buffer);
    }
    let body: any;
    try {
      body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    } catch {
      return send(200, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
    }
    const id = body?.id ?? null;
    const header = (n: string) => {
      const v = req.headers[n.toLowerCase()];
      return Array.isArray(v) ? v[0] : v;
    };
    const version = header(A2A_VERSION_HEADER) || "0.3";
    const legacy = version === "0.3";
    const method = String(body?.method ?? "");

    // GetTask / CancelTask carry no message: authenticate via the signed envelope header and enforce ownership.
    const ref = ({ GetTask: "tasks/get", CancelTask: "tasks/cancel", "tasks/get": "tasks/get", "tasks/cancel": "tasks/cancel" } as const)[method];
    if (ref) {
      let env: unknown;
      try {
        env = JSON.parse(Buffer.from(header(ENVELOPE_HEADER) ?? "", "base64").toString("utf8"));
      } catch {
        env = undefined;
      }
      const auth = this.authenticate(env, ref);
      const taskId = body?.params?.id;
      if (!auth.ok) return send(200, { jsonrpc: "2.0", id, error: { code: -32600, message: `[${auth.code}] ${auth.message}` } });
      const payloadId = (auth.env.payload as TaskRefPayload)?.taskId;
      if (payloadId !== taskId || this.taskOwners.get(taskId) !== auth.env.senderAgentId) {
        return send(200, { jsonrpc: "2.0", id, error: { code: -32001, message: "[task-not-found] Task not found" } });
      }
    }

    const context = new ServerCallContext({ requestedVersion: version });
    const out = await (legacy ? this.legacyJsonRpc : this.jsonRpc).handle(body, context);
    if (out && typeof (out as any)[Symbol.asyncIterator] === "function") {
      return send(200, { jsonrpc: "2.0", id, error: { code: -32004, message: "streaming not supported" } });
    }
    return send(200, out);
  }
}

export interface A2AConversionClientOptions {
  agentId: string;
  keyPair: AgentKeyPair;
  baseUrl: string;
}

function errorCodeOf(e: unknown): { code: string; message: string } {
  const message = (e as Error)?.message ?? String(e);
  const m = /\[([a-z0-9-]+)\]/.exec(message);
  return { code: m ? m[1] : "rpc-error", message };
}

/** A2A client using @a2a-js/sdk ClientFactory + JsonRpcTransport (A2A v1.0 JSON-RPC). */
export class A2AConversionClient {
  private client?: Client;
  constructor(private readonly opts: A2AConversionClientOptions) {}

  /** Resolves /.well-known/agent-card.json and builds an SDK JSON-RPC client. */
  async discover(): Promise<AgentCard> {
    const factory = new ClientFactory(ClientFactoryOptions.createFrom(ClientFactoryOptions.default, {
      transports: [new JsonRpcTransportFactory()],
    }));
    this.client = await factory.createFromUrl(this.opts.baseUrl);
    return this.client.getAgentCard();
  }

  private async sdk(): Promise<Client> {
    if (!this.client) await this.discover();
    return this.client!;
  }

  buildEnvelope<T>(recipientAgentId: string, method: SignedA2AEnvelope<T>["method"], payload: T): SignedA2AEnvelope<T> {
    return signEnvelope({ method, payload, recipientAgentId, senderAgentId: this.opts.agentId, keyPair: this.opts.keyPair });
  }

  /** Sends a pre-built signed envelope as an A2A SendMessage call. */
  async sendEnvelope(env: SignedA2AEnvelope<unknown>): Promise<A2AResponse> {
    const client = await this.sdk();
    const message: Message = {
      messageId: randomUUID(), contextId: "", taskId: "", role: Role.ROLE_USER,
      parts: [dataPart({ [ENVELOPE_KEY]: env })], metadata: undefined, extensions: [], referenceTaskIds: [],
    };
    try {
      const r = await client.sendMessage({ tenant: "", message, configuration: undefined, metadata: undefined });
      if ("status" in r && "artifacts" in r) return toConversionResponse(r as Task);
      return { ok: false, error: { code: "unexpected-message", message: "agent replied with a message, not a task" } };
    } catch (e) {
      return { ok: false, error: errorCodeOf(e) };
    }
  }

  /** Backwards-compatible alias for {@link sendEnvelope}. */
  postEnvelope(env: SignedA2AEnvelope<unknown>): Promise<A2AResponse> {
    return this.sendEnvelope(env);
  }

  private async taskCall(recipientAgentId: string, method: "tasks/get" | "tasks/cancel", taskId: string, env?: SignedA2AEnvelope<unknown>): Promise<A2AResponse> {
    const client = await this.sdk();
    const e = env ?? this.buildEnvelope(recipientAgentId, method, { taskId });
    const options = { serviceParameters: { [ENVELOPE_HEADER]: Buffer.from(JSON.stringify(e)).toString("base64") } };
    try {
      const t = method === "tasks/get"
        ? await client.getTask({ tenant: "", id: taskId }, options)
        : await client.cancelTask({ tenant: "", id: taskId, metadata: undefined }, options);
      return toConversionResponse(t);
    } catch (err) {
      return { ok: false, error: errorCodeOf(err) };
    }
  }

  quote(recipientAgentId: string, input: ConversionInput): Promise<A2AResponse> {
    return this.sendEnvelope(this.buildEnvelope(recipientAgentId, "tasks/send", { skill: SKILL_QUOTE, input }));
  }

  convert(recipientAgentId: string, input: ConversionInput): Promise<A2AResponse> {
    return this.sendEnvelope(this.buildEnvelope(recipientAgentId, "tasks/send", { skill: SKILL_CONVERT, input }));
  }

  getTask(recipientAgentId: string, taskId: string, env?: SignedA2AEnvelope<unknown>): Promise<A2AResponse> {
    return this.taskCall(recipientAgentId, "tasks/get", taskId, env);
  }

  cancelTask(recipientAgentId: string, taskId: string): Promise<A2AResponse> {
    return this.taskCall(recipientAgentId, "tasks/cancel", taskId);
  }
}
