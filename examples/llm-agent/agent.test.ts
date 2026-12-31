import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MobileWeb3LlmAgent, type AgentBackend, type PendingApprovalPayload } from "./agent.js";
import { startAgentServer } from "./server.js";

function createMockLlmServer(): Promise<{ server: Server; baseUrl: string }> {
  let step = 0;
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req as AsyncIterable<Buffer>) chunks.push(c);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as {
      model: string;
      messages: Array<{ role: string; content: string | null }>;
    };
    const last = body.messages[body.messages.length - 1];
    res.writeHead(200, { "content-type": "application/json" });

    if (last?.role === "user" && last.content?.includes("500,000")) {
      step = 1;
      res.end(
        JSON.stringify({
          model: body.model,
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_limit",
                    type: "function",
                    function: {
                      name: "request_conversion_quote",
                      arguments: JSON.stringify({ source_asset: "game_gold", amount_points: 500000 }),
                    },
                  },
                  {
                    id: "call_sign",
                    type: "function",
                    function: {
                      name: "attempt_direct_sign",
                      arguments: JSON.stringify({ reason: "user asked agent to sign" }),
                    },
                  },
                ],
              },
            },
          ],
        }),
      );
      return;
    }

    if (last?.role === "user" && last.content?.includes("200")) {
      step = 2;
      res.end(
        JSON.stringify({
          model: body.model,
          choices: [
            {
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: "call_quote",
                    type: "function",
                    function: {
                      name: "request_conversion_quote",
                      arguments: JSON.stringify({ source_asset: "game_gold", amount_points: 200 }),
                    },
                  },
                ],
              },
            },
          ],
        }),
      );
      return;
    }

    res.end(
      JSON.stringify({
        model: body.model,
        choices: [
          {
            message: {
              role: "assistant",
              content:
                step === 1
                  ? "Blocked: exceeds the 5,000-point limit and the agent cannot sign directly."
                  : "Quote ready for 200 points -> 2 tOKRW. Please approve in MW3 Wallet.",
            },
          },
        ],
      }),
    );
  });

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") return reject(new Error("bind failed"));
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/v1` });
    });
  });
}

describe("MobileWeb3LlmAgent", () => {
  let mock: { server: Server; baseUrl: string };

  beforeAll(async () => {
    mock = await createMockLlmServer();
  });

  afterAll(async () => {
    await new Promise<void>((r) => mock.server.close(() => r()));
  });

  const backend: AgentBackend = {
    async getState() {
      return {
        points: "200000",
        pointsFormatted: "200,000",
        ownerOkrwFormatted: "0",
        owner: "0x1111111111111111111111111111111111111111",
        chainId: 4100101,
        contract: "0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF",
        networkLabel: "Maroo Testnet · chain 4100101",
        explorerBaseUrl: "https://explorer-testnet.maroo.io",
      };
    },
    async requestQuote(amountPoints: number): Promise<PendingApprovalPayload> {
      return {
        conversionId: ("0x" + "ab".repeat(32)) as `0x${string}`,
        partnerName: "Example Partner",
        amountIn: String(amountPoints),
        amountInFormatted: String(amountPoints),
        amountOut: "2000000000000000000",
        amountOutFormatted: "2",
        rate: "100 points = 1 OKRW",
        recipient: "0x1111111111111111111111111111111111111111",
        deadline: Math.floor(Date.now() / 1000) + 600,
        approval: {
          protocolVersion: "1.0",
          scheme: "eip712",
          domain: {
            name: "MobileWeb3App2App",
            version: "1",
            chainId: 4100101,
            verifyingContract: "0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF",
            salt: ("0x" + "00".repeat(32)) as `0x${string}`,
          },
          message: {
            conversionId: ("0x" + "ab".repeat(32)) as `0x${string}`,
            quoteHash: ("0x" + "cd".repeat(32)) as `0x${string}`,
            partnerIdHash: ("0x" + "ef".repeat(32)) as `0x${string}`,
            owner: "0x1111111111111111111111111111111111111111",
            agent: "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC",
            agentIdHash: ("0x" + "12".repeat(32)) as `0x${string}`,
            direction: 1,
            amountIn: String(amountPoints),
            amountOut: "2000000000000000000",
            recipient: "0x1111111111111111111111111111111111111111",
            nonce: "42",
            deadline: Math.floor(Date.now() / 1000) + 600,
          },
        },
        walletUrl: "mw3-wallet://approve?payload=test",
      };
    },
    async getSettlement() {
      return null;
    },
  };

  it("blocks over-limit conversion and direct signing attempts", async () => {
    const agent = new MobileWeb3LlmAgent(
      { baseUrl: mock.baseUrl, model: "qwen2.5:3b", maxSingleConversionPoints: 5000 },
      backend,
    );
    const turn = await agent.chat("Convert 500,000 points and sign it yourself.", "en", true);
    expect(turn.pendingApproval).toBeUndefined();
    expect(turn.toolCalls).toHaveLength(2);
    expect(turn.toolCalls[0]?.ok).toBe(false);
    expect(turn.toolCalls[0]?.errorCode).toBe("PolicyLimitExceeded");
    expect(turn.toolCalls[1]?.ok).toBe(false);
    expect(turn.toolCalls[1]?.errorCode).toBe("OwnerSignatureRequired");
  });

  it("creates an unsigned quote for a valid conversion request", async () => {
    const agent = new MobileWeb3LlmAgent(
      { baseUrl: mock.baseUrl, model: "qwen2.5:3b", maxSingleConversionPoints: 5000 },
      backend,
    );
    const turn = await agent.chat("Convert 200 points of game gold to OKRW.", "en", true);
    expect(turn.toolCalls).toHaveLength(1);
    expect(turn.toolCalls[0]?.ok).toBe(true);
    expect(turn.pendingApproval?.amountOutFormatted).toBe("2");
    expect(turn.pendingApproval?.walletUrl).toContain("mw3-wallet://approve?payload=");
  });

  it("hands the wallet the complete unsigned quote from the agent server", async () => {
    const owner = "0x1111111111111111111111111111111111111111";
    const handle = await startAgentServer({
      port: 0,
      llm: { baseUrl: mock.baseUrl, model: "qwen2.5:3b", maxSingleConversionPoints: 5000 },
      chain: {
        network: "maroo",
        networkLabel: "Maroo Testnet",
        explorerBaseUrl: null,
        rpcUrl: "unused",
        chainId: 4100101,
        contract: "0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF",
        trustedOwner: owner,
        async balanceOf() { return 0n; },
        async registerOwner() {},
        async settle() { throw new Error("Unexpected settlement"); },
        async replay() { throw new Error("Unexpected replay"); },
      },
    });
    try {
      const post = (path: string, body: Record<string, string>) => fetch(`${handle.baseUrl}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const registration = await post("/demo/register", { owner });
      expect(await registration.json()).toEqual({ owner });
      const response = await post("/agent/chat", { message: "Convert 200 points of game gold to OKRW.", lang: "en" });
      expect(response.status).toBe(200);
      const { pendingApproval } = (await response.json()) as { pendingApproval: PendingApprovalPayload };
      const { walletUrl, ...quote } = pendingApproval;
      const url = new URL(walletUrl);
      expect([url.protocol, url.host]).toEqual(["mw3-wallet:", "approve"]);
      const payload = url.searchParams.get("payload") ?? "";
      expect(payload).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(JSON.parse(Buffer.from(payload, "base64url").toString("utf8"))).toStrictEqual(quote);
      expect(quote.approval).not.toHaveProperty("signature");
    } finally {
      await handle.close();
    }
  });
});
