import { randomBytes, randomUUID } from "node:crypto";
import {
  hashQuote,
  isTerminalState,
  partnerIdHash,
  PROTOCOL_VERSION,
  validateError,
  validatePartnerManifest,
  validateQuote,
  validateReceipt,
  validateWebhookEvent,
  verifyWebhook,
  type ConversionRequest,
  type ConversionState,
  type DomainParams,
  type Mw3ErrorCode,
  type PartnerManifest,
  type ProtocolError,
  type ProtocolQuote,
  type ProtocolReceipt,
  type ValidationResult,
  type WebhookEvent,
} from "@mobile-web3/protocol";
import type { Hex } from "viem";
import { canonicalize } from "./receipts.js";
import {
  buildConversionRequest,
  buildMandate,
  buildRevocation,
  DEMO_USER_ID,
  FOREIGN_DOMAINS,
  forgeWithAgentKey,
  tamperAmount,
  type ConversionInput,
} from "./signing.js";

export type ConformanceLevel = 1 | 2;

export interface WebhookDelivery {
  headers: Record<string, string | string[] | undefined>;
  rawBody: string;
}

export interface ConformanceOptions {
  baseUrl: string;
  /** Defaults to the manifest's conformanceLevel, up to 2. */
  level?: ConformanceLevel;
  /** A funded test user linked to the TEST-ONLY owner wallet. Default "user-demo". */
  userId?: string;
  /** Points per conversion, in minor units. Default: 100 whole points. */
  amountIn?: string;
  /** Sent with every request, for example to authenticate. */
  headers?: Record<string, string>;
  /** Webhooks received so far. The webhook check is skipped without this. */
  webhooks?: { secret: string; deliveries: () => readonly WebhookDelivery[] };
  requestTimeoutMs?: number;
  /** How long to wait for asynchronous settlement, reversal or webhooks. */
  settlementTimeoutMs?: number;
}

export interface ConformanceResult {
  id: string;
  level: ConformanceLevel;
  title: string;
  status: "passed" | "failed" | "skipped";
  /** Why the check failed or was skipped. */
  detail?: string;
  durationMs: number;
}

export interface ConformanceReport {
  baseUrl: string;
  partnerId?: string;
  level: ConformanceLevel;
  passed: number;
  failed: number;
  skipped: number;
  results: ConformanceResult[];
}

interface Response {
  status: number;
  contentType: string;
  body: unknown;
}

interface Check {
  id: string;
  level: ConformanceLevel;
  title: string;
  run: () => Promise<void>;
}

class SkipCheck extends Error {}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function assertSchema(name: string, result: ValidationResult): void {
  if (!result.valid) throw new Error(`Invalid ${name}: ${result.errors.join("; ")}`);
}

const randomId = (): Hex => `0x${randomBytes(32).toString("hex")}`;
const randomNonce = (): string => BigInt(randomId()).toString();
const nowSec = (): number => Math.floor(Date.now() / 1000);
const sameHex = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const messageOf = (error: unknown): string => {
  if (!(error instanceof Error)) return String(error);
  return error.cause instanceof Error ? `${error.message}: ${error.cause.message}` : error.message;
};

/**
 * Runs the protocol checks over HTTP. This executes real conversions for the test
 * user, so point it at a test environment.
 */
export async function runConformanceSuite(options: ConformanceOptions): Promise<ConformanceReport> {
  const {
    userId = DEMO_USER_ID,
    headers = {},
    webhooks,
    requestTimeoutMs = 10_000,
    settlementTimeoutMs = 15_000,
  } = options;
  const baseUrl = options.baseUrl.replace(/\/+$/, "");

  // --- HTTP helpers ---------------------------------------------------------

  async function call(method: "GET" | "POST", path: string, body?: unknown, extra: Record<string, string> = {}) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: { ...headers, ...(body !== undefined && { "content-type": "application/json" }), ...extra },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(requestTimeoutMs),
    });
    const text = await response.text();
    let parsed: unknown;
    try {
      parsed = text === "" ? undefined : JSON.parse(text);
    } catch {
      throw new Error(`${method} ${path} returned ${response.status} with a body that is not JSON`);
    }
    return { status: response.status, contentType: response.headers.get("content-type") ?? "", body: parsed };
  }

  function expectStatus(response: Response, status: number): void {
    const code = (response.body as Partial<ProtocolError> | undefined)?.code;
    assert(response.status === status, `Expected ${status}, got ${response.status}${code ? ` ${code}` : ""}`);
  }

  function expectProblem(response: Response, status: number, code: Mw3ErrorCode): void {
    const actual = (response.body as Partial<ProtocolError> | undefined)?.code;
    assert(
      response.status === status && actual === code,
      `Expected ${status} ${code}, got ${response.status} ${actual ?? "without an MW3 code"}`,
    );
    assertSchema("problem details", validateError(response.body));
    assert(
      response.contentType.toLowerCase().startsWith("application/problem+json"),
      `Expected application/problem+json, got ${response.contentType || "no content type"}`,
    );
  }

  function receiptFrom(response: Response, status: number): ProtocolReceipt {
    expectStatus(response, status);
    assertSchema("receipt", validateReceipt(response.body));
    return response.body as ProtocolReceipt;
  }

  // --- Protocol helpers -----------------------------------------------------

  let manifest: PartnerManifest | undefined;
  let settled: ProtocolReceipt | undefined;

  const partner = (): PartnerManifest => {
    if (!manifest) throw new SkipCheck("Needs a valid manifest");
    return manifest;
  };
  const domain = (): DomainParams => {
    const { chainId, verifyingContract, partnerId } = partner();
    return { chainId, verifyingContract, partnerId };
  };
  const settledConversion = (): ProtocolReceipt => {
    if (!settled) throw new SkipCheck("Needs the settled conversion from conversion.settles");
    return settled;
  };

  const quoteBody = () => ({
    protocolVersion: PROTOCOL_VERSION,
    partnerId: partner().partnerId,
    direction: "outbound",
    userId,
    amountIn: options.amountIn ?? (100n * 10n ** BigInt(partner().assetDecimals)).toString(),
  });

  async function createQuote(): Promise<ProtocolQuote> {
    const response = await call("POST", "/v1/quotes", quoteBody());
    expectStatus(response, 201);
    assertSchema("quote", validateQuote(response.body));
    return response.body as ProtocolQuote;
  }

  async function newRequest(input: Partial<ConversionInput> = {}, signingDomain = domain()): Promise<ConversionRequest> {
    return buildConversionRequest(signingDomain, await createQuote(), {
      conversionId: randomId(),
      nonce: randomNonce(),
      nowSec: nowSec(),
      ...input,
    });
  }

  const submit = (request: unknown, idempotencyKey: string = randomUUID()) =>
    call("POST", "/v1/conversions", request, { "Idempotency-Key": idempotencyKey });

  async function submitAccepted(request: ConversionRequest, idempotencyKey?: string): Promise<ProtocolReceipt> {
    const receipt = receiptFrom(await submit(request, idempotencyKey), 201);
    const { owner } = request.approval.message;
    const mismatched = [
      !sameHex(receipt.conversionId, request.conversionId) && "conversionId",
      !sameHex(receipt.quoteHash, request.quoteHash) && "quoteHash",
      !sameHex(receipt.owner, owner) && "owner",
      !sameHex(receipt.recipient, request.recipient) && "recipient",
      receipt.partnerId !== request.partnerId && "partnerId",
      receipt.agentId !== request.agentId && "agentId",
      receipt.direction !== request.direction && "direction",
      receipt.amountIn !== request.amountIn && "amountIn",
      receipt.amountOut !== request.amountOut && "amountOut",
    ].filter((field) => field !== false);
    assert(mismatched.length === 0, `Receipt does not match the request: ${mismatched.join(", ")}`);
    assert(
      partner().keys.some((key) => key.kid === receipt.signerKid && key.status !== "revoked"),
      `signerKid ${receipt.signerKid} is not a usable manifest key`,
    );
    return receipt;
  }

  /** Polls until read() returns a value or the settlement timeout passes. */
  async function poll<T>(read: () => Promise<T | undefined> | T | undefined, timeoutMessage: () => string): Promise<T> {
    const deadline = Date.now() + settlementTimeoutMs;
    for (;;) {
      const value = await read();
      if (value !== undefined) return value;
      assert(Date.now() < deadline, timeoutMessage());
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }

  function waitForState(conversionId: Hex, target: ConversionState): Promise<ProtocolReceipt> {
    let state = "unknown";
    return poll(
      async () => {
        const receipt = receiptFrom(await call("GET", `/v1/conversions/${conversionId}`), 200);
        ({ state } = receipt);
        if (state === target) return receipt;
        // SETTLED is where a reversal starts, so it is not a dead end when waiting for REVERSED.
        const deadEnd = isTerminalState(receipt.state) && !(state === "SETTLED" && target === "REVERSED");
        assert(!deadEnd, `Conversion ended in ${state} instead of ${target}`);
        return undefined;
      },
      () => `Conversion is still ${state}, not ${target}, after ${settlementTimeoutMs} ms`,
    );
  }

  /** Waits for settlement, so a late debit cannot disturb a later balance check. */
  async function submitAndSettle(request: ConversionRequest, idempotencyKey?: string): Promise<ProtocolReceipt> {
    const { conversionId } = await submitAccepted(request, idempotencyKey);
    return waitForState(conversionId, "SETTLED");
  }

  async function readBalance(): Promise<bigint> {
    const { partnerId, assetSymbol, assetDecimals } = partner();
    const response = await call("GET", `/v1/balances/${encodeURIComponent(userId)}`);
    expectStatus(response, 200);
    const b = (response.body ?? {}) as Record<string, unknown>;
    const isUint = typeof b.balance === "string" && /^[0-9]{1,78}$/.test(b.balance);
    assert(isUint, "balance must be a base-10 string");
    assert(Number.isSafeInteger(b.asOf) && (b.asOf as number) >= 0, "asOf must be Unix seconds");
    const expected = { protocolVersion: PROTOCOL_VERSION, partnerId, userId, assetSymbol, assetDecimals };
    for (const [field, value] of Object.entries(expected)) {
      assert(b[field] === value, `${field} must be ${JSON.stringify(value)}`);
    }
    const extra = Object.keys(b).filter((field) => !(field in expected) && field !== "balance" && field !== "asOf");
    assert(extra.length === 0, `Unexpected balance fields: ${extra.join(", ")}`);
    return BigInt(b.balance as string);
  }

  async function newMandate(maxPerTx: (amountOut: bigint) => bigint) {
    const mandateId = randomId();
    const request = await newRequest({ mandateId });
    const amountOut = BigInt(request.amountOut);
    const mandate = await buildMandate(domain(), {
      mandateId,
      nonce: randomNonce(),
      nowSec: nowSec(),
      maxPerTxOkrwMinor: maxPerTx(amountOut).toString(),
      maxWindowOkrwMinor: (amountOut * 10n).toString(),
    });
    return { mandateId, request, mandate };
  }

  async function register(mandate: unknown): Promise<void> {
    const response = await call("POST", "/v1/mandates", mandate);
    expectStatus(response, 201);
    assert(canonicalize(response.body) === canonicalize(mandate), "Response must be the registered mandate");
  }

  // --- Checks ---------------------------------------------------------------

  const foreignDomain = (id: keyof typeof FOREIGN_DOMAINS, title: string): Check => ({
    id: `approval.${id}`,
    level: 1,
    title,
    run: async () => {
      const request = await newRequest({}, FOREIGN_DOMAINS[id](domain()));
      expectProblem(await submit(request), 401, "MW3_DOMAIN_MISMATCH");
    },
  });

  let balanceBefore: bigint | undefined;

  // Order matters: rejected requests run between two balance reads, before anything settles.
  const checks: Check[] = [
    {
      id: "manifest.valid",
      level: 1,
      title: "Manifest is valid, with an active key and the right partnerIdHash",
      run: async () => {
        const response = await call("GET", "/v1/manifest");
        expectStatus(response, 200);
        assertSchema("manifest", validatePartnerManifest(response.body));
        const candidate = response.body as PartnerManifest;
        assert(
          sameHex(candidate.partnerIdHash, partnerIdHash(candidate.partnerId)),
          "partnerIdHash is not keccak256(utf8(partnerId))",
        );
        assert(candidate.keys.some((key) => key.status === "active"), "No active key");
        manifest = candidate;
      },
    },
    {
      id: "balance.read",
      level: 1,
      title: "Balance of the test user can be read",
      run: async () => {
        balanceBefore = await readBalance();
      },
    },
    {
      id: "quote.valid",
      level: 1,
      title: "Quote matches the request and its own quoteHash",
      run: async () => {
        const quote = await createQuote();
        for (const [field, value] of Object.entries(quoteBody())) {
          assert(quote[field as keyof ProtocolQuote] === value, `Quote ${field} does not match the request`);
        }
        assert(sameHex(quote.quoteHash, hashQuote(quote)), "quoteHash is not the hash of the quote");
        assert(quote.expiresAt > quote.issuedAt && quote.expiresAt > nowSec(), "Quote is already expired");
      },
    },
    {
      id: "quote.invalid-schema",
      level: 1,
      title: "Malformed quote request is rejected",
      run: async () => {
        expectProblem(await call("POST", "/v1/quotes", { ...quoteBody(), amountIn: "-1" }), 400, "MW3_INVALID_SCHEMA");
      },
    },
    {
      id: "conversion.not-found",
      level: 1,
      title: "Unknown conversion returns 404",
      run: async () => {
        partner();
        expectProblem(await call("GET", `/v1/conversions/${randomId()}`), 404, "MW3_NOT_FOUND");
      },
    },
    {
      id: "conversion.idempotency-key-required",
      level: 1,
      title: "Conversion without an Idempotency-Key is rejected",
      run: async () => {
        expectProblem(await call("POST", "/v1/conversions", await newRequest()), 400, "MW3_INVALID_SCHEMA");
      },
    },
    {
      id: "conversion.approval-required",
      level: 1,
      title: "Conversion without an owner approval is rejected",
      run: async () => {
        const { approval: _approval, ...request } = await newRequest();
        expectProblem(await submit(request), 400, "MW3_INVALID_SCHEMA");
      },
    },
    {
      id: "approval.invalid-signature",
      level: 1,
      title: "Approval signed by the agent is rejected",
      run: async () => {
        const request = await newRequest();
        const forged = { ...request, approval: await forgeWithAgentKey(request.approval) };
        expectProblem(await submit(forged), 401, "MW3_INVALID_SIGNATURE");
      },
    },
    {
      id: "approval.tampered-amount",
      level: 1,
      title: "Amount changed after signing is rejected",
      run: async () => {
        expectProblem(await submit(tamperAmount(await newRequest())), 401, "MW3_INVALID_SIGNATURE");
      },
    },
    foreignDomain("wrong-chain-id", "Approval for another chain is rejected"),
    foreignDomain("wrong-verifying-contract", "Approval for another contract is rejected"),
    foreignDomain("wrong-partner-id", "Approval for another partner is rejected"),
    {
      id: "approval.expired",
      level: 1,
      title: "Expired approval is rejected",
      run: async () => {
        // An hour, so that ordinary clock differences do not matter.
        expectProblem(await submit(await newRequest({ deadline: nowSec() - 3600 })), 410, "MW3_APPROVAL_EXPIRED");
      },
    },
    {
      id: "balance.unchanged-by-rejections",
      level: 1,
      title: "Rejected requests do not change the balance",
      run: async () => {
        if (balanceBefore === undefined) throw new SkipCheck("Needs balance.read");
        const balance = await readBalance();
        assert(balance === balanceBefore, `Balance changed from ${balanceBefore} to ${balance}`);
      },
    },
    {
      id: "conversion.settles",
      level: 1,
      title: "Approved conversion settles and debits the exact amount",
      run: async () => {
        const request = await newRequest();
        const before = await readBalance();
        settled = await submitAndSettle(request);
        const debited = before - (await readBalance());
        assert(debited === BigInt(request.amountIn), `Debited ${debited} instead of ${request.amountIn}`);
      },
    },
    {
      id: "receipt.read",
      level: 1,
      title: "Receipt can be read by its ID",
      run: async () => {
        const { receiptId, conversionId } = settledConversion();
        const receipt = receiptFrom(await call("GET", `/v1/receipts/${encodeURIComponent(receiptId)}`), 200);
        assert(receipt.receiptId === receiptId, "receiptId does not match");
        assert(sameHex(receipt.conversionId, conversionId), "conversionId does not match");
      },
    },
    {
      id: "approval.replayed-nonce",
      level: 1,
      title: "New approval that reuses a nonce is rejected",
      run: async () => {
        const nonce = randomNonce();
        await submitAndSettle(await newRequest({ nonce }));
        expectProblem(await submit(await newRequest({ nonce })), 409, "MW3_NONCE_REPLAY");
      },
    },
    {
      id: "idempotency.replay",
      level: 1,
      title: "Same key and body return the original result without a second debit",
      run: async () => {
        const request = await newRequest();
        const key = randomUUID();
        const first = await submitAndSettle(request, key);
        const before = await readBalance();
        const second = await submitAccepted(request, key);
        assert(second.receiptId === first.receiptId, "Replay returned a different receipt");
        assert((await readBalance()) === before, "Replay changed the balance");
      },
    },
    {
      id: "idempotency.conflict",
      level: 1,
      title: "Same key with a different body is rejected",
      run: async () => {
        const key = randomUUID();
        await submitAndSettle(await newRequest(), key);
        expectProblem(await submit(await newRequest(), key), 409, "MW3_IDEMPOTENCY_CONFLICT");
      },
    },
    {
      id: "mandate.within-limit",
      level: 2,
      title: "Conversion exactly at the mandate limit is accepted",
      run: async () => {
        const { request, mandate } = await newMandate((amountOut) => amountOut);
        await register(mandate);
        await submitAndSettle(request);
      },
    },
    {
      id: "mandate.invalid-signature",
      level: 2,
      title: "Mandate with limits changed after signing is rejected",
      run: async () => {
        const { mandate } = await newMandate((amountOut) => amountOut);
        const message = { ...mandate.message, maxPerTxOkrwMinor: mandate.message.maxWindowOkrwMinor };
        expectProblem(await call("POST", "/v1/mandates", { ...mandate, message }), 401, "MW3_INVALID_SIGNATURE");
      },
    },
    {
      id: "mandate.over-limit",
      level: 2,
      title: "Conversion over the mandate limit is rejected",
      run: async () => {
        const { request, mandate } = await newMandate((amountOut) => amountOut - 1n);
        await register(mandate);
        expectProblem(await submit(request), 422, "MW3_LIMIT_EXCEEDED");
      },
    },
    {
      id: "mandate.revoked",
      level: 2,
      title: "Conversion under a revoked mandate is rejected",
      run: async () => {
        const { mandateId, request, mandate } = await newMandate((amountOut) => amountOut);
        await register(mandate);
        const revocation = await buildRevocation(domain(), {
          targetId: mandateId,
          targetKind: "mandate",
          nonce: randomNonce(),
          nowSec: nowSec(),
        });
        expectStatus(await call("POST", "/v1/revocations", revocation), 201);
        expectProblem(await submit(request), 403, "MW3_MANDATE_REVOKED");
      },
    },
    {
      id: "webhook.signed",
      level: 2,
      title: "Settlement webhook is delivered with a valid signature",
      run: async () => {
        if (!webhooks) throw new SkipCheck("No webhook receiver was provided");
        const { conversionId } = settledConversion();
        const delivery = await poll(
          () =>
            webhooks.deliveries().find(({ rawBody }) => {
              try {
                const { data } = JSON.parse(rawBody) as WebhookEvent;
                return sameHex(String(data.conversionId), conversionId) && data.state === "SETTLED";
              } catch {
                return false;
              }
            }),
          () => "No SETTLED webhook arrived for the conversion",
        );
        const event = JSON.parse(delivery.rawBody) as WebhookEvent;
        assertSchema("webhook event", validateWebhookEvent(event));
        const result = verifyWebhook({
          secret: webhooks.secret,
          rawBody: delivery.rawBody,
          signatureHeader: String(delivery.headers["x-mw3-signature"]),
        });
        assert(result.valid, result.valid ? "" : result.error);
        assert(delivery.headers["x-mw3-event-id"] === event.eventId, "X-MW3-Event-Id does not match eventId");
        assert(delivery.headers["x-mw3-partner-id"] === event.partnerId, "X-MW3-Partner-Id does not match partnerId");
        assert(event.partnerId === partner().partnerId, "partnerId does not match the manifest");
      },
    },
    {
      id: "state.cancel-after-settled",
      level: 2,
      title: "Settled conversion cannot be canceled",
      run: async () => {
        const { conversionId } = settledConversion();
        const response = await call("POST", `/v1/conversions/${conversionId}/cancel`, {});
        expectProblem(response, 409, "MW3_INVALID_STATE_TRANSITION");
      },
    },
    {
      id: "state.reverse",
      level: 2,
      title: "Settled conversion can be reversed once, returning the points",
      run: async () => {
        const { conversionId, amountIn } = settledConversion();
        const before = await readBalance();
        const receipt = receiptFrom(await call("POST", `/v1/conversions/${conversionId}/reverse`, {}), 202);
        assert(
          receipt.state === "REVERSAL_PENDING" || receipt.state === "REVERSED",
          `Expected REVERSAL_PENDING or REVERSED, got ${receipt.state}`,
        );
        await waitForState(conversionId, "REVERSED");
        const returned = (await readBalance()) - before;
        assert(returned === BigInt(amountIn), `Returned ${returned} instead of ${amountIn}`);
        const again = await call("POST", `/v1/conversions/${conversionId}/reverse`, {});
        expectProblem(again, 409, "MW3_INVALID_STATE_TRANSITION");
      },
    },
  ];

  // --- Run ------------------------------------------------------------------

  const results: ConformanceResult[] = [];
  const effectiveLevel = (): ConformanceLevel => options.level ?? (manifest?.conformanceLevel === 1 ? 1 : 2);
  for (const { run, ...check } of checks) {
    if (check.level > effectiveLevel()) {
      results.push({ ...check, status: "skipped", detail: `Level ${check.level} was not selected`, durationMs: 0 });
      continue;
    }
    const startedAt = performance.now();
    const finish = (status: ConformanceResult["status"], detail?: string) =>
      results.push({
        ...check,
        status,
        ...(detail !== undefined && { detail }),
        durationMs: Math.round(performance.now() - startedAt),
      });
    try {
      await run();
      finish("passed");
    } catch (error) {
      finish(error instanceof SkipCheck ? "skipped" : "failed", messageOf(error));
    }
  }

  const count = (status: ConformanceResult["status"]) => results.filter((r) => r.status === status).length;
  return {
    baseUrl,
    ...(manifest && { partnerId: manifest.partnerId }),
    level: effectiveLevel(),
    passed: count("passed"),
    failed: count("failed"),
    skipped: count("skipped"),
    results,
  };
}
