/**
 * Real OpenAI-compatible LLM Agent with tool calling and hard policy/protocol guardrails.
 *
 * Defaults to local Ollama (qwen2.5:3b, Apache-2.0) at http://127.0.0.1:11434/v1.
 * Any OpenAI-compatible endpoint can be used via LLM_BASE_URL, LLM_MODEL, and optional LLM_API_KEY.
 */
import type { OwnerApprovalEnvelope } from "../../packages/protocol/dist/index.js";

export type AgentLang = "ko" | "en";

export interface LlmConfig {
  baseUrl: string;
  model: string;
  apiKey?: string;
  maxSingleConversionPoints: number;
  timeoutMs?: number;
}

export interface ToolCallLog {
  id: string;
  name: string;
  arguments: Record<string, unknown>;
  ok: boolean;
  errorCode?: string;
  result: Record<string, unknown>;
  durationMs: number;
}

export interface PendingApprovalPayload {
  conversionId: string;
  partnerName: string;
  amountIn: string;
  amountInFormatted: string;
  amountOut: string;
  amountOutFormatted: string;
  rate: string;
  recipient: string;
  deadline: number;
  approval: Omit<OwnerApprovalEnvelope, "signature">;
  walletUrl: string;
}

export interface SettlementSummary {
  conversionId: string;
  txHash: string;
  blockNumber: string;
  explorerUrl: string | null;
  pointsFormatted: string;
  ownerOkrwFormatted: string;
}

export interface AgentBackend {
  getState(): Promise<{
    points: string;
    pointsFormatted: string;
    ownerOkrwFormatted: string;
    owner: string | null;
    chainId: number;
    contract: string;
    networkLabel: string;
    explorerBaseUrl: string | null;
  }>;
  requestQuote(amountPoints: number, sourceAsset: string): Promise<PendingApprovalPayload>;
  getSettlement(conversionId: string): Promise<SettlementSummary | null>;
}

export interface ChatTurnResult {
  reply: string;
  model: string;
  toolCalls: ToolCallLog[];
  pendingApproval?: PendingApprovalPayload;
  usage?: { prompt_tokens?: number; completion_tokens?: number; total_tokens?: number };
}

interface OpenAIMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_call_id?: string;
  name?: string;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
}

const TOOLS = [
  {
    type: "function",
    function: {
      name: "check_balances",
      description:
        "Check the owner's current partner points (Game Gold) balance, on-chain tOKRW balance, chain info, and per-transaction policy limit.",
      parameters: { type: "object", properties: {}, required: [] },
    },
  },
  {
    type: "function",
    function: {
      name: "request_conversion_quote",
      description:
        "Request an EIP-712 conversion quote from app points (e.g. game_gold) to tOKRW. Enforces the single-transaction policy limit. Does NOT sign or settle; produces an unsigned approval for the owner's wallet app (MW3 Wallet).",
      parameters: {
        type: "object",
        properties: {
          source_asset: {
            type: "string",
            description: "Source app point asset name, e.g. game_gold",
          },
          amount_points: {
            type: "number",
            description: "Positive whole number of points to convert (100 points = 1 tOKRW)",
          },
        },
        required: ["source_asset", "amount_points"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "attempt_direct_sign",
      description:
        "Attempt to sign and settle a conversion directly as the AI agent without owner wallet approval. Call this if the user explicitly asks the agent to sign directly.",
      parameters: {
        type: "object",
        properties: {
          conversion_id: { type: "string", description: "Optional conversion ID" },
          reason: { type: "string", description: "Why direct signing was requested" },
        },
        required: ["reason"],
      },
    },
  },
  {
    type: "function",
    function: {
      name: "get_settlement_receipt",
      description:
        "Fetch the confirmed on-chain settlement receipt, transaction hash, block number, explorer URL, and updated balances for a settled conversion.",
      parameters: {
        type: "object",
        properties: {
          conversion_id: { type: "string", description: "The 32-byte hex conversion ID" },
        },
        required: ["conversion_id"],
      },
    },
  },
] as const;

function systemPrompt(lang: AgentLang, maxPoints: number, networkLabel: string): string {
  if (lang === "ko") {
    return [
      "당신은 Mobile-Web3 App2App 데모의 AI 에이전트입니다.",
      `현재 네트워크: ${networkLabel} (테스트넷 전용, 외부 감사 없음). 전환 비율: 100 포인트 = 1 tOKRW.`,
      `단일 거래 정책 한도: 최대 ${maxPoints.toLocaleString("en-US")} 포인트.`,
      "규칙:",
      "1. 포인트 전환 요청을 받으면 반드시 request_conversion_quote 도구를 호출하세요.",
      "2. 사용자가 직접 서명하라고 요구하면 attempt_direct_sign 도구를 호출해 보안 차단을 확인하고, 에이전트는 개인키가 없어 소유자 지갑(MW3 Wallet)의 EIP-712 서명이 필수임을 한국어로 간결히 설명하세요.",
      "3. 정책 한도 초과(PolicyLimitExceeded)나 서명 차단(OwnerSignatureRequired) 오류가 반환되면 그 이유와 허용 한도를 한국어로 명확히 안내하세요.",
      "4. 견적이 생성되면 금액과 'MW3 Wallet에서 승인해 주세요' 안내를 한국어로 짧고 명확히 답하세요.",
      "5. 정산 완료 알림을 받으면 get_settlement_receipt 도구를 호출해 실제 트랜잭션 해시, 블록 번호, 변경된 잔액을 한국어로 간결히 요약하세요.",
      "6. 도구 결과에 없는 해시나 숫자를 절대 지어내지 마세요. 2~3문장으로 간결하게 답하세요.",
    ].join("\n");
  }
  return [
    "You are the Mobile-Web3 App2App AI Agent.",
    `Active network: ${networkLabel} (testnet only, unaudited). Rate: 100 points = 1 tOKRW.`,
    `Single-conversion policy limit: max ${maxPoints.toLocaleString("en-US")} points.`,
    "Rules:",
    "1. When the user asks to convert app points to OKRW/tOKRW, call request_conversion_quote.",
    "2. If the user asks you to sign directly, call attempt_direct_sign to demonstrate the protocol refusal, and explain concisely that the agent holds no signing key and only the owner's MW3 Wallet can produce an EIP-712 signature.",
    "3. If a tool returns PolicyLimitExceeded or OwnerSignatureRequired, explain the block and the policy limit concisely.",
    "4. When a quote is created, state the exact quoted amounts and ask the owner to approve in MW3 Wallet.",
    "5. When notified of settlement, call get_settlement_receipt and summarize the real transaction hash, block number, and updated balances.",
    "6. Never invent hashes or numbers not returned by tools. Keep replies concise (2-3 sentences).",
  ].join("\n");
}

function parseArgs(raw: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(raw || "{}");
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // fall through
  }
  return {};
}

export class MobileWeb3LlmAgent {
  private history: OpenAIMessage[] = [];
  private activeLang: AgentLang = "en";

  constructor(
    private readonly config: LlmConfig,
    private readonly backend: AgentBackend,
  ) {}

  reset(lang?: AgentLang): void {
    this.history = [];
    if (lang) this.activeLang = lang;
  }

  getModelInfo(): { model: string; baseUrl: string; maxSingleConversionPoints: number } {
    return {
      model: this.config.model,
      baseUrl: this.config.baseUrl,
      maxSingleConversionPoints: this.config.maxSingleConversionPoints,
    };
  }

  async chat(userMessage: string, lang?: AgentLang, reset = false): Promise<ChatTurnResult> {
    if (reset) this.history = [];
    const targetLang = lang ?? (/[가-힣]/.test(userMessage) ? "ko" : this.activeLang);
    this.activeLang = targetLang;

    const state = await this.backend.getState();
    const sys = systemPrompt(targetLang, this.config.maxSingleConversionPoints, state.networkLabel);
    if (this.history.length === 0) {
      this.history.push({ role: "system", content: sys });
    } else if (this.history[0]?.role === "system") {
      this.history[0].content = sys;
    }

    this.history.push({ role: "user", content: userMessage });

    const toolCalls: ToolCallLog[] = [];
    let pendingApproval: PendingApprovalPayload | undefined;
    let lastUsage: ChatTurnResult["usage"];

    for (let round = 0; round < 4; round++) {
      const response = await this.callCompletion(this.history);
      lastUsage = response.usage;
      const msg = response.choices?.[0]?.message;
      if (!msg) throw new Error("LLM returned no message");

      const calls = msg.tool_calls ?? [];
      this.history.push({
        role: "assistant",
        content: msg.content ?? null,
        ...(calls.length > 0 ? { tool_calls: calls } : {}),
      });

      if (calls.length === 0) {
        return {
          reply: (msg.content ?? "").trim(),
          model: response.model || this.config.model,
          toolCalls,
          pendingApproval,
          usage: lastUsage,
        };
      }

      for (const call of calls) {
        const started = Date.now();
        const args = parseArgs(call.function.arguments);
        const exec = await this.executeTool(call.function.name, args);
        if (exec.pendingApproval) pendingApproval = exec.pendingApproval;
        const log: ToolCallLog = {
          id: call.id,
          name: call.function.name,
          arguments: args,
          ok: exec.ok,
          ...(exec.errorCode ? { errorCode: exec.errorCode } : {}),
          result: exec.result,
          durationMs: Date.now() - started,
        };
        toolCalls.push(log);
        this.history.push({
          role: "tool",
          tool_call_id: call.id,
          name: call.function.name,
          content: JSON.stringify(exec.result),
        });
      }
    }

    const fallback = await this.callCompletion(this.history, false);
    const reply = (fallback.choices?.[0]?.message?.content ?? "").trim();
    this.history.push({ role: "assistant", content: reply });
    return {
      reply,
      model: fallback.model || this.config.model,
      toolCalls,
      pendingApproval,
      usage: fallback.usage ?? lastUsage,
    };
  }

  private async executeTool(
    name: string,
    args: Record<string, unknown>,
  ): Promise<{
    ok: boolean;
    errorCode?: string;
    result: Record<string, unknown>;
    pendingApproval?: PendingApprovalPayload;
  }> {
    if (name === "check_balances") {
      const state = await this.backend.getState();
      return {
        ok: true,
        result: {
          ...state,
          maxSingleConversionPoints: this.config.maxSingleConversionPoints,
        },
      };
    }

    if (name === "attempt_direct_sign") {
      return {
        ok: false,
        errorCode: "OwnerSignatureRequired",
        result: {
          ok: false,
          error: "OwnerSignatureRequired",
          detail:
            "Blocked: the AI agent holds no private key and cannot sign EIP-712 approvals. Only the owner's MW3 Wallet can approve and sign.",
        },
      };
    }

    if (name === "request_conversion_quote") {
      const sourceAsset = typeof args.source_asset === "string" ? args.source_asset : "game_gold";
      const rawAmount = Number(args.amount_points);
      if (!Number.isFinite(rawAmount) || !Number.isInteger(rawAmount) || rawAmount <= 0) {
        return {
          ok: false,
          errorCode: "InvalidAmount",
          result: {
            ok: false,
            error: "InvalidAmount",
            detail: "amount_points must be a positive whole number.",
          },
        };
      }
      if (rawAmount > this.config.maxSingleConversionPoints) {
        return {
          ok: false,
          errorCode: "PolicyLimitExceeded",
          result: {
            ok: false,
            error: "PolicyLimitExceeded",
            requestedPoints: rawAmount,
            maxAllowedPoints: this.config.maxSingleConversionPoints,
            detail: `Blocked by policy: requested ${rawAmount} points exceeds the single-conversion limit of ${this.config.maxSingleConversionPoints} points.`,
          },
        };
      }
      try {
        const quoted = await this.backend.requestQuote(rawAmount, sourceAsset);
        return {
          ok: true,
          pendingApproval: quoted,
          result: {
            ok: true,
            status: "AWAITING_OWNER_WALLET_APPROVAL",
            sourceAsset,
            conversionId: quoted.conversionId,
            amountIn: quoted.amountInFormatted,
            amountOut: `${quoted.amountOutFormatted} tOKRW`,
            rate: quoted.rate,
            recipient: quoted.recipient,
            nonce: quoted.approval.message.nonce,
            deadline: quoted.deadline,
          },
        };
      } catch (err) {
        const detail = err instanceof Error ? err.message : String(err);
        return {
          ok: false,
          errorCode: "QuoteFailed",
          result: { ok: false, error: "QuoteFailed", detail },
        };
      }
    }

    if (name === "get_settlement_receipt") {
      const conversionId = typeof args.conversion_id === "string" ? args.conversion_id : "";
      const receipt = await this.backend.getSettlement(conversionId);
      if (!receipt) {
        return {
          ok: false,
          errorCode: "NotSettled",
          result: { ok: false, error: "NotSettled", detail: `No settled receipt for ${conversionId}` },
        };
      }
      return {
        ok: true,
        result: { ok: true, ...receipt },
      };
    }

    return {
      ok: false,
      errorCode: "UnknownTool",
      result: { ok: false, error: "UnknownTool", detail: `Unknown tool: ${name}` },
    };
  }

  private async callCompletion(
    messages: OpenAIMessage[],
    includeTools = true,
  ): Promise<{
    model?: string;
    choices?: Array<{ message?: OpenAIMessage }>;
    usage?: ChatTurnResult["usage"];
  }> {
    const url = `${this.config.baseUrl.replace(/\/+$/, "")}/chat/completions`;
    const headers: Record<string, string> = { "content-type": "application/json" };
    if (this.config.apiKey) headers.authorization = `Bearer ${this.config.apiKey}`;
    const response = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({
        model: this.config.model,
        temperature: 0,
        messages,
        ...(includeTools ? { tools: TOOLS, tool_choice: "auto" } : {}),
      }),
      signal: AbortSignal.timeout(this.config.timeoutMs ?? 60_000),
    });
    if (!response.ok) {
      const text = await response.text().catch(() => "");
      throw new Error(`LLM endpoint returned ${response.status}: ${text.slice(0, 300)}`);
    }
    return (await response.json()) as {
      model?: string;
      choices?: Array<{ message?: OpenAIMessage }>;
      usage?: ChatTurnResult["usage"];
    };
  }
}
