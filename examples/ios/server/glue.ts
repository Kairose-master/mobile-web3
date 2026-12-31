/** The /demo HTTP API used by both iOS apps, on top of the reference partner server. */
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type Server } from "node:http";
import { isDeepStrictEqual } from "node:util";
import { formatEther, isAddress, keccak256, toHex, zeroAddress, type Address, type Hex } from "viem";
import { createInMemoryAccounts, DEMO_USER_ID } from "../../../packages/conformance/dist/index.js";
import {
  agentIdHash,
  buildApp2AppDomain,
  createProtocolError,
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
const DEMO_ACCOUNT_ID_HASH = keccak256(toHex(DEMO_USER_ID));
/** TEST-ONLY: the address of Anvil account #2. It only labels the agent and signs nothing. */
const AGENT_ADDRESS: Address = "0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC";

type UnsignedApproval = Omit<OwnerApprovalEnvelope, "signature">;

interface DemoRequest {
  quote: ProtocolQuote;
  approval: UnsignedApproval;
  status: "pending" | "rejected" | "settled";
  signed?: OwnerApprovalEnvelope;
  requestedAt: number;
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

export async function createGlue(chain: Chain, { meshkit = false, trustedOwner }: { meshkit?: boolean; trustedOwner?: Address } = {}): Promise<Glue> {
  let owner: Address | null = null;
  const requests = new Map<string, DemoRequest>();
  const meshQuotes = new Map<string, ProtocolQuote>();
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

  async function partnerPost(path: string, body: unknown, headers: Record<string, string> = {}) {
    const response = await fetch(`${partnerUrl}${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
    });
    return { status: response.status, result: await response.json() };
  }

  async function callPartner<T>(path: string, body: unknown, headers: Record<string, string> = {}): Promise<T> {
    const { status, result } = await partnerPost(path, body, headers);
    if (status >= 400) throw partnerError(result as ProtocolError);
    return result as T;
  }

  function partnerError(problem: ProtocolError) {
    // MW3_INVALID_SIGNATURE -> InvalidSignature
    const code = problem.code.slice(4).toLowerCase().replace(/(?:^|_)([a-z])/g, (_match, c: string) => c.toUpperCase());
    return new DemoError(problem.status, code, problem.detail);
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

  async function register(body: Record<string, unknown>) {
    const address = body.owner;
    if (typeof address !== "string" || !isAddress(address, { strict: false }) || sameHex(address, zeroAddress)) {
      throw new DemoError(400, "InvalidOwner", "owner must be a non-zero 20-byte hex address");
    }
    // Only the isolated Anvil demo accepts a wallet selected by the local caller.
    if (trustedOwner && !sameHex(trustedOwner, address)) {
      throw new DemoError(403, "OwnerNotAllowed", "owner does not match the configured demo wallet");
    }
    await chain.registerOwner(partnerIdHash, address, DEMO_ACCOUNT_ID_HASH);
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
    return walletQuote(quote, recipient);
  }

  function walletQuote(quote: ProtocolQuote, recipient: Address) {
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
    requests.set(key(conversionId), { quote, approval, status: "pending", requestedAt: Math.floor(Date.now() / 1000) });
    const pointsPerOkrw = (BigInt(quote.rateDenominator) * 10n ** 18n) / BigInt(quote.rateNumerator);
    console.log(`[demo] quoted ${conversionId} ${quote.amountIn} points -> ${formatOkrw(BigInt(quote.amountOut))} OKRW`);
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

  function parseApproval(body: unknown): OwnerApprovalEnvelope {
    const schema = validateOwnerApproval(body);
    if (!schema.valid) throw new DemoError(400, "InvalidSchema", schema.errors.join("; "));
    return body as OwnerApprovalEnvelope;
  }

  function assertApprovalMatches(signed: OwnerApprovalEnvelope, request: DemoRequest) {
    const { signature: _signature, ...unsigned } = signed;
    if (comparable(unsigned) !== comparable(request.approval)) {
      throw new DemoError(400, "ApprovalMismatch", "The approval differs from the request that was sent to the owner");
    }

  }

  function conversionTemplate({ quote, approval }: DemoRequest, requestedAt: number): Omit<ConversionRequest, "approval"> {
    return {
      protocolVersion: PROTOCOL_VERSION,
      conversionId: approval.message.conversionId,
      partnerId,
      quoteId: quote.quoteId,
      quoteHash: quote.quoteHash,
      direction: quote.direction,
      userId: quote.userId,
      agentId: AGENT_ID,
      amountIn: quote.amountIn,
      amountOut: quote.amountOut,
      recipient: approval.message.recipient,
      requestedAt,
    };
  }

  async function submit(body: Record<string, unknown>) {
    const signed = parseApproval(body);
    const request = findRequest(signed.message.conversionId);
    assertPending(request);
    assertApprovalMatches(signed, request);
    const conversion = { ...conversionTemplate(request, Math.floor(Date.now() / 1000)), approval: signed };
    assertPartnerData(validateConversionRequest(conversion), "conversion request");
    const result = await forwardConversion(conversion, request);
    if (result.status >= 400) throw partnerError(result.result as ProtocolError);
    return settlementOutcome(request);
  }

  async function forwardConversion(conversion: ConversionRequest, request: DemoRequest) {
    const { approval, conversionId } = conversion;
    const id = key(conversionId);
    approvals.set(id, approval);
    try {
      const response = await partnerPost("/v1/conversions", conversion, { "idempotency-key": id });
      if (response.status < 400) recordSettlement(request, approval, response.result);
      return response;
    } finally {
      approvals.delete(id);
    }
  }

  function recordSettlement(request: DemoRequest, signed: OwnerApprovalEnvelope, body: unknown) {
    assertPartnerData(validateReceipt(body), "receipt");
    const receipt = body as ProtocolReceipt;
    const { conversionId } = signed.message;
    const settled = settlements.get(key(conversionId));
    if (receipt.state !== "SETTLED" || !settled || receipt.settlementTxHash !== settled.txHash) {
      throw new Error(`Partner returned state ${receipt.state} without a matching settlement`);
    }
    if (request.status === "settled") return;
    request.status = "settled";
    request.signed = signed;
    console.log(`[demo] settled ${conversionId} tx=${settled.txHash} block=${settled.blockNumber}`);
  }

  async function settlementOutcome(request: DemoRequest) {
    const { conversionId } = request.approval.message;
    const settled = settlements.get(key(conversionId));
    if (request.status !== "settled" || !settled) throw new DemoError(409, "NotSettled", "Conversion has not settled");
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
    "/demo/reject": reject,
    ...(meshkit ? {
      "/demo/mesh/approval": meshWalletQuote,
      "/demo/mesh/template": ({ conversionId }) => {
        const request = findRequest(conversionId);
        return conversionTemplate(request, request.requestedAt);
      },
      "/demo/mesh/settlement": ({ conversionId }) => settlementOutcome(findRequest(conversionId)),
    } : { "/demo/request": requestConversion, "/demo/submit": submit, "/demo/replay": replay }),
  };
  // One change at a time, so a reject cannot race a submit.
  let queue: Promise<unknown> = Promise.resolve();

  function serialized<T>(handler: () => T) {
    const result = queue.then(handler);
    queue = result.catch(() => undefined);
    return result;
  }

  async function meshWalletQuote({ quote }: Record<string, unknown>) {
    const id = (quote as { quoteId?: unknown } | undefined)?.quoteId;
    const issued = typeof id === "string" ? meshQuotes.get(id) : undefined;
    if (!issued || !isDeepStrictEqual(issued, quote)) throw new DemoError(400, "InvalidQuote", "Expected a quote issued through MeshKit");
    if (!owner) throw new DemoError(409, "OwnerNotRegistered", "Open MW3 Wallet first to register the owner");
    meshQuotes.delete(issued.quoteId);
    return walletQuote(issued, owner);
  }

  // Loopback-only App2App v1 ingress for the existing MeshKit adapter. Keep the
  // reference partner's responses (including its signed settlement receipt) intact.
  async function meshPartner(req: IncomingMessage, path: string): Promise<{ status: number; result: unknown }> {
    try {
      if (req.method === "GET" && (path === "/v1/manifest" || /^\/v1\/conversions\/0x[\da-fA-F]{64}$/.test(path))) {
        const response = await fetch(`${partnerUrl}${path}`);
        return { status: response.status, result: await response.json() };
      }
      if (req.method !== "POST") throw new DemoError(404, "NotFound", "No such endpoint");
      const body = await readBody(req);
      if (path === "/v1/quotes") return await serialized(async () => {
        if (!owner || body.direction !== "outbound" || body.userId !== DEMO_USER_ID) {
          throw new DemoError(400, "InvalidQuote", "Expected a registered wallet and an outbound demo quote");
        }
        const response = await partnerPost(path, body);
        if (response.status === 201) {
          const quote = response.result as ProtocolQuote;
          if (BigInt(quote.amountIn) > (await points.getBalance(DEMO_USER_ID))) {
            throw new DemoError(422, "InsufficientBalance", "Not enough points for this conversion");
          }
          meshQuotes.set(quote.quoteId, quote);
          console.log(`[meshkit-demo] quote ${quote.quoteId}`);
        }
        return response;
      });
      if (path === "/v1/conversions") return await serialized(async () => {
        const schema = validateConversionRequest(body);
        if (!schema.valid) throw new DemoError(400, "InvalidSchema", schema.errors.join("; "));
        const conversion = body as unknown as ConversionRequest;
        const request = findRequest(conversion.conversionId);
        const signed = parseApproval(conversion.approval);
        assertApprovalMatches(signed, request);
        const { approval: _approval, ...template } = conversion;
        if (!isDeepStrictEqual(template, conversionTemplate(request, request.requestedAt))) {
          throw new DemoError(400, "ConversionMismatch", "Conversion differs from the wallet request");
        }
        const id = key(conversion.conversionId);
        const idempotency = req.headers["idempotency-key"];
        if (idempotency === `replay-${id}`) {
          if (!request.signed || !isDeepStrictEqual(signed, request.signed)) {
            throw new DemoError(409, "NotSettled", "Replay requires the exact settled owner approval");
          }
          const { error } = await replay({ conversionId: id });
          if (error !== "NonceAlreadyUsed") throw new Error(`Unexpected contract replay refusal: ${error}`);
          const result = createProtocolError("MW3_NONCE_REPLAY", error);
          return { status: result.status, result };
        }
        if (idempotency !== id) throw new DemoError(400, "InvalidIdempotencyKey", "Expected the conversion ID");
        if (request.status !== "settled") assertPending(request);
        const response = await forwardConversion(conversion, request);
        if (request.status === "settled") console.log(`[meshkit-demo] conversion ${id}`);
        return response;
      });
      throw new DemoError(404, "NotFound", "No such endpoint");
    } catch (error) {
      if (!(error instanceof DemoError) || error.status >= 500) throw error;
      const result = createProtocolError("MW3_INVALID_SCHEMA", error.message);
      return { status: result.status, result };
    }
  }

  async function route(req: IncomingMessage): Promise<{ status: number; result: unknown }> {
    const path = (req.url ?? "/").split("?")[0]!;
    if (meshkit && path.startsWith("/v1/")) return meshPartner(req, path);
    if (req.method === "GET" && path === "/demo/state") return { status: 200, result: await state() };
    const handler = req.method === "POST" && Object.hasOwn(posts, path) ? posts[path] : undefined;
    if (!handler) throw new DemoError(404, "NotFound", "No such endpoint");
    const body = await readBody(req);
    return { status: 200, result: await serialized(() => handler(body)) };
  }

  const server = createServer((req, res) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };
    route(req).then(
      ({ status, result }) => send(status, result),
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
