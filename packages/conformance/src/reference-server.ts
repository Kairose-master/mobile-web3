import { generateKeyPairSync, randomUUID, type KeyObject } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import {
  assertValidTransition,
  agentIdHash,
  createProtocolError,
  hashQuote,
  isValidTransition,
  MandateTracker,
  partnerIdHash,
  PROTOCOL_VERSION,
  ProtocolException,
  signWebhook,
  validateConversionRequest,
  validateDelegationMandate,
  validatePartnerManifest,
  validateRevocation,
  verifyDelegationMandate,
  verifyOwnerApproval,
  verifyRevocation,
  type ConversionDirection,
  type ConversionRequest,
  type ConversionState,
  type DelegationMandateEnvelope,
  type PartnerManifest,
  type ProtocolQuote,
  type ProtocolReceipt,
  type RevocationEnvelope,
  type ValidationResult,
  type VerificationResult,
  type WebhookEvent,
  type WebhookEventType,
} from "@mobile-web3/protocol";
import type { Address, Hex } from "viem";
import { canonicalize, ed25519PublicKeyHex, signReceipt } from "./receipts.js";
import { DEMO_USER_ID, TEST_ONLY_OWNER } from "./signing.js";

const MAX_BODY_BYTES = 64 * 1024;
const MAX_UINT256 = 2n ** 256n - 1n;
const ONE_OKRW = 10n ** 18n;
const DEMO_POINTS_PER_OKRW = 10n;

// ---------------------------------------------------------------------------
// Extension points
// ---------------------------------------------------------------------------

/**
 * Your users and their app points. Each operationId names one balance change:
 * repeating a call with the same ID must not move points twice.
 */
export interface AccountStore {
  /** The wallet linked to this user, or undefined if the user does not exist. */
  getOwner(userId: string): Promise<Address | undefined>;
  getBalance(userId: string): Promise<bigint>;
  /** Check and debit atomically. Return false, changing nothing, if the balance is too low. */
  debit(userId: string, points: bigint, operationId: string): Promise<boolean>;
  credit(userId: string, points: bigint, operationId: string): Promise<void>;
}

export interface QuoteInput {
  userId: string;
  direction: ConversionDirection;
  /** Minor units of the source asset. */
  amountIn: bigint;
}

export interface QuotePrice {
  amountOut: bigint;
  rateNumerator: bigint;
  rateDenominator: bigint;
}

export interface SettlementContext {
  conversionId: Hex;
  direction: ConversionDirection;
  userId: string;
  owner: Address;
  recipient: Address;
  okrwMinor: bigint;
}

export interface SettlementResult {
  txHash?: Hex;
}

/**
 * Moves OKRW. Throw only when you know no OKRW moved: the server then returns the
 * points. If a transfer's outcome is unknown, resolve it before returning.
 */
export interface SettlementHooks {
  /** Pay OKRW to the recipient: outbound settlement, or the refund of an inbound one. */
  payOut(ctx: SettlementContext): Promise<SettlementResult>;
  /** Take OKRW from the owner: inbound escrow, or the reversal of an outbound one. */
  collect(ctx: SettlementContext): Promise<SettlementResult>;
}

export interface PartnerSigningKey {
  kid: string;
  /** Ed25519 private key. */
  privateKey: KeyObject;
  status: "active" | "rotating";
  validFrom: number;
}

export interface PartnerIdentity {
  partnerId: string;
  displayName: string;
  assetSymbol: string;
  assetDecimals: number;
  chainId: number;
  verifyingContract: Address;
}

export interface PartnerServerOptions {
  partner?: Partial<PartnerIdentity>;
  /** Receipt keys; the first active key signs. Ephemeral keys are generated if omitted. */
  keys?: PartnerSigningKey[];
  accounts?: AccountStore;
  priceQuote?: (input: QuoteInput) => QuotePrice | Promise<QuotePrice>;
  settlement?: SettlementHooks;
  quoteTtlSeconds?: number;
  /** False leaves conversions APPROVED until you call settle(conversionId). Default true. */
  autoSettle?: boolean;
  webhook?: { url: string; secret: string };
  /** Protocol v1 does not define caller authentication. Return false to reject with 403. */
  authorize?: (req: IncomingMessage) => boolean | Promise<boolean>;
  /** Receives unexpected errors and failed webhook deliveries. */
  onError?: (error: unknown) => void;
  /** Unix seconds. Override for deterministic tests. */
  now?: () => number;
  createQuoteId?: () => string;
}

export interface PartnerServer {
  readonly server: Server;
  readonly manifest: PartnerManifest;
  /** Resolves with the base URL. Defaults to a free port on loopback. */
  listen(port?: number, host?: string): Promise<string>;
  /** Settles an APPROVED conversion when autoSettle is false. */
  settle(conversionId: Hex): Promise<ProtocolReceipt>;
  /** Stops accepting requests and waits for pending webhook deliveries. */
  close(): Promise<void>;
}

// ---------------------------------------------------------------------------
// In-memory defaults. Local demos and tests only.
// ---------------------------------------------------------------------------

/** Chain 31337 and the address of the first contract deployed by Anvil account #0. */
export const DEMO_PARTNER: PartnerIdentity = {
  partnerId: "starlight-quest",
  displayName: "Starlight Quest (reference partner)",
  assetSymbol: "STAR",
  assetDecimals: 0,
  chainId: 31337,
  verifyingContract: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
};

export function createInMemoryAccounts(users: Record<string, { owner: Address; balance: bigint }>): AccountStore {
  const accounts = new Map(Object.entries(users).map(([id, user]) => [id, { ...user }]));
  const applied = new Set<string>();
  const get = (userId: string) => {
    const account = accounts.get(userId);
    if (!account) throw new ProtocolException("MW3_NOT_FOUND", "User not found");
    return account;
  };
  return {
    getOwner: async (userId) => accounts.get(userId)?.owner,
    getBalance: async (userId) => get(userId).balance,
    debit: async (userId, points, operationId) => {
      const account = get(userId);
      if (applied.has(operationId)) return true;
      if (account.balance < points) return false;
      account.balance -= points;
      applied.add(operationId);
      return true;
    },
    credit: async (userId, points, operationId) => {
      const account = get(userId);
      if (applied.has(operationId)) return;
      account.balance += points;
      applied.add(operationId);
    },
  };
}

/** 10 points = 1 OKRW in both directions, rounded down. */
export function priceAtDemoRate({ direction, amountIn }: QuoteInput): QuotePrice {
  const [rateNumerator, rateDenominator] =
    direction === "outbound" ? [ONE_OKRW, DEMO_POINTS_PER_OKRW] : [DEMO_POINTS_PER_OKRW, ONE_OKRW];
  return { amountOut: (amountIn * rateNumerator) / rateDenominator, rateNumerator, rateDenominator };
}

/** Moves nothing and reports no transaction hash. */
export const simulatedSettlement: SettlementHooks = {
  payOut: async () => ({}),
  collect: async () => ({}),
};

// ---------------------------------------------------------------------------
// Server
// ---------------------------------------------------------------------------

interface Conversion {
  request: ConversionRequest;
  receiptId: string;
  state: ConversionState;
  createdAt: number;
  updatedAt: number;
  txHash?: Hex;
  /** Set while settlement runs, so it cannot start twice or race a cancel. */
  settling: boolean;
}

interface Reply {
  status: number;
  body: unknown;
}

interface IdempotencyEntry {
  fingerprint: string;
  result: Promise<Reply>;
}

const fail = (...args: ConstructorParameters<typeof ProtocolException>): never => {
  throw new ProtocolException(...args);
};
const lower = (hex: string): string => hex.toLowerCase();
const sameHex = (a: string, b: string): boolean => lower(a) === lower(b);

function assertSchema(result: ValidationResult): void {
  if (!result.valid) fail("MW3_INVALID_SCHEMA", result.errors.join("; "));
}

function assertVerified(result: VerificationResult): void {
  if (!result.valid) fail(result.code, result.error);
}

function assertMatches(checks: Record<string, boolean>, subject: string): void {
  const mismatched = Object.keys(checks).filter((field) => !checks[field]);
  if (mismatched.length > 0) fail("MW3_INVALID_SCHEMA", `${subject} does not match: ${mismatched.join(", ")}`);
}

function parseQuoteRequest(body: unknown): QuoteInput & { partnerId: string } {
  const isObject = typeof body === "object" && body !== null && !Array.isArray(body);
  const b = (isObject ? body : {}) as Record<string, unknown>;
  const isId = (v: unknown): v is string => typeof v === "string" && v.length >= 1 && v.length <= 256;
  const { protocolVersion, partnerId, direction, userId, amountIn, ...extra } = b;
  if (
    protocolVersion !== PROTOCOL_VERSION ||
    !isId(partnerId) ||
    !isId(userId) ||
    (direction !== "outbound" && direction !== "inbound") ||
    typeof amountIn !== "string" ||
    !/^[0-9]{1,78}$/.test(amountIn) ||
    BigInt(amountIn) === 0n ||
    Object.keys(extra).length > 0
  ) {
    return fail("MW3_INVALID_SCHEMA", "Body must be a QuoteRequest with a positive amountIn");
  }
  return { partnerId, direction, userId, amountIn: BigInt(amountIn) };
}

function assertActionBody(body: unknown): void {
  if (body === undefined) return;
  const valid =
    typeof body === "object" &&
    body !== null &&
    !Array.isArray(body) &&
    Object.entries(body).every(([k, v]) => k === "reason" && typeof v === "string" && v.length <= 1024);
  if (!valid) fail("MW3_INVALID_SCHEMA", "Body may only contain a reason of up to 1024 characters");
}

async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req as AsyncIterable<Buffer>) {
    size += chunk.length;
    // Keep draining so the client can read the error, but stop storing.
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  if (size > MAX_BODY_BYTES) fail("MW3_INVALID_SCHEMA", `Body exceeds ${MAX_BODY_BYTES} bytes`);
  if (size === 0) return undefined;
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    return fail("MW3_INVALID_SCHEMA", "Body is not valid JSON");
  }
}

function generateKeys(now: number): PartnerSigningKey[] {
  const create = (kid: string, status: "active" | "rotating"): PartnerSigningKey => ({
    kid,
    status,
    privateKey: generateKeyPairSync("ed25519").privateKey,
    validFrom: now,
  });
  return [create("receipt-key-1", "active"), create("receipt-key-2", "rotating")];
}

/**
 * Partner HTTP API v1 on node:http. State is in memory and there is no caller
 * authentication by default, so do not deploy it as is.
 */
export function createPartnerServer(options: PartnerServerOptions = {}): PartnerServer {
  const partner: PartnerIdentity = { ...DEMO_PARTNER, ...options.partner };
  const {
    accounts = createInMemoryAccounts({ [DEMO_USER_ID]: { owner: TEST_ONLY_OWNER.address, balance: 1_000_000n } }),
    priceQuote = priceAtDemoRate,
    settlement = simulatedSettlement,
    quoteTtlSeconds = 300,
    autoSettle = true,
    webhook,
    authorize = () => true,
    onError = (error) => console.error(error),
    now = () => Math.floor(Date.now() / 1000),
    createQuoteId = () => `quote_${randomUUID()}`,
  } = options;
  const keys = options.keys ?? generateKeys(now());
  const signer = keys.find((key) => key.status === "active");
  if (!signer) throw new TypeError("At least one active signing key is required");

  const manifest: PartnerManifest = {
    protocolVersion: PROTOCOL_VERSION,
    ...partner,
    okrwDecimals: 18,
    partnerIdHash: partnerIdHash(partner.partnerId),
    keys: keys.map(({ kid, privateKey, status, validFrom }) => ({
      kid,
      algorithm: "Ed25519",
      publicKey: ed25519PublicKeyHex(privateKey),
      status,
      validFrom,
    })),
    capabilities: ["convert.outbound", "convert.inbound", "mandates", "revocations", "reversals"],
    conformanceLevel: 2,
  };
  const manifestResult = validatePartnerManifest(manifest);
  if (!manifestResult.valid) throw new TypeError(`Invalid partner configuration: ${manifestResult.errors.join("; ")}`);

  // A production server keeps all of this in a database, under unique constraints.
  const quotes = new Map<string, { quote: ProtocolQuote; used: boolean }>();
  const conversions = new Map<string, Conversion>();
  const receiptIndex = new Map<string, Conversion>();
  const idempotency = new Map<string, IdempotencyEntry>();
  const approvalNonces = new Set<string>();
  const authorizationNonces = new Map<string, string>();
  const revokedApprovals = new Set<string>();
  const mandateOwners = new Map<string, Address>();
  const mandates = new MandateTracker();
  let webhookQueue: Promise<void> = Promise.resolve();

  const verifyOptions = () => ({
    chainId: partner.chainId,
    verifyingContract: partner.verifyingContract,
    partnerId: partner.partnerId,
    nowSec: now(),
  });

  // --- Webhooks -------------------------------------------------------------

  /** One attempt per event, in order. Production senders should persist and retry. */
  function emit(eventType: WebhookEventType, data: Record<string, unknown>): void {
    if (!webhook) return;
    const { url, secret } = webhook;
    const event: WebhookEvent = {
      protocolVersion: PROTOCOL_VERSION,
      eventId: randomUUID(),
      eventType,
      partnerId: partner.partnerId,
      occurredAt: now(),
      data,
    };
    const rawBody = JSON.stringify(event);
    webhookQueue = webhookQueue.then(async () => {
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "X-MW3-Signature": signWebhook(secret, rawBody, now()),
            "X-MW3-Event-Id": event.eventId,
            "X-MW3-Partner-Id": event.partnerId,
          },
          body: rawBody,
          redirect: "error",
          signal: AbortSignal.timeout(5_000),
        });
        await response.body?.cancel();
        if (!response.ok) throw new Error(`Webhook receiver returned ${response.status}`);
      } catch (error) {
        onError(error);
      }
    });
  }

  // --- Conversion lifecycle -------------------------------------------------

  function transition(conversion: Conversion, to: ConversionState): void {
    const from = conversion.state;
    assertValidTransition(from, to);
    conversion.state = to;
    conversion.updatedAt = now();
    emit("conversion.state_changed", {
      conversionId: conversion.request.conversionId,
      receiptId: conversion.receiptId,
      previousState: from,
      state: to,
    });
  }

  function receiptFor({ request, ...c }: Conversion): ProtocolReceipt {
    return signReceipt(
      {
        protocolVersion: PROTOCOL_VERSION,
        receiptId: c.receiptId,
        conversionId: request.conversionId,
        partnerId: partner.partnerId,
        state: c.state,
        quoteHash: request.quoteHash,
        owner: request.approval.message.owner,
        agentId: request.agentId,
        direction: request.direction,
        amountIn: request.amountIn,
        amountOut: request.amountOut,
        recipient: request.recipient,
        ...(c.txHash && { settlementTxHash: c.txHash }),
        createdAt: c.createdAt,
        updatedAt: c.updatedAt,
        signerKid: signer!.kid,
      },
      signer!.privateKey,
    );
  }

  function amountsOf({ request }: Conversion): { points: bigint; ctx: SettlementContext } {
    const outbound = request.direction === "outbound";
    return {
      points: BigInt(outbound ? request.amountIn : request.amountOut),
      ctx: {
        conversionId: request.conversionId,
        direction: request.direction,
        userId: request.userId,
        owner: request.approval.message.owner,
        recipient: request.recipient,
        okrwMinor: BigInt(outbound ? request.amountOut : request.amountIn),
      },
    };
  }

  function settlementError(error: unknown, detail: string): ProtocolException {
    if (error instanceof ProtocolException) return error;
    onError(error);
    return new ProtocolException("MW3_SETTLEMENT_FAILED", detail, { cause: error });
  }

  async function runSettlement(conversion: Conversion): Promise<void> {
    if (conversion.settling || conversion.state !== "APPROVED") {
      fail("MW3_INVALID_STATE_TRANSITION", `Conversion in state ${conversion.state} cannot be settled`);
    }
    // SPEC.md section 7.3: check again just before the hold or escrow. A revoked
    // approval needs no check here because revokeApproval cancels its conversion.
    const { mandateId } = conversion.request;
    if (mandateId !== undefined && mandates.isRevoked(mandateId)) {
      transition(conversion, "CANCELED");
      fail("MW3_MANDATE_REVOKED", "Mandate was revoked before settlement");
    }
    if (now() > conversion.request.approval.message.deadline) {
      transition(conversion, "EXPIRED");
      fail("MW3_APPROVAL_EXPIRED", "Approval deadline passed before settlement");
    }
    conversion.settling = true;
    try {
      await (conversion.request.direction === "outbound" ? settleOutbound(conversion) : settleInbound(conversion));
    } finally {
      conversion.settling = false;
    }
  }

  async function settleOutbound(conversion: Conversion): Promise<void> {
    const { points, ctx } = amountsOf(conversion);
    const { conversionId, userId } = ctx;
    try {
      if (!(await accounts.debit(userId, points, `${conversionId}:hold`))) {
        fail("MW3_INSUFFICIENT_BALANCE", "Balance is too low");
      }
    } catch (error) {
      transition(conversion, "CANCELED");
      throw settlementError(error, "Points could not be held");
    }
    transition(conversion, "HELD");
    transition(conversion, "SETTLING");
    let result: SettlementResult;
    try {
      result = await settlement.payOut(ctx);
    } catch (error) {
      await accounts.credit(userId, points, `${conversionId}:release`);
      transition(conversion, "RELEASED");
      throw settlementError(error, "OKRW payout failed; the points were returned");
    }
    conversion.txHash = result.txHash;
    transition(conversion, "SETTLED");
  }

  async function settleInbound(conversion: Conversion): Promise<void> {
    const { points, ctx } = amountsOf(conversion);
    try {
      conversion.txHash = (await settlement.collect(ctx)).txHash;
    } catch (error) {
      transition(conversion, "CANCELED");
      throw settlementError(error, "OKRW could not be collected");
    }
    transition(conversion, "ESCROWED");
    transition(conversion, "SETTLING");
    try {
      await accounts.credit(ctx.userId, points, `${ctx.conversionId}:credit`);
    } catch (error) {
      await settlement.payOut({ ...ctx, recipient: ctx.owner });
      transition(conversion, "REFUNDED");
      throw settlementError(error, "Points could not be credited; the OKRW was refunded");
    }
    transition(conversion, "SETTLED");
  }

  // --- Endpoints ------------------------------------------------------------

  async function ownerOf(userId: string): Promise<Address> {
    return (await accounts.getOwner(userId)) ?? fail("MW3_NOT_FOUND", "User not found");
  }

  function findConversion(conversionId: string): Conversion {
    if (!/^0x[0-9a-fA-F]{64}$/.test(conversionId)) fail("MW3_INVALID_SCHEMA", "conversionId must be 32-byte hex");
    return conversions.get(lower(conversionId)) ?? fail("MW3_NOT_FOUND", "Conversion not found");
  }

  function assertPartnerId(partnerId: string): void {
    if (partnerId !== partner.partnerId) fail("MW3_UNAUTHORIZED_PARTNER", "Request is addressed to another partner");
  }

  async function getBalance(userId: string): Promise<Reply> {
    await ownerOf(userId);
    const balance = await accounts.getBalance(userId);
    const { partnerId, assetSymbol, assetDecimals } = partner;
    return {
      status: 200,
      body: {
        protocolVersion: PROTOCOL_VERSION,
        partnerId,
        userId,
        assetSymbol,
        assetDecimals,
        balance: balance.toString(),
        asOf: now(),
      },
    };
  }

  async function createQuote(body: unknown): Promise<Reply> {
    const { partnerId, ...input } = parseQuoteRequest(body);
    assertPartnerId(partnerId);
    await ownerOf(input.userId);
    const price = await priceQuote(input);
    if (input.amountIn > MAX_UINT256 || price.amountOut > MAX_UINT256) {
      fail("MW3_LIMIT_EXCEEDED", "Amount is too large");
    }
    if (price.amountOut <= 0n) fail("MW3_LIMIT_EXCEEDED", "Amount is below the minimum conversion");
    const issuedAt = now();
    const unsigned: Omit<ProtocolQuote, "quoteHash"> = {
      protocolVersion: PROTOCOL_VERSION,
      quoteId: createQuoteId(),
      partnerId: partner.partnerId,
      direction: input.direction,
      userId: input.userId,
      assetSymbol: partner.assetSymbol,
      amountIn: input.amountIn.toString(),
      amountOut: price.amountOut.toString(),
      rateNumerator: price.rateNumerator.toString(),
      rateDenominator: price.rateDenominator.toString(),
      appPoolAddress: partner.verifyingContract,
      issuedAt,
      expiresAt: issuedAt + quoteTtlSeconds,
    };
    const quote: ProtocolQuote = { ...unsigned, quoteHash: hashQuote(unsigned) };
    quotes.set(quote.quoteId, { quote, used: false });
    return { status: 201, body: quote };
  }

  async function createConversion(req: IncomingMessage, body: unknown): Promise<Reply> {
    const key = req.headers["idempotency-key"];
    if (typeof key !== "string" || key.length < 1 || key.length > 255) {
      return fail("MW3_INVALID_SCHEMA", "Idempotency-Key header of 1 to 255 characters is required");
    }
    assertSchema(validateConversionRequest(body));
    const request = body as ConversionRequest;

    // Look up the key before anything that changes over time, so a retry returns
    // the original result even after the quote or approval has expired.
    const fingerprint = canonicalize(request);
    const existing = idempotency.get(key);
    if (existing) {
      if (existing.fingerprint !== fingerprint) {
        fail("MW3_IDEMPOTENCY_CONFLICT", "Idempotency-Key was already used with a different body");
      }
      return existing.result;
    }
    let accepted = false;
    const result = acceptConversion(request, () => (accepted = true));
    idempotency.set(key, { fingerprint, result });
    try {
      return await result;
    } catch (error) {
      // A rejected request changed nothing, so the key can be used again. Once a
      // conversion exists, even a failed settlement is the final result for the key.
      if (!accepted) idempotency.delete(key);
      throw error;
    }
  }

  async function acceptConversion(request: ConversionRequest, onAccepted: () => void): Promise<Reply> {
    const { approval, mandateId } = request;
    const { message } = approval;
    assertPartnerId(request.partnerId);

    const stored = quotes.get(request.quoteId) ?? fail("MW3_NOT_FOUND", "Quote not found");
    const { quote } = stored;
    if (now() > quote.expiresAt) fail("MW3_QUOTE_EXPIRED", "Quote has expired");
    assertVerified(await verifyOwnerApproval(approval, verifyOptions()));

    // The signature proves what the owner signed. These checks prove it is this
    // request, at this price.
    assertMatches(
      {
        conversionId: sameHex(message.conversionId, request.conversionId),
        quoteHash: sameHex(message.quoteHash, request.quoteHash),
        agentIdHash: sameHex(message.agentIdHash, agentIdHash(request.agentId)),
        amountIn: message.amountIn === request.amountIn,
        amountOut: message.amountOut === request.amountOut,
        recipient: sameHex(message.recipient, request.recipient),
      },
      "Approval",
    );
    assertMatches(
      {
        quoteHash: sameHex(request.quoteHash, quote.quoteHash),
        direction: request.direction === quote.direction,
        userId: request.userId === quote.userId,
        amountIn: request.amountIn === quote.amountIn,
        amountOut: request.amountOut === quote.amountOut,
      },
      "Quote",
    );
    if (!sameHex(await ownerOf(request.userId), message.owner)) {
      fail("MW3_OWNER_APPROVAL_REQUIRED", "Approval was not signed by this user's linked owner");
    }
    if (request.direction === "outbound" && (await accounts.getBalance(request.userId)) < BigInt(request.amountIn)) {
      fail("MW3_INSUFFICIENT_BALANCE", "Balance is too low");
    }

    // No await from here to onAccepted(): concurrent requests cannot both pass.
    // With a database, run this block in one transaction.
    const id = lower(request.conversionId);
    const approvalKey = `${lower(message.owner)}:${id}`;
    // BigInt, so "7" and "007" count as the same nonce.
    const nonceKey = `${lower(message.owner)}:${BigInt(message.nonce)}`;
    if (approvalNonces.has(nonceKey)) fail("MW3_NONCE_REPLAY", "Approval nonce was already used");
    if (stored.used) fail("MW3_INVALID_STATE_TRANSITION", "Quote was already used");
    if (conversions.has(id)) fail("MW3_INVALID_STATE_TRANSITION", "conversionId already exists");
    if (revokedApprovals.has(approvalKey)) fail("MW3_OWNER_APPROVAL_REQUIRED", "Approval was revoked");
    if (mandateId !== undefined) {
      const mandateOwner = mandateOwners.get(lower(mandateId));
      if (mandateOwner && !sameHex(mandateOwner, message.owner)) {
        fail("MW3_OWNER_APPROVAL_REQUIRED", "Mandate belongs to another owner");
      }
      // Checks and records the spend. The tracker cannot return it if settlement
      // later fails, so a failure still counts against the window.
      mandates.consume({
        mandateId,
        agentIdHash: message.agentIdHash,
        partnerIdHash: message.partnerIdHash,
        direction: request.direction,
        amountOkrwMinor: BigInt(request.direction === "outbound" ? request.amountOut : request.amountIn),
        nowSec: now(),
      });
    }
    approvalNonces.add(nonceKey);
    stored.used = true;
    const createdAt = now();
    const conversion: Conversion = {
      request,
      receiptId: `receipt_${randomUUID()}`,
      state: "QUOTED",
      createdAt,
      updatedAt: createdAt,
      settling: false,
    };
    conversions.set(id, conversion);
    receiptIndex.set(conversion.receiptId, conversion);
    onAccepted();

    transition(conversion, "REQUESTED");
    transition(conversion, "APPROVED");
    if (autoSettle) await runSettlement(conversion);
    return { status: 201, body: receiptFor(conversion) };
  }

  function cancel(conversion: Conversion): Reply {
    if (conversion.settling) fail("MW3_INVALID_STATE_TRANSITION", "Settlement has already started");
    transition(conversion, "CANCELED");
    return { status: 200, body: receiptFor(conversion) };
  }

  async function reverse(conversion: Conversion): Promise<Reply> {
    const { points, ctx } = amountsOf(conversion);
    const { conversionId, userId } = ctx;
    const inbound = ctx.direction === "inbound";
    assertReversible(conversion);
    // Checked first because a SETTLED conversion cannot return from REVERSAL_PENDING.
    if (inbound && (await accounts.getBalance(userId)) < points) {
      fail("MW3_INSUFFICIENT_BALANCE", "The converted points were already spent");
    }
    transition(conversion, "REVERSAL_PENDING");
    try {
      if (inbound) {
        if (!(await accounts.debit(userId, points, `${conversionId}:reverse`))) throw new Error("Points are gone");
        await settlement.payOut({ ...ctx, recipient: ctx.owner });
      } else {
        await settlement.collect(ctx);
        await accounts.credit(userId, points, `${conversionId}:reverse`);
      }
    } catch (error) {
      throw settlementError(error, "Reversal is incomplete and needs operator review");
    }
    transition(conversion, "REVERSED");
    return { status: 202, body: receiptFor(conversion) };
  }

  function assertReversible({ state }: Conversion): void {
    if (!isValidTransition(state, "REVERSAL_PENDING")) {
      fail("MW3_INVALID_STATE_TRANSITION", `Conversion in state ${state} cannot be reversed`);
    }
  }

  /** Repeating the same signed object is safe; reusing its nonce for another one is not. */
  function assertNonceFree(nonceKey: string, content: string): void {
    const existing = authorizationNonces.get(nonceKey);
    if (existing !== undefined && existing !== content) fail("MW3_NONCE_REPLAY", "Nonce was already used");
  }

  async function registerMandate(body: unknown): Promise<Reply> {
    assertSchema(validateDelegationMandate(body));
    const envelope = body as DelegationMandateEnvelope;
    assertVerified(await verifyDelegationMandate(envelope, verifyOptions()));
    const { message } = envelope;
    const id = lower(message.mandateId);
    if (mandates.isRevoked(message.mandateId)) fail("MW3_MANDATE_REVOKED", "Mandate has been revoked");
    const nonceKey = `mandate:${lower(message.owner)}:${BigInt(message.nonce)}`;
    assertNonceFree(nonceKey, id);
    mandates.register(message);
    authorizationNonces.set(nonceKey, id);
    if (!mandateOwners.has(id)) {
      mandateOwners.set(id, message.owner);
      emit("mandate.registered", { mandateId: message.mandateId });
    }
    return { status: 201, body: envelope };
  }

  async function revoke(body: unknown): Promise<Reply> {
    assertSchema(validateRevocation(body));
    const envelope = body as RevocationEnvelope;
    assertVerified(await verifyRevocation(envelope, verifyOptions()));
    const { targetId, targetKind, owner, nonce } = envelope.message;
    const nonceKey = `revocation:${lower(owner)}:${BigInt(nonce)}`;
    const content = `${targetKind}:${lower(targetId)}`;
    assertNonceFree(nonceKey, content);
    if (targetKind === 0) {
      const alreadyRevoked = mandates.isRevoked(targetId);
      mandates.applyRevocation(envelope.message);
      if (!alreadyRevoked) emit("mandate.revoked", { mandateId: targetId });
    } else if (targetKind === 1) {
      revokeApproval(targetId, owner);
    } else {
      fail("MW3_UNAUTHORIZED_PARTNER", "Partner keys are revoked by the partner, not by owners");
    }
    authorizationNonces.set(nonceKey, content);
    return { status: 201, body: envelope };
  }

  /** targetId is the approval's conversionId. Works before or after the approval is submitted. */
  function revokeApproval(targetId: Hex, owner: Address): void {
    const approvalKey = `${lower(owner)}:${lower(targetId)}`;
    if (revokedApprovals.has(approvalKey)) return;
    const conversion = conversions.get(lower(targetId));
    if (conversion && sameHex(conversion.request.approval.message.owner, owner)) cancel(conversion);
    revokedApprovals.add(approvalKey);
  }

  // --- HTTP -----------------------------------------------------------------

  async function route(req: IncomingMessage): Promise<Reply> {
    if (!(await authorize(req))) fail("MW3_UNAUTHORIZED_PARTNER", "Caller is not authorized");
    let segments: string[];
    try {
      segments = new URL(req.url ?? "/", "http://localhost").pathname.split("/").slice(1).map(decodeURIComponent);
    } catch {
      return fail("MW3_INVALID_SCHEMA", "Malformed request path");
    }
    const [version, resource, id, action] = segments;
    const pattern = `${req.method} ${[version, resource, id && ":id", action].filter(Boolean).join("/")}`;
    if (segments.length <= 4 && !segments.includes("")) {
      switch (pattern) {
        case "GET v1/manifest":
          return { status: 200, body: manifest };
        case "GET v1/balances/:id":
          return getBalance(id!);
        case "POST v1/quotes":
          return createQuote(await readJson(req));
        case "POST v1/conversions":
          return createConversion(req, await readJson(req));
        case "GET v1/conversions/:id":
          return { status: 200, body: receiptFor(findConversion(id!)) };
        case "POST v1/conversions/:id/cancel":
          assertActionBody(await readJson(req));
          return cancel(findConversion(id!));
        case "POST v1/conversions/:id/reverse":
          assertActionBody(await readJson(req));
          return reverse(findConversion(id!));
        case "POST v1/mandates":
          return registerMandate(await readJson(req));
        case "POST v1/revocations":
          return revoke(await readJson(req));
        case "GET v1/receipts/:id":
          return {
            status: 200,
            body: receiptFor(receiptIndex.get(id!) ?? fail("MW3_NOT_FOUND", "Receipt not found")),
          };
      }
    }
    return fail("MW3_NOT_FOUND", "No such endpoint");
  }

  function send(res: ServerResponse, status: number, contentType: string, body: unknown): void {
    res.writeHead(status, { "content-type": contentType, "cache-control": "no-store" });
    res.end(JSON.stringify(body));
  }

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const { status, body } = await route(req);
      send(res, status, "application/json", body);
    } catch (error) {
      if (!(error instanceof ProtocolException)) onError(error);
      const opts = { requestId: randomUUID() };
      // Protocol v1 has no internal-error code. This one is the closest retryable 5xx.
      const problem =
        error instanceof ProtocolException
          ? createProtocolError(error.code, error.message, opts)
          : createProtocolError("MW3_SETTLEMENT_FAILED", "Unexpected server error", opts);
      send(res, problem.status, "application/problem+json", problem);
    }
  }

  const server = createServer((req, res) => void handle(req, res));

  return {
    server,
    manifest,
    listen: (port = 0, host = "127.0.0.1") =>
      new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => {
          server.off("error", reject);
          const address = server.address() as AddressInfo;
          resolve(`http://${address.family === "IPv6" ? `[${address.address}]` : address.address}:${address.port}`);
        });
      }),
    settle: async (conversionId) => {
      const conversion = findConversion(conversionId);
      await runSettlement(conversion);
      return receiptFor(conversion);
    },
    close: async () => {
      if (server.listening) {
        await new Promise<void>((resolve, reject) => {
          server.close((error) => (error ? reject(error) : resolve()));
          server.closeIdleConnections();
        });
      }
      await webhookQueue;
    },
  };
}
