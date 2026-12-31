/**
 * End-to-end test against a running server:
 *   pnpm exec tsx examples/ios/server/test.ts [http://127.0.0.1:8788]
 *
 * It replaces the registered owner while it runs and spends 20,000 points, so
 * restart the server before recording. Two optional checks use URLs that run.ts prints:
 *   RPC_URL      confirm the transaction and balance directly on Anvil
 *   PARTNER_URL  confirm that settlement is refused when the glue holds no approval
 */
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createPublicClient, http, parseEther, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import {
  hashOwnerApproval,
  signOwnerApproval,
  type OwnerApprovalEnvelope,
  type ProtocolQuote,
} from "../../../packages/protocol/dist/index.js";

const baseUrl = process.argv[2] ?? "http://127.0.0.1:8788";
const { RPC_URL, PARTNER_URL } = process.env;
// Temporary keys that exist only in this process.
const ownerKey = generatePrivateKey();
const owner = privateKeyToAccount(ownerKey).address;
const stranger = privateKeyToAccount(generatePrivateKey());

type Json = Record<string, any>;

async function call(path: string, body?: unknown, base = baseUrl, headers: Record<string, string> = {}) {
  const response = await fetch(`${base}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "content-type": "application/json", ...headers },
    ...(body !== undefined && { body: JSON.stringify(body) }),
  });
  return { status: response.status, body: (await response.json()) as Json };
}

async function ok(path: string, body?: unknown): Promise<Json> {
  const result = await call(path, body);
  assert.equal(result.status, 200, `${path}: ${JSON.stringify(result.body)}`);
  return result.body;
}

async function refused(path: string, body: unknown, status: number, error: string): Promise<void> {
  const result = await call(path, body);
  assert.deepEqual([result.status, result.body.error], [status, error], JSON.stringify(result.body));
  assert.equal(typeof result.body.message, "string");
}

async function step(name: string, run: () => Promise<void>): Promise<void> {
  await run();
  console.log(`ok - ${name}`);
}

const sign = ({ domain, message }: Json): Promise<OwnerApprovalEnvelope> =>
  signOwnerApproval({ privateKey: ownerKey, domain, message });
const requestQuote = () => ok("/demo/request", { amountIn: "20000" });
const shown = ({ pointsFormatted, ownerOkrwFormatted }: Json) => ({ pointsFormatted, ownerOkrwFormatted });

const start = await ok("/demo/state");
const pointsBefore = BigInt(start.points);
assert.ok(pointsBefore >= 40_000n, "Not enough points left; restart the server");
const unchanged = { pointsFormatted: pointsBefore.toLocaleString("en-US"), ownerOkrwFormatted: "0" };
const after = { pointsFormatted: (pointsBefore - 20_000n).toLocaleString("en-US"), ownerOkrwFormatted: "1,000" };

try {
  if (start.owner === null) {
    await step("a request before registration is refused", () =>
      refused("/demo/request", { amountIn: "20000" }, 409, "OwnerNotRegistered"));
  }

  await step("register the owner address", async () => {
    await refused("/demo/register", { owner: "0x1234" }, 400, "InvalidOwner");
    const client = RPC_URL ? createPublicClient({ transport: http(RPC_URL), cacheTime: 0 }) : undefined;
    const blockBefore = await client?.getBlockNumber();
    const registrations = await Promise.all([ok("/demo/register", { owner }), ok("/demo/register", { owner })]);
    assert.deepEqual(registrations, [{ owner }, { owner }]);
    if (client && blockBefore !== undefined) assert.equal(await client.getBlockNumber(), blockBefore + 1n);
    const state = await ok("/demo/state");
    assert.deepEqual(shown(state), unchanged);
    assert.deepEqual([state.owner, state.chainId], [owner, 31337]);
  });

  await step("request, then reject: nothing moves", async () => {
    const quote = await requestQuote();
    assert.deepEqual(
      [quote.partnerName, quote.amountInFormatted, quote.amountOutFormatted, quote.rate, quote.recipient],
      ["Example Partner", "20,000", "1,000", "20 points = 1 OKRW", owner],
    );
    const { conversionId } = quote;
    assert.deepEqual(await ok("/demo/reject", { conversionId }), { status: "rejected", conversionId, ...unchanged });
    await refused("/demo/submit", await sign(quote.approval), 409, "AlreadyRejected");
    await refused("/demo/replay", { conversionId }, 409, "NotSettled");
    assert.deepEqual(shown(await ok("/demo/state")), unchanged);
  });

  const quote = await requestQuote();
  const { conversionId } = quote;
  const signed = await sign(quote.approval);

  await step("invalid signatures and altered approvals are refused", async () => {
    const wrongKey = await stranger.sign({ hash: hashOwnerApproval(quote.approval.domain, quote.approval.message) });
    await refused("/demo/submit", { ...signed, signature: wrongKey }, 401, "InvalidSignature");
    await refused("/demo/submit", { ...signed, signature: "0x123" }, 400, "InvalidSchema");
    const altered = await sign({ ...signed, message: { ...signed.message, recipient: stranger.address } });
    await refused("/demo/submit", altered, 400, "ApprovalMismatch");
    assert.deepEqual(shown(await ok("/demo/state")), unchanged);
  });

  await step("the owner's signature settles on-chain", async () => {
    const { txHash, blockNumber, ...rest } = await ok("/demo/submit", signed);
    assert.deepEqual(rest, { status: "settled", conversionId, ...after });
    assert.match(txHash, /^0x[0-9a-f]{64}$/);
    assert.match(blockNumber, /^[1-9][0-9]*$/);
    await refused("/demo/submit", signed, 409, "AlreadySettled");
    await refused("/demo/reject", { conversionId }, 409, "AlreadySettled");
    if (RPC_URL) {
      const client = createPublicClient({ transport: http(RPC_URL) });
      const receipt = await client.getTransactionReceipt({ hash: txHash as Hex });
      assert.deepEqual(
        [receipt.status, receipt.blockNumber.toString(), receipt.to],
        ["success", blockNumber, start.contract.toLowerCase()],
      );
      assert.equal(await client.getBalance({ address: owner }), parseEther("1000"));
      console.log("ok - Anvil confirms the transaction and balance");
    }
  });

  await step("the contract refuses a replay", async () => {
    assert.deepEqual(await ok("/demo/replay", { conversionId }), {
      status: "refused",
      conversionId,
      error: "NonceAlreadyUsed",
      ...after,
    });
    assert.deepEqual(shown(await ok("/demo/state")), after);
  });

  if (PARTNER_URL) {
    await step("settlement is refused when the glue holds no approval", async () => {
      const common = { protocolVersion: "1.0", partnerId: "example-partner", direction: "outbound", userId: "user-demo", amountIn: "20000" };
      const partnerQuote = (await call("/v1/quotes", common, PARTNER_URL)).body as ProtocolQuote;
      const { quoteId, quoteHash, amountOut, expiresAt } = partnerQuote;
      const id = `0x${randomBytes(32).toString("hex")}`;
      const message = { ...signed.message, conversionId: id, quoteHash, nonce: "1", deadline: expiresAt };
      const approval = await sign({ domain: signed.domain, message });
      const result = await call(
        "/v1/conversions",
        {
          ...common,
          conversionId: id,
          quoteId,
          quoteHash,
          amountOut,
          agentId: "scripted-demo-agent",
          recipient: owner,
          approval,
          requestedAt: Math.floor(Date.now() / 1000),
        },
        PARTNER_URL,
        { "idempotency-key": id },
      );
      assert.deepEqual([result.status, result.body.code], [502, "MW3_SETTLEMENT_FAILED"], JSON.stringify(result.body));
      assert.deepEqual(shown(await ok("/demo/state")), after);
    });
  }
  console.log("All checks passed");
} finally {
  if (start.owner !== null) await call("/demo/register", { owner: start.owner });
}
