import { createServer, request as httpRequest, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomUUID } from "node:crypto";
import type { AddressInfo } from "node:net";
import type { AgentCard } from "@a2a-js/sdk";
import type { OneTimeApprovalToken, SignedA2AEnvelope } from "@mobile-web3/shared";
import { buildConversionAgentCard, SKILL_CONVERT, SKILL_QUOTE, type ConversionSkillId } from "./agent-card.js";
import { ReplayGuard, signEnvelope, verifyEnvelopeSignature, type AgentKeyPair, type ReplayGuardOptions } from "./security.js";

/** Lowercase task states mirroring @a2a-js/sdk TaskState (SUBMITTED/WORKING/COMPLETED/FAILED/CANCELED). */
export type ConversionTaskState = "submitted" | "working" | "completed" | "failed" | "canceled";

export interface ConversionInput {
  appId: string;
  /** In-app value amount as decimal string. */
  amount: string;
  /** OKRW requested/expected; when omitted it is derived from the quote rate. */
  okrwAmount?: string;
  approvalToken?: OneTimeApprovalToken;
}

export interface SendTaskPayload {
  taskId?: string;
  skill: ConversionSkillId;
  input: ConversionInput;
}
export interface TaskRefPayload {
  taskId: string;
}

export interface ConversionTask {
  id: string;
  skill: ConversionSkillId;
  state: ConversionTaskState;
  history: ConversionTaskState[];
  result?: unknown;
  error?: { code: string; message: string };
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
  /** Must verify the approval token (e.g. via policy package). Return false to reject. */
  verifyApproval?: (token: OneTimeApprovalToken, input: ConversionInput) => Promise<boolean> | boolean;
  convert?: (input: ConversionInput, quote: QuoteResult) => Promise<unknown> | unknown;
}

export interface A2AConversionServerOptions {
  agentId: string;
  keyPair?: AgentKeyPair;
  /** Agent-level max OKRW per request (integer string or bigint). */
  maxOkrwPerConversion: bigint | string;
  /** Optional allowlist of senderAgentId -> public key PEM. When set, unknown senders are rejected. */
  trustedSenders?: Record<string, string>;
  replay?: ReplayGuardOptions;
  /** In-app units per 1 OKRW numerator/denominator: okrw = amount * rateNum / rateDen. Default 1:1. */
  rateNum?: bigint;
  rateDen?: bigint;
  handlers?: ConversionHandlers;
  baseUrl?: string;
}

const TERMINAL: ConversionTaskState[] = ["completed", "failed", "canceled"];
const ALLOWED: Record<ConversionTaskState, ConversionTaskState[]> = {
  submitted: ["working", "canceled", "failed"],
  working: ["completed", "failed", "canceled"],
  completed: [],
  failed: [],
  canceled: [],
};

function err(code: string, message: string, task?: ConversionTask): A2AResponse {
  return { ok: false, error: { code, message }, ...(task ? { task } : {}) };
}

function parseInt10(v: unknown): bigint | undefined {
  if (typeof v !== "string" || !/^\d+$/.test(v)) return undefined;
  return BigInt(v);
}

export class A2AConversionServer {
  readonly agentId: string;
  private readonly guard: ReplayGuard;
  private readonly maxOkrw: bigint;
  private readonly tasks = new Map<string, ConversionTask>();
  private readonly taskOwners = new Map<string, string>();
  private server?: Server;
  private baseUrl: string;

  constructor(private readonly opts: A2AConversionServerOptions) {
    this.agentId = opts.agentId;
    this.guard = new ReplayGuard(opts.replay);
    this.maxOkrw = BigInt(opts.maxOkrwPerConversion);
    this.baseUrl = opts.baseUrl ?? "http://127.0.0.1";
  }

  get agentCard(): AgentCard {
    return buildConversionAgentCard({ baseUrl: this.baseUrl, maxOkrwPerConversion: this.maxOkrw.toString() });
  }

  getTask(id: string): ConversionTask | undefined {
    return this.tasks.get(id);
  }

  private transition(task: ConversionTask, next: ConversionTaskState): void {
    if (!ALLOWED[task.state].includes(next)) throw new Error(`illegal transition ${task.state} -> ${next}`);
    task.state = next;
    task.history.push(next);
  }

  private fail(task: ConversionTask, code: string, message: string): A2AResponse {
    task.error = { code, message };
    this.transition(task, "failed");
    return err(code, message, task);
  }

  private defaultQuote(input: ConversionInput): QuoteResult {
    const amount = parseInt10(input.amount)!;
    const num = this.opts.rateNum ?? 1n;
    const den = this.opts.rateDen ?? 1n;
    return {
      appId: input.appId,
      amount: input.amount,
      okrwAmount: ((amount * num) / den).toString(),
      rate: `${num}/${den}`,
      quoteId: randomUUID(),
    };
  }

  /** Verifies signature + replay BEFORE any dispatch. */
  async handleEnvelope(env: SignedA2AEnvelope<unknown>): Promise<A2AResponse> {
    if (!env || typeof env !== "object") return err("invalid-envelope", "malformed envelope");
    if (env.recipientAgentId !== this.agentId) return err("wrong-recipient", "envelope not addressed to this agent");
    const trusted = this.opts.trustedSenders;
    let trustedKey: string | undefined;
    if (trusted) {
      trustedKey = trusted[env.senderAgentId];
      if (!trustedKey) return err("untrusted-sender", "sender agent is not trusted");
    }
    if (!verifyEnvelopeSignature(env, trustedKey)) return err("invalid-signature", "envelope signature verification failed");
    const replay = this.guard.check(env.senderAgentId, env.nonce, env.timestamp);
    if (!replay.ok) return err(replay.reason, `replay guard rejected request: ${replay.reason}`);

    switch (env.method) {
      case "tasks/send":
        return this.send(env.senderAgentId, env.payload as SendTaskPayload);
      case "tasks/get": {
        const t = this.ownedTask(env.senderAgentId, (env.payload as TaskRefPayload)?.taskId);
        return t ? { ok: true, task: t } : err("task-not-found", "unknown task");
      }
      case "tasks/cancel": {
        const t = this.ownedTask(env.senderAgentId, (env.payload as TaskRefPayload)?.taskId);
        if (!t) return err("task-not-found", "unknown task");
        if (TERMINAL.includes(t.state)) return err("task-not-cancelable", `task already ${t.state}`, t);
        this.transition(t, "canceled");
        return { ok: true, task: t };
      }
      default:
        return err("unsupported-method", "unsupported method");
    }
  }

  private ownedTask(sender: string, id: unknown): ConversionTask | undefined {
    if (typeof id !== "string" || this.taskOwners.get(id) !== sender) return undefined;
    return this.tasks.get(id);
  }

  private async send(sender: string, payload: SendTaskPayload): Promise<A2AResponse> {
    if (!payload || (payload.skill !== SKILL_QUOTE && payload.skill !== SKILL_CONVERT)) {
      return err("unknown-skill", "unknown or missing skill");
    }
    const id = randomUUID();
    const task: ConversionTask = { id, skill: payload.skill, state: "submitted", history: ["submitted"] };
    this.tasks.set(id, task);
    this.taskOwners.set(id, sender);

    const input = payload.input;
    if (!input || typeof input.appId !== "string" || parseInt10(input.amount) === undefined) {
      return this.fail(task, "invalid-input", "input requires appId and integer amount string");
    }
    if (input.okrwAmount !== undefined && parseInt10(input.okrwAmount) === undefined) {
      return this.fail(task, "invalid-input", "okrwAmount must be an integer string");
    }
    this.transition(task, "working");
    try {
      const quote = await (this.opts.handlers?.quote ?? ((i: ConversionInput) => this.defaultQuote(i)))(input);
      const requested = BigInt(input.okrwAmount ?? quote.okrwAmount);
      const effective = BigInt(quote.okrwAmount) > requested ? BigInt(quote.okrwAmount) : requested;
      if (effective > this.maxOkrw) {
        return this.fail(task, "spending-limit-exceeded", `OKRW ${effective} exceeds agent limit ${this.maxOkrw}`);
      }
      if (payload.skill === SKILL_QUOTE) {
        task.result = quote;
      } else {
        const token = input.approvalToken;
        if (!token || typeof token !== "object" || typeof token.signature !== "string") {
          return this.fail(task, "approval-required", "app2app.convert requires a user OneTimeApprovalToken");
        }
        if (token.expiresAt <= Date.now()) return this.fail(task, "approval-expired", "approval token expired");
        const verifier = this.opts.handlers?.verifyApproval;
        if (!verifier) return this.fail(task, "approval-unverifiable", "no approval verifier configured (fail closed)");
        let approved = false;
        try {
          approved = await verifier(token, input);
        } catch {
          approved = false;
        }
        if (!approved) return this.fail(task, "approval-invalid", "approval token rejected");
        const receipt = this.opts.handlers?.convert ? await this.opts.handlers.convert(input, quote) : { status: "simulated" };
        task.result = { quote, receipt, approvalNonce: token.nonce };
      }
      // Canceled concurrently while working?
      if (task.state !== "working") return err("task-not-active", `task ${task.state}`, task);
      this.transition(task, "completed");
      return { ok: true, task };
    } catch (e) {
      if (task.state === "working") return this.fail(task, "handler-error", (e as Error).message);
      return err("handler-error", (e as Error).message, task);
    }
  }

  async listen(port = 0, host = "127.0.0.1"): Promise<string> {
    this.server = createServer((req, res) => void this.route(req, res));
    await new Promise<void>((resolve) => this.server!.listen(port, host, resolve));
    const addr = this.server.address() as AddressInfo;
    this.baseUrl = `http://${host}:${addr.port}`;
    return this.baseUrl;
  }

  async close(): Promise<void> {
    if (!this.server) return;
    await new Promise<void>((resolve, reject) => this.server!.close((e) => (e ? reject(e) : resolve())));
    this.server = undefined;
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    const path = (req.url ?? "/").split("?")[0];
    if (req.method === "GET" && (path === "/.well-known/agent.json" || path === "/.well-known/agent-card.json")) {
      return send(200, this.agentCard);
    }
    if (req.method === "POST" && path === "/a2a") {
      let size = 0;
      const chunks: Buffer[] = [];
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > 1_000_000) return send(413, err("too-large", "body too large"));
        chunks.push(c as Buffer);
      }
      let env: SignedA2AEnvelope<unknown>;
      try {
        env = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      } catch {
        return send(400, err("invalid-json", "body is not valid JSON"));
      }
      const r = await this.handleEnvelope(env);
      return send(r.ok ? 200 : r.task ? 422 : 401, r);
    }
    send(404, err("not-found", "not found"));
  }
}

export interface A2AConversionClientOptions {
  agentId: string;
  keyPair: AgentKeyPair;
  baseUrl: string;
}

function httpJson(method: string, url: string, body?: string): Promise<{ status: number; json: any }> {
  return new Promise((resolve, reject) => {
    const req = httpRequest(url, { method, headers: { "content-type": "application/json", "A2A-Version": "1.0" } }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode ?? 0, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on("error", reject);
    if (body) req.write(body);
    req.end();
  });
}

export class A2AConversionClient {
  private card?: AgentCard;
  constructor(private readonly opts: A2AConversionClientOptions) {}

  async discover(): Promise<AgentCard> {
    const r = await httpJson("GET", `${this.opts.baseUrl.replace(/\/$/, "")}/.well-known/agent.json`);
    if (r.status !== 200) throw new Error(`agent card discovery failed: ${r.status}`);
    this.card = r.json as AgentCard;
    return this.card;
  }

  buildEnvelope<T>(recipientAgentId: string, method: SignedA2AEnvelope<T>["method"], payload: T): SignedA2AEnvelope<T> {
    return signEnvelope({ method, payload, recipientAgentId, senderAgentId: this.opts.agentId, keyPair: this.opts.keyPair });
  }

  async postEnvelope(env: SignedA2AEnvelope<unknown>): Promise<A2AResponse> {
    const r = await httpJson("POST", `${this.opts.baseUrl.replace(/\/$/, "")}/a2a`, JSON.stringify(env));
    return r.json as A2AResponse;
  }

  quote(recipientAgentId: string, input: ConversionInput): Promise<A2AResponse> {
    return this.postEnvelope(this.buildEnvelope(recipientAgentId, "tasks/send", { skill: SKILL_QUOTE, input }));
  }

  convert(recipientAgentId: string, input: ConversionInput): Promise<A2AResponse> {
    return this.postEnvelope(this.buildEnvelope(recipientAgentId, "tasks/send", { skill: SKILL_CONVERT, input }));
  }

  getTask(recipientAgentId: string, taskId: string): Promise<A2AResponse> {
    return this.postEnvelope(this.buildEnvelope(recipientAgentId, "tasks/get", { taskId }));
  }

  cancelTask(recipientAgentId: string, taskId: string): Promise<A2AResponse> {
    return this.postEnvelope(this.buildEnvelope(recipientAgentId, "tasks/cancel", { taskId }));
  }
}
