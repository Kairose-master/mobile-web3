/**
 * HTTP server combining the /demo App2App endpoints (compatible with unmodified MW3 Wallet)
 * and the /agent/* real LLM Agent endpoints.
 */
import { createServer, type IncomingMessage, type Server } from "node:http";
import { createGlue } from "../ios/server/glue.js";
import {
  MobileWeb3LlmAgent,
  type AgentLang,
  type LlmConfig,
  type PendingApprovalPayload,
  type SettlementSummary,
} from "./agent.js";
import type { AgentChain } from "./chain.js";

const MAX_BODY_BYTES = 64 * 1024;

async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new Error("Request body too large");
  if (chunks.length === 0) return {};
  const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Request body must be a JSON object");
  }
  return parsed as Record<string, unknown>;
}

function encodeWalletUrl(quote: Omit<PendingApprovalPayload, "walletUrl">): string {
  const payload = Buffer.from(
    JSON.stringify({
      conversionId: quote.conversionId,
      partnerName: quote.partnerName,
      amountIn: quote.amountIn,
      amountInFormatted: quote.amountInFormatted,
      amountOut: quote.amountOut,
      amountOutFormatted: quote.amountOutFormatted,
      rate: quote.rate,
      recipient: quote.recipient,
      deadline: quote.deadline,
      approval: quote.approval,
    } satisfies Omit<PendingApprovalPayload, "walletUrl">),
    "utf8",
  ).toString("base64url");
  return `mw3-wallet://approve?payload=${payload}`;
}

export interface AgentServerHandle {
  server: Server;
  port: number;
  baseUrl: string;
  close(): Promise<void>;
}

export async function startAgentServer(options: {
  chain: AgentChain;
  llm: LlmConfig;
  port: number;
}): Promise<AgentServerHandle> {
  const glue = await createGlue(options.chain, { trustedOwner: options.chain.trustedOwner });
  const gluePort = await new Promise<number>((resolve, reject) => {
    glue.server.once("error", reject);
    glue.server.listen(0, "127.0.0.1", () => {
      const addr = glue.server.address();
      if (!addr || typeof addr === "string") return reject(new Error("Failed to bind glue server"));
      resolve(addr.port);
    });
  });
  const glueBase = `http://127.0.0.1:${gluePort}`;
  const settlements = new Map<string, SettlementSummary>();

  async function callGlue<T>(method: string, path: string, body?: unknown): Promise<{ status: number; data: T }> {
    const res = await fetch(`${glueBase}${path}`, {
      method,
      headers: body !== undefined ? { "content-type": "application/json" } : {},
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await res.json()) as T;
    return { status: res.status, data };
  }

  const agent = new MobileWeb3LlmAgent(options.llm, {
    async getState() {
      const { data } = await callGlue<{
        points: string;
        pointsFormatted: string;
        ownerOkrwFormatted: string;
        owner: string | null;
        chainId: number;
        contract: string;
      }>("GET", "/demo/state");
      return {
        ...data,
        networkLabel: options.chain.networkLabel,
        explorerBaseUrl: options.chain.explorerBaseUrl,
      };
    },
    async requestQuote(amountPoints: number) {
      const { status, data } = await callGlue<
        Omit<PendingApprovalPayload, "walletUrl"> & { error?: string; detail?: string }
      >("POST", "/demo/request", { amountIn: String(amountPoints) });
      if (status >= 400) {
        throw new Error(data.detail || data.error || `Quote failed with status ${status}`);
      }
      return {
        ...data,
        walletUrl: encodeWalletUrl(data),
      };
    },
    async getSettlement(conversionId: string) {
      return settlements.get(conversionId.toLowerCase()) ?? null;
    },
  });

  const server = createServer(async (req, res) => {
    const method = req.method ?? "GET";
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };

    try {
      // Proxy /demo/* directly to glue so MW3 Wallet works unmodified, and record settlements.
      if (url.pathname.startsWith("/demo/")) {
        const body = method === "POST" ? await readJson(req) : undefined;
        const { status, data } = await callGlue<Record<string, unknown>>(method, url.pathname + url.search, body);
        if (
          method === "POST" &&
          url.pathname === "/demo/submit" &&
          status === 200 &&
          typeof data.conversionId === "string" &&
          typeof data.txHash === "string"
        ) {
          const explorerUrl = options.chain.explorerBaseUrl
            ? `${options.chain.explorerBaseUrl}/tx/${data.txHash}`
            : null;
          settlements.set(data.conversionId.toLowerCase(), {
            conversionId: data.conversionId,
            txHash: data.txHash,
            blockNumber: String(data.blockNumber ?? ""),
            explorerUrl,
            pointsFormatted: String(data.pointsFormatted ?? ""),
            ownerOkrwFormatted: String(data.ownerOkrwFormatted ?? ""),
          });
        }
        return send(status, data);
      }

      if (method === "GET" && url.pathname === "/agent/info") {
        const { data: state } = await callGlue<Record<string, unknown>>("GET", "/demo/state");
        return send(200, {
          ...agent.getModelInfo(),
          network: options.chain.network,
          networkLabel: options.chain.networkLabel,
          chainId: options.chain.chainId,
          contract: options.chain.contract,
          explorerBaseUrl: options.chain.explorerBaseUrl,
          testnetOnly: true,
          unaudited: true,
          state,
        });
      }

      if (method === "POST" && url.pathname === "/agent/reset") {
        const body = await readJson(req);
        const lang = body.lang === "ko" || body.lang === "en" ? (body.lang as AgentLang) : undefined;
        agent.reset(lang);
        return send(200, { ok: true });
      }

      if (method === "POST" && url.pathname === "/agent/chat") {
        const body = await readJson(req);
        if (typeof body.message !== "string" || !body.message.trim()) {
          return send(400, { error: "InvalidMessage", detail: "message must be a non-empty string" });
        }
        const lang = body.lang === "ko" || body.lang === "en" ? (body.lang as AgentLang) : undefined;
        const reset = body.reset === true;
        const turn = await agent.chat(body.message.trim(), lang, reset);
        const { data: state } = await callGlue<Record<string, unknown>>("GET", "/demo/state");
        return send(200, { ...turn, state });
      }

      if (method === "POST" && url.pathname === "/agent/settled") {
        const body = await readJson(req);
        const conversionId = typeof body.conversionId === "string" ? body.conversionId : "";
        const lang: AgentLang = body.lang === "ko" ? "ko" : "en";
        if (!conversionId) {
          return send(400, { error: "InvalidConversionId", detail: "conversionId is required" });
        }
        const prompt =
          lang === "ko"
            ? `소유자가 MW3 Wallet에서 EIP-712 서명을 승인해 전환 ${conversionId} 정산이 완료됐습니다. get_settlement_receipt 도구로 영수증을 조회해 트랜잭션 해시, 블록 번호, 변경된 잔액을 간결히 요약해 주세요.`
            : `The owner approved and signed conversion ${conversionId} in MW3 Wallet and it settled on-chain. Call get_settlement_receipt for ${conversionId} and summarize the transaction hash, block number, and updated balances concisely.`;
        const turn = await agent.chat(prompt, lang, false);
        const { data: state } = await callGlue<Record<string, unknown>>("GET", "/demo/state");
        const receipt = settlements.get(conversionId.toLowerCase()) ?? null;
        return send(200, { ...turn, receipt, state });
      }

      send(404, { error: "NotFound", detail: `Unknown route ${method} ${url.pathname}` });
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      console.error(`[llm-agent] ${method} ${url.pathname}: ${detail}`);
      send(500, { error: "InternalError", detail });
    }
  });

  const boundPort = await new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return reject(new Error("Failed to bind agent server"));
      resolve(addr.port);
    });
  });

  return {
    server,
    port: boundPort,
    baseUrl: `http://127.0.0.1:${boundPort}`,
    async close() {
      await new Promise<void>((r) => server.close(() => r()));
      glue.close();
    },
  };
}
