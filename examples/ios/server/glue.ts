/** The /demo HTTP API used by both iOS apps, on top of the reference partner server. */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { formatEther, isAddress, zeroAddress, type Address, type Hex } from "viem";
import { createInMemoryAccounts, DEMO_USER_ID } from "../../../packages/conformance/dist/index.js";
import {
  agentIdHash,
  buildApp2AppDomain,
  DIRECTION_CODE,
  hashQuote,
  PROTOCOL_VERSION,
  validateConversionRequest,
  validateOwnerApproval,
  validateQuote,
  validateReceipt,
  type ConversionRequest,
  type OwnerApprovalEnvelope,
  type ProtocolError,
  type ProtocolQuote,
  type ProtocolReceipt,
  type ValidationResult,
} from "../../../packages/protocol/dist/index.js";
import { createExamplePartnerServer } from "../../partner-server/server.js";
import type { Chain, Settled } from "./chain.js";

const INITIAL_POINTS = 200_000n;
const QUOTE_TTL_SECONDS = 600;
const MAX_BODY_BYTES = 64 * 1024;
const AGENT_ID = "scripted-demo-agent";
/** TEST-ONLY: the address of Anvil account #2. It only labels the agent and signs nothing. */
const AGENT_ADDRESS: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";

type UnsignedApproval = Omit<OwnerApprovalEnvelope, "signature">;

interface DemoRequest {
  quote: ProtocolQuote;
  approval: UnsignedApproval;
  status: "pending" | "rejected" | "settled";
  signed?: OwnerApprovalEnvelope;
}

class DemoError extends Error {
  constructor(readonly status: number, readonly code: string, message: string) {
    super(message);
  }
}

const key = (hex: string) => hex.toLowerCase();
const sameHex = (a: string, b: string) => key(a) === key(b);
const group = (digits: string) => digits.replace(/\B(?=(\d{3})+$)/g, ",");
const formatOkrw = (wei: bigint) => {
  const [whole = "0", fraction] = formatEther(wei).split(".");
  return fraction ? `${group(whole)}.${fraction}` : group(whole);
};

/** JSON with sorted keys and lowercase strings, so key order and hex case do not matter. */
const comparable = (value: unknown): string =>
  JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1)))
      : v,
  ).toLowerCase();

function assertPartnerData(result: ValidationResult, name: string): void {
  if (!result.valid) throw new Error(`Invalid ${name}: ${result.errors.join("; ")}`);
}

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) throw new DemoError(413, "BodyTooLarge", "Request body is too large");
  let body: unknown;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw new DemoError(400, "InvalidJson", "Request body is not valid JSON");
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    throw new DemoError(400, "InvalidJson", "Request body must be a JSON object");
  }
  return body as Record<string, unknown>;
}

export interface Glue {
  server: Server;
  partnerUrl: string;
  close(): void;
}

export async function createGlue(chain: Chain): Promise<Glue> {
  let owner: Address | null = null;
  const requests = new Map<string, DemoRequest>();
  /** Approvals being submitted now, by conversionId. payOut refuses to pay without one. */
  const approvals = new Map<string, OwnerApprovalEnvelope>();
  const settlements = new Map<string, Settled>();

  // The owner is looked up here instead, because the wallet registers after startup.
  const points = createInMemoryAccounts({ [DEMO_USER_ID]: { owner: zeroAddress, balance: INITIAL_POINTS } });

  const partner = createExamplePartnerServer({
    partner: {
      partnerId: "example-partner",
      displayName: "Example Partner",
      assetSymbol: "PTS",
      assetDecimals: 0,
      chainId: chain.chainId,
      verifyingContract: chain.contract,
    },
    quoteTtlSeconds: QUOTE_TTL_SECONDS,
    accounts: { ...points, getOwner: async (userId) => (userId === DEMO_USER_ID ? (owner ?? undefined) : undefined) },
    settlement: {
      async payOut(ctx) {
        const approval = approvals.get(key(ctx.conversionId));
        if (!approval) throw new Error(`Refusing to settle ${ctx.conversionId}: no owner approval was submitted`);
        const { message } = approval;
        if (
          !sameHex(message.owner, ctx.owner) ||
          !sameHex(message.recipient, ctx.recipient) ||
          BigInt(message.amountOut) !== ctx.okrwMinor
        ) {
          throw new Error(`Refusing to settle ${ctx.conversionId}: the approval does not match the conversion`);
        }
        const settled = await chain.settle(approval);
        settlements.set(key(ctx.conversionId), settled);
        return { txHash: settled.txHash };
      },
      async collect() {
        throw new Error("This demo only converts points to OKRW");
      },
    },
    onError: (error) => console.error(`[partner] ${error instanceof Error ? error.message : String(error)}`),
  });
  const partnerUrl = await partner.listen();
  const { partnerId, displayName, partnerIdHash } = partner.manifest;

  async function callPartner<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    const response = await fetch(`${partnerUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) {
      const problem = result as ProtocolError;
      // MW3_INVALID_SIGNATURE -> InvalidSignature
      const code = problem.code.slice(4).toLowerCase().replace(/(?:^|_)([a-z])/g, (_match, c: string) => c.toUpperCase());
      throw new DemoError(problem.status, code, problem.detail);
    }
    return result as T;
  }

  async function balances() {
    const [balance, okrw] = await Promise.all([
      points.getBalance(DEMO_USER_ID),
      owner ? chain.balanceOf(owner) : Promise.resolve(0n),
    ]);
    return { balance, pointsFormatted: group(balance.toString()), ownerOkrwFormatted: formatOkrw(okrw) };
  }

  async function outcome() {
    const { pointsFormatted, ownerOkrwFormatted } = await balances();
    return { pointsFormatted, ownerOkrwFormatted };
  }

  function findRequest(conversionId: unknown): DemoRequest {
    if (typeof conversionId !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(conversionId)) {
      throw new DemoError(400, "InvalidConversionId", "conversionId must be 32-byte hex");
    }
    const request = requests.get(key(conversionId));
    if (!request) throw new DemoError(404, "NotFound", "No such conversion request");
    return request;
  }

  function assertPending({ status }: DemoRequest): void {
    if (status === "settled") throw new DemoError(409, "AlreadySettled", "This conversion is already settled");
    if (status === "rejected") throw new DemoError(409, "AlreadyRejected", "The owner rejected this conversion");
  }

  async function state() {
    const { balance, ...formatted } = await balances();
    return { points: balance.toString(), ...formatted, owner, chainId: chain.chainId, contract: chain.contract };
  }

  function register(body: Record<string, unknown>) {
    const address = body.owner;
    if (typeof address !== "string" || !isAddress(address, { strict: false }) || sameHex(address, zeroAddress)) {
      throw new DemoError(400, "InvalidOwner", "owner must be a non-zero 20-byte hex address");
    }
    if (!owner || !sameHex(owner, address)) console.log(`[demo] owner registered ${address}`);
    owner = address;
    return { owner };
  }

  async function requestConversion({ amountIn }: Record<string, unknown>) {
    if (!owner) throw new DemoError(409, "OwnerNotRegistered", "Open MW3 Wallet first to register the owner");
    if (typeof amountIn !== "string" || !/^[1-9][0-9]{0,77}$/.test(amountIn)) {
      throw new DemoError(400, "InvalidAmount", "amountIn must be a positive whole number string");
    }
    if (BigInt(amountIn) > (await points.getBalance(DEMO_USER_ID))) {
      throw new DemoError(422, "InsufficientBalance", "Not enough points for this conversion");
    }
    const recipient = owner;
    const quote = await callPartner<ProtocolQuote>("/v1/quotes", {
      protocolVersion: PROTOCOL_VERSION,
      partnerId,
      direction: "outbound",
      userId: DEMO_USER_ID,
      amountIn,
    });
    assertPartnerData(validateQuote(quote), "quote");
    if (hashQuote(quote) !== quote.quoteHash) throw new Error("Quote hash does not match the quote");

    const conversionId: Hex = `0x${randomBytes(32).toString("hex")}`;
    const approval: UnsignedApproval = {
      protocolVersion: PROTOCOL_VERSION,
      scheme: "eip712",
      domain: buildApp2AppDomain({ chainId: chain.chainId, verifyingContract: chain.contract, partnerId }),
      message: {
        conversionId,
        quoteHash: quote.quoteHash,
        partnerIdHash,
        owner: recipient,
        agent: AGENT_ADDRESS,
        agentIdHash: agentIdHash(AGENT_ID),
        direction: DIRECTION_CODE.outbound,
        amountIn: quote.amountIn,
        amountOut: quote.amountOut,
        recipient,
        nonce: randomBytes(8).readBigUInt64BE().toString(),
        deadline: quote.expiresAt,
      },
    };
    requests.set(key(conversionId), { quote, approval, status: "pending" });
    const pointsPerOkrw = (BigInt(quote.rateDenominator) * 10n ** 18n) / BigInt(quote.rateNumerator);
    console.log(`[demo] quoted ${conversionId} ${amountIn} points -> ${formatOkrw(BigInt(quote.amountOut))} OKRW`);
    return {
      conversionId,
      partnerName: displayName,
      amountIn: quote.amountIn,
      amountInFormatted: group(quote.amountIn),
      amountOut: quote.amountOut,
      amountOutFormatted: formatOkrw(BigInt(quote.amountOut)),
      rate: `${pointsPerOkrw} points = 1 OKRW`,
      recipient,
      deadline: quote.expiresAt,
      approval,
    };
  }

  async function submit(body: Record<string, unknown>) {
    const schema = validateOwnerApproval(body);
    if (!schema.valid) throw new DemoError(400, "InvalidSchema", schema.errors.join("; "));
    const signed = body as unknown as OwnerApprovalEnvelope;
    const { conversionId } = signed.message;
    const request = findRequest(conversionId);
    assertPending(request);
    const { signature: _signature, ...unsigned } = signed;
    if (comparable(unsigned) !== comparable(request.approval)) {
      throw new DemoError(400, "ApprovalMismatch", "The approval differs from the request that was sent to the owner");
    }

    const { quote } = request;
    const conversion: ConversionRequest = {
      protocolVersion: PROTOCOL_VERSION,
      conversionId,
      partnerId,
      quoteId: quote.quoteId,
      quoteHash: quote.quoteHash,
      direction: quote.direction,
      userId: quote.userId,
      agentId: AGENT_ID,
      amountIn: quote.amountIn,
      amountOut: quote.amountOut,
      recipient: signed.message.recipient,
      approval: signed,
      requestedAt: Math.floor(Date.now() / 1000),
    };
    assertPartnerData(validateConversionRequest(conversion), "conversion request");

    const id = key(conversionId);
    approvals.set(id, signed);
    let receipt: ProtocolReceipt;
    try {
      receipt = await callPartner<ProtocolReceipt>("/v1/conversions", conversion, { "idempotency-key": id });
    } finally {
      approvals.delete(id);
    }
    assertPartnerData(validateReceipt(receipt), "receipt");
    const settled = settlements.get(id);
    if (receipt.state !== "SETTLED" || !settled || receipt.settlementTxHash !== settled.txHash) {
      throw new Error(`Partner returned state ${receipt.state} without a matching settlement`);
    }
    request.status = "settled";
    request.signed = signed;
    console.log(`[demo] settled ${conversionId} tx=${settled.txHash} block=${settled.blockNumber}`);
    return {
      status: "settled",
      conversionId,
      txHash: settled.txHash,
      blockNumber: settled.blockNumber.toString(),
      ...(await outcome()),
    };
  }

  /** The partner server only learns of a conversion once it is approved, so nothing needs canceling there. */
  async function reject(body: Record<string, unknown>) {
    const request = findRequest(body.conversionId);
    if (request.status !== "rejected") assertPending(request);
    request.status = "rejected";
    const { conversionId } = request.approval.message;
    console.log(`[demo] rejected ${conversionId}`);
    return { status: "rejected", conversionId, ...(await outcome()) };
  }

  async function replay(body: Record<string, unknown>) {
    const { signed } = findRequest(body.conversionId);
    if (!signed) throw new DemoError(409, "NotSettled", "Only a settled conversion can be replayed");
    const { conversionId } = signed.message;
    const { error, txHash } = await chain.replay(signed);
    if (error === null) {
      console.error(`[demo] REPLAY SUCCEEDED ${conversionId} tx=${txHash}`);
      throw new DemoError(500, "ReplaySucceeded", "The contract accepted the same approval twice");
    }
    console.log(`[demo] replay refused ${conversionId} error=${error} reverted-tx=${txHash}`);
    return { status: "refused", conversionId, error, ...(await outcome()) };
  }

  const posts: Record<string, (body: Record<string, unknown>) => unknown> = {
    "/demo/register": register,
    "/demo/request": requestConversion,
    "/demo/submit": submit,
    "/demo/reject": reject,
    "/demo/replay": replay,
  };
  // One change at a time, so a reject cannot race a submit.
  let queue: Promise<unknown> = Promise.resolve();

  async function route(req: IncomingMessage): Promise<unknown> {
    const path = (req.url ?? "/").split("?")[0]!;
    if (req.method === "GET" && path === "/demo/state") return state();
    const handler = req.method === "POST" && Object.hasOwn(posts, path) ? posts[path] : undefined;
    if (!handler) throw new DemoError(404, "NotFound", "No such endpoint");
    const body = await readBody(req);
    const result = queue.then(() => handler(body));
    queue = result.catch(() => undefined);
    return result;
  }

  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    route(req).then(
      (body) => send(200, body),
      (error: unknown) => {
        const known = error instanceof DemoError;
        const message = error instanceof Error ? error.message : String(error);
        const code = known ? error.code : "InternalError";
        console.error(`[demo] ${req.method} ${req.url} failed: ${code}: ${message}`);
        send(known ? error.status : 500, { error: code, message: known ? message : "Unexpected server error" });
      },
    );
  });

  return {
    server,
    partnerUrl,
    close() {
      for (const s of [server, partner.server]) {
        s.close();
        s.closeAllConnections();
      }
    },
  };
}
