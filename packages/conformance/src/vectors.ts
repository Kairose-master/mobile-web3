import {
  hashQuote,
  PROTOCOL_VERSION,
  signWebhook,
  type ConversionState,
  type DomainParams,
  type Mw3ErrorCode,
  type OwnerApprovalEnvelope,
  type ProtocolQuote,
  type VerifyOptions,
} from "@mobile-web3/protocol";
import type { Hex } from "viem";
import { createInMemoryAccounts, DEMO_PARTNER, priceAtDemoRate, type PartnerServerOptions } from "./reference-server.js";
import {
  buildConversionRequest,
  buildMandate,
  buildRevocation,
  DEMO_USER_ID,
  FOREIGN_DOMAINS,
  forgeWithAgentKey,
  tamperAmount,
  TEST_ONLY_OWNER,
} from "./signing.js";

// All vectors are signed with public Anvil keys. TEST-ONLY, DO NOT USE IN PRODUCTION.

/** Fixed clock for every vector, in Unix seconds. */
export const VECTOR_NOW = 1_800_000_000;
/** TEST-ONLY, DO NOT USE IN PRODUCTION. */
export const VECTOR_WEBHOOK_SECRET = "test-only-webhook-secret";

export type ExpectedVerification = { valid: true } | { valid: false; code: Mw3ErrorCode };

/** Input and expected result of verifyOwnerApproval. */
export interface OwnerApprovalVector {
  id: string;
  kind: "owner-approval";
  description: string;
  options: VerifyOptions;
  envelope: OwnerApprovalEnvelope;
  expected: ExpectedVerification;
}

export interface HttpStep {
  method: "GET" | "POST";
  path: string;
  headers?: Record<string, string>;
  body?: unknown;
  expected: {
    status: number;
    /** For errors: the problem code. */
    code?: Mw3ErrorCode;
    /** For receipts: the conversion state. */
    state?: ConversionState;
    /** Index of an earlier step whose response body must be repeated exactly. */
    sameBodyAsStep?: number;
  };
}

/** Requests to run in order against a new server created with vectorServerOptions(). */
export interface HttpVector {
  id: string;
  kind: "http";
  description: string;
  steps: HttpStep[];
}

/** Input and expected result of verifyWebhook. */
export interface WebhookVector {
  id: string;
  kind: "webhook";
  description: string;
  secret: string;
  rawBody: string;
  signatureHeader: string;
  nowSec: number;
  expected: ExpectedVerification;
}

export type ConformanceVector = OwnerApprovalVector | HttpVector | WebhookVector;

/** Fixed clock, quote IDs and balances, so that the quotes match the signed vectors. */
export function vectorServerOptions(): PartnerServerOptions {
  let quotes = 0;
  return {
    partner: DEMO_PARTNER,
    accounts: createInMemoryAccounts({ [DEMO_USER_ID]: { owner: TEST_ONLY_OWNER.address, balance: 10_000n } }),
    quoteTtlSeconds: 300,
    now: () => VECTOR_NOW,
    createQuoteId: () => `quote-${++quotes}`,
  };
}

const params: DomainParams = {
  chainId: DEMO_PARTNER.chainId,
  verifyingContract: DEMO_PARTNER.verifyingContract,
  partnerId: DEMO_PARTNER.partnerId,
};
const AMOUNT_IN = 100n;
const bytes32 = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

/** The nth quote that a vector server issues for AMOUNT_IN. */
function vectorQuote(n: number): ProtocolQuote {
  const price = priceAtDemoRate({ userId: DEMO_USER_ID, direction: "outbound", amountIn: AMOUNT_IN });
  const quote: Omit<ProtocolQuote, "quoteHash"> = {
    protocolVersion: PROTOCOL_VERSION,
    quoteId: `quote-${n}`,
    partnerId: DEMO_PARTNER.partnerId,
    direction: "outbound",
    userId: DEMO_USER_ID,
    assetSymbol: DEMO_PARTNER.assetSymbol,
    amountIn: AMOUNT_IN.toString(),
    amountOut: price.amountOut.toString(),
    rateNumerator: price.rateNumerator.toString(),
    rateDenominator: price.rateDenominator.toString(),
    appPoolAddress: DEMO_PARTNER.verifyingContract,
    issuedAt: VECTOR_NOW,
    expiresAt: VECTOR_NOW + 300,
  };
  return { ...quote, quoteHash: hashQuote(quote) };
}

const conversion = (n: number, extra: { nonce?: string; deadline?: number; mandateId?: Hex } = {}, domain = params) =>
  buildConversionRequest(domain, vectorQuote(n), {
    conversionId: bytes32(n),
    nonce: String(n),
    nowSec: VECTOR_NOW,
    ...extra,
  });

const quoteStep: HttpStep = {
  method: "POST",
  path: "/v1/quotes",
  body: {
    protocolVersion: PROTOCOL_VERSION,
    partnerId: DEMO_PARTNER.partnerId,
    direction: "outbound",
    userId: DEMO_USER_ID,
    amountIn: AMOUNT_IN.toString(),
  },
  expected: { status: 201 },
};

const post = (path: string, body: unknown, expected: HttpStep["expected"], idempotencyKey?: string): HttpStep => ({
  method: "POST",
  path,
  ...(idempotencyKey !== undefined && { headers: { "Idempotency-Key": idempotencyKey } }),
  body,
  expected,
});

const SETTLED = { status: 201, state: "SETTLED" } as const;

async function ownerApprovalVectors(): Promise<OwnerApprovalVector[]> {
  const request = await conversion(1);
  const { approval } = request;
  const vector = (
    id: string,
    description: string,
    envelope: OwnerApprovalEnvelope,
    code?: Mw3ErrorCode,
  ): OwnerApprovalVector => ({
    id,
    kind: "owner-approval",
    description,
    options: { ...params, nowSec: VECTOR_NOW },
    envelope,
    expected: code ? { valid: false, code } : { valid: true },
  });
  const foreign = async (id: keyof typeof FOREIGN_DOMAINS) =>
    (await conversion(1, {}, FOREIGN_DOMAINS[id](params))).approval;

  return [
    vector("valid-owner-approval", "Signed by the owner for this partner", approval),
    vector(
      "invalid-signature",
      "Signed by the agent in the owner's name",
      await forgeWithAgentKey(approval),
      "MW3_INVALID_SIGNATURE",
    ),
    vector("tampered-amount", "amountOut raised after signing", tamperAmount(request).approval, "MW3_INVALID_SIGNATURE"),
    vector("wrong-chain-id", "Signed for another chain", await foreign("wrong-chain-id"), "MW3_DOMAIN_MISMATCH"),
    vector(
      "wrong-verifying-contract",
      "Signed for another contract",
      await foreign("wrong-verifying-contract"),
      "MW3_DOMAIN_MISMATCH",
    ),
    vector(
      "wrong-partner-id",
      "Signed for another partner, so the domain salt differs",
      await foreign("wrong-partner-id"),
      "MW3_DOMAIN_MISMATCH",
    ),
    vector(
      "expired-approval",
      "Deadline one second in the past",
      (await conversion(1, { deadline: VECTOR_NOW - 1 })).approval,
      "MW3_APPROVAL_EXPIRED",
    ),
  ];
}

async function httpVectors(): Promise<HttpVector[]> {
  const first = await conversion(1);
  const { amountOut } = vectorQuote(1);
  const mandateId = bytes32(0xaa);
  const mandate = (maxPerTxOkrwMinor: string) =>
    buildMandate(params, {
      mandateId,
      nonce: "1",
      nowSec: VECTOR_NOW,
      maxPerTxOkrwMinor,
      maxWindowOkrwMinor: (BigInt(amountOut) * 10n).toString(),
    });
  const underMandate = await conversion(1, { mandateId });

  return [
    {
      id: "replayed-nonce",
      kind: "http",
      description: "A second conversion, with its own quote and approval, reuses the owner's nonce",
      steps: [
        quoteStep,
        post("/v1/conversions", first, SETTLED, "key-1"),
        quoteStep,
        post(
          "/v1/conversions",
          await conversion(2, { nonce: first.approval.message.nonce }),
          { status: 409, code: "MW3_NONCE_REPLAY" },
          "key-2",
        ),
      ],
    },
    {
      id: "idempotency-replay",
      kind: "http",
      description: "The same key and body return the original receipt",
      steps: [
        quoteStep,
        post("/v1/conversions", first, SETTLED, "key-1"),
        post("/v1/conversions", first, { ...SETTLED, sameBodyAsStep: 1 }, "key-1"),
      ],
    },
    {
      id: "idempotency-conflict",
      kind: "http",
      description: "The same key with a different valid body is refused",
      steps: [
        quoteStep,
        quoteStep,
        post("/v1/conversions", first, SETTLED, "key-1"),
        post("/v1/conversions", await conversion(2), { status: 409, code: "MW3_IDEMPOTENCY_CONFLICT" }, "key-1"),
      ],
    },
    {
      id: "over-limit-mandate",
      kind: "http",
      description: "The conversion is one minor unit over the mandate's per-transaction limit",
      steps: [
        post("/v1/mandates", await mandate((BigInt(amountOut) - 1n).toString()), { status: 201 }),
        quoteStep,
        post("/v1/conversions", underMandate, { status: 422, code: "MW3_LIMIT_EXCEEDED" }, "key-1"),
      ],
    },
    {
      id: "revoked-mandate",
      kind: "http",
      description: "The owner revokes the mandate before the agent uses it",
      steps: [
        post("/v1/mandates", await mandate(amountOut), { status: 201 }),
        post(
          "/v1/revocations",
          await buildRevocation(params, { targetId: mandateId, targetKind: "mandate", nonce: "1", nowSec: VECTOR_NOW }),
          { status: 201 },
        ),
        quoteStep,
        post("/v1/conversions", underMandate, { status: 403, code: "MW3_MANDATE_REVOKED" }, "key-1"),
      ],
    },
    {
      id: "invalid-state-transition",
      kind: "http",
      description: "A settled conversion cannot be canceled",
      steps: [
        quoteStep,
        post("/v1/conversions", first, SETTLED, "key-1"),
        post(`/v1/conversions/${first.conversionId}/cancel`, {}, { status: 409, code: "MW3_INVALID_STATE_TRANSITION" }),
      ],
    },
  ];
}

function webhookVectors(): WebhookVector[] {
  const rawBody = JSON.stringify({
    protocolVersion: PROTOCOL_VERSION,
    eventId: "event-1",
    eventType: "conversion.state_changed",
    partnerId: DEMO_PARTNER.partnerId,
    occurredAt: VECTOR_NOW,
    data: { conversionId: bytes32(1), state: "SETTLED" },
  });
  const valid: WebhookVector = {
    id: "valid-webhook-signature",
    kind: "webhook",
    description: "Signed at the current time",
    secret: VECTOR_WEBHOOK_SECRET,
    rawBody,
    signatureHeader: signWebhook(VECTOR_WEBHOOK_SECRET, rawBody, VECTOR_NOW),
    nowSec: VECTOR_NOW,
    expected: { valid: true },
  };
  const expected: ExpectedVerification = { valid: false, code: "MW3_INVALID_SIGNATURE" };
  return [
    valid,
    {
      ...valid,
      id: "webhook-at-replay-tolerance",
      description: "Exactly 300 seconds old, the oldest accepted age",
      nowSec: VECTOR_NOW + 300,
    },
    {
      ...valid,
      id: "invalid-webhook-tampered-body",
      description: "Body changed after signing",
      rawBody: rawBody.replace("SETTLED", "REVERSED"),
      expected,
    },
    {
      ...valid,
      id: "invalid-webhook-wrong-secret",
      description: "Signed with another secret",
      signatureHeader: signWebhook("another-secret", rawBody, VECTOR_NOW),
      expected,
    },
    {
      ...valid,
      id: "invalid-webhook-stale-timestamp",
      description: "301 seconds old, outside the replay tolerance",
      nowSec: VECTOR_NOW + 301,
      expected,
    },
  ];
}

/** Every call returns identical vectors, signatures included. */
export async function generateTestVectors(): Promise<ConformanceVector[]> {
  return [...(await ownerApprovalVectors()), ...(await httpVectors()), ...webhookVectors()];
}
