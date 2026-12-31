import { afterEach, describe, expect, it } from "vitest";
import {
  PROTOCOL_VERSION,
  validateError,
  validateReceipt,
  verifyOwnerApproval,
  verifyWebhook,
  type ConversionDirection,
  type ProtocolQuote,
  type ProtocolReceipt,
} from "@mobile-web3/protocol";
import type { Hex } from "viem";
import {
  buildConversionRequest,
  buildMandate,
  buildRevocation,
  createErc1271VectorClient,
  createInMemoryAccounts,
  createPartnerServer,
  DEMO_PARTNER,
  DEMO_USER_ID,
  generateTestVectors,
  runConformanceSuite,
  runSelfTest,
  TEST_ONLY_AGENT,
  TEST_ONLY_OWNER,
  VECTOR_NOW,
  vectorServerOptions,
  verifyReceiptSignature,
  type ConversionInput,
  type HttpStep,
  type PartnerServer,
  type PartnerServerOptions,
} from "../index.js";

const servers: PartnerServer[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((server) => server.close()));
});

async function start(options: PartnerServerOptions = {}) {
  const server = createPartnerServer(options);
  servers.push(server);
  return { server, baseUrl: await server.listen() };
}

const id = (n: number): Hex => `0x${n.toString(16).padStart(64, "0")}`;

/** A server on the fixed vector clock, with helpers to drive it. */
async function harness(overrides: PartnerServerOptions = {}) {
  const clock = { now: VECTOR_NOW };
  const { server, baseUrl } = await start({ ...vectorServerOptions(), now: () => clock.now, ...overrides });
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const response = await fetch(baseUrl + path, {
      method,
      headers,
      ...(body !== undefined && { body: typeof body === "string" ? body : JSON.stringify(body) }),
    });
    return { status: response.status, body: (await response.json()) as any };
  };
  const post = (path: string, body?: unknown, headers?: Record<string, string>) => call("POST", path, body, headers);
  const get = (path: string) => call("GET", path);
  const quote = async (direction: ConversionDirection = "outbound", amountIn = "100") =>
    (
      await post("/v1/quotes", {
        protocolVersion: PROTOCOL_VERSION,
        partnerId: DEMO_PARTNER.partnerId,
        direction,
        userId: DEMO_USER_ID,
        amountIn,
      })
    ).body as ProtocolQuote;
  const build = (q: ProtocolQuote, n: number, input: Partial<ConversionInput> = {}) =>
    buildConversionRequest(DEMO_PARTNER, q, { conversionId: id(n), nonce: String(n), nowSec: clock.now, ...input });
  const submit = (request: unknown, key: string) => post("/v1/conversions", request, { "Idempotency-Key": key });
  const balance = async () => BigInt((await get(`/v1/balances/${DEMO_USER_ID}`)).body.balance);
  return { server, baseUrl, clock, post, get, quote, build, submit, balance };
}

describe("conformance suite", () => {
  // Full local HTTP runs can exceed Vitest's default under workspace test concurrency.
  const suiteTimeoutMs = 20_000;

  it("passes every Level 1 and Level 2 check against the reference server", async () => {
    const report = await runSelfTest({ level: 2 });
    expect(report.results.filter((r) => r.status !== "passed")).toEqual([]);
    expect(report).toMatchObject({ level: 2, failed: 0, skipped: 0, partnerId: DEMO_PARTNER.partnerId });
    expect(report.passed).toBe(report.results.length);
  }, suiteTimeoutMs);

  it("skips Level 2 checks at Level 1", async () => {
    const report = await runSelfTest({ level: 1 });
    expect(report).toMatchObject({ level: 1, failed: 0 });
    for (const result of report.results) expect(result.status).toBe(result.level === 1 ? "passed" : "skipped");
  }, suiteTimeoutMs);

  it("takes the signing domain and unit scale from the manifest", async () => {
    const { baseUrl } = await start({
      partner: {
        partnerId: "другой-партнёр",
        chainId: 8453,
        verifyingContract: "0x00000000000000000000000000000000000000AA",
        assetDecimals: 2,
      },
    });
    const report = await runConformanceSuite({ baseUrl: `${baseUrl}/`, level: 2 });
    expect(report.results.filter((r) => r.status !== "passed").map((r) => r.id)).toEqual(["webhook.signed"]);
    expect(report.failed).toBe(0);
  }, suiteTimeoutMs);

  it("passes a server that settles after it responds", async () => {
    const { server, baseUrl } = await start({
      autoSettle: false,
      // Settle shortly after the first status poll for each conversion.
      authorize: (req) => {
        const conversionId = /^\/v1\/conversions\/(0x[0-9a-f]{64})$/.exec(req.url ?? "")?.[1] as Hex | undefined;
        if (conversionId) setTimeout(() => void server.settle(conversionId).catch(() => {}), 20);
        return true;
      },
    });
    const report = await runConformanceSuite({ baseUrl, level: 2 });
    expect(report.results.filter((r) => r.status === "failed")).toEqual([]);
    expect(report.results.filter((r) => r.status === "skipped").map((r) => r.id)).toEqual(["webhook.signed"]);
  }, suiteTimeoutMs);

  it("fails a server whose debit is wrong", async () => {
    const accounts = createInMemoryAccounts({ [DEMO_USER_ID]: { owner: TEST_ONLY_OWNER.address, balance: 10_000n } });
    const { baseUrl } = await start({
      accounts: { ...accounts, debit: (user, points, op) => accounts.debit(user, points + 1n, op) },
    });
    const report = await runConformanceSuite({ baseUrl, level: 1 });
    expect(report.results.filter((r) => r.status === "failed").map((r) => r.id)).toEqual(["conversion.settles"]);
  }, suiteTimeoutMs);

  it("reports an unreachable server as a failure", async () => {
    const { server, baseUrl } = await start();
    await server.close();
    const report = await runConformanceSuite({ baseUrl, level: 2 });
    expect(report).toMatchObject({ passed: 0, failed: 1 });
    expect(report.results[0]).toMatchObject({ id: "manifest.valid", status: "failed" });
  });
});

const vectors = await generateTestVectors();

describe("test vectors", () => {
  it("are deterministic, unique and complete", async () => {
    expect(await generateTestVectors()).toEqual(vectors);
    const ids = vectors.map((v) => v.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining([
        "valid-owner-approval",
        "invalid-signature",
        "tampered-amount",
        "wrong-chain-id",
        "wrong-verifying-contract",
        "wrong-partner-id",
        "expired-approval",
        "valid-erc1271-approval",
        "erc1271-wrong-magic-value",
        "erc1271-reverting-wallet",
        "erc1271-eoa-regression",
        "replayed-nonce",
        "idempotency-replay",
        "idempotency-conflict",
        "over-limit-mandate",
        "revoked-mandate",
        "invalid-state-transition",
        "valid-webhook-signature",
        "invalid-webhook-tampered-body",
      ]),
    );
  });

  async function runSteps(steps: HttpStep[]): Promise<void> {
    const { baseUrl } = await start(vectorServerOptions());
    const bodies: any[] = [];
    for (const { method, path, headers, body, expected } of steps) {
      const response = await fetch(baseUrl + path, { method, headers, body: JSON.stringify(body) });
      const json: any = await response.json();
      bodies.push(json);
      expect(response.status, JSON.stringify(json)).toBe(expected.status);
      if (expected.code) {
        expect(json.code).toBe(expected.code);
        expect(validateError(json)).toEqual({ valid: true });
      }
      if (expected.state) expect(json.state).toBe(expected.state);
      if (expected.sameBodyAsStep !== undefined) expect(json).toEqual(bodies[expected.sameBodyAsStep]);
    }
  }

  it.each(vectors.map((vector) => [vector.id, vector] as const))("%s", async (_id, vector) => {
    if (vector.kind === "http") return runSteps(vector.steps);
    if (vector.kind === "erc1271-owner-approval") {
      const options = { ...vector.options, publicClient: createErc1271VectorClient(vector) };
      expect(await verifyOwnerApproval(vector.envelope, options)).toMatchObject(vector.expected);
      return;
    }
    const result =
      vector.kind === "owner-approval" ? await verifyOwnerApproval(vector.envelope, vector.options) : verifyWebhook(vector);
    expect(result).toMatchObject(vector.expected);
  });
});

describe("ERC-1271 vectors", () => {
  const vector = vectors.find((v) => v.kind === "erc1271-owner-approval" && v.id === "valid-erc1271-approval");
  if (vector?.kind !== "erc1271-owner-approval") throw new Error("Missing vector");
  const options = { ...vector.options, publicClient: createErc1271VectorClient(vector) };

  it("bind the wallet signature to the signed message", async () => {
    const { envelope } = vector;
    const message = { ...envelope.message, amountOut: `${envelope.message.amountOut}0` };
    expect(await verifyOwnerApproval({ ...envelope, message }, options)).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
  });

  it("need a publicClient", async () => {
    expect(await verifyOwnerApproval(vector.envelope, vector.options)).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
  });
});

describe("reference server", () => {
  it("signs receipts that verify against the manifest", async () => {
    const h = await harness();
    const receipt = (await h.submit(await h.build(await h.quote(), 1), "k")).body as ProtocolReceipt;
    expect(validateReceipt(receipt)).toEqual({ valid: true });
    expect(h.server.manifest.keys.map((key) => key.status)).toEqual(["active", "rotating"]);
    expect(verifyReceiptSignature(receipt, h.server.manifest)).toBe(true);
    expect(verifyReceiptSignature({ ...receipt, amountOut: "1" }, h.server.manifest)).toBe(false);
  });

  it("settles and reverses inbound conversions", async () => {
    const h = await harness();
    const before = await h.balance();
    const request = await h.build(await h.quote("inbound", (5n * 10n ** 18n).toString()), 1);
    expect((await h.submit(request, "k")).body).toMatchObject({ state: "SETTLED", amountOut: "50" });
    expect(await h.balance()).toBe(before + 50n);
    expect(await h.post(`/v1/conversions/${id(1)}/reverse`)).toMatchObject({ status: 202, body: { state: "REVERSED" } });
    expect(await h.balance()).toBe(before);
  });

  it("rejects expired quotes, but still replays a finished conversion", async () => {
    const h = await harness();
    const done = await h.build(await h.quote(), 1);
    const late = await h.build(await h.quote(), 2, { deadline: VECTOR_NOW + 1000 });
    const first = await h.submit(done, "k1");
    h.clock.now += 301;
    expect(await h.submit(late, "k2")).toMatchObject({ status: 410, body: { code: "MW3_QUOTE_EXPIRED" } });
    expect(await h.submit(done, "k1")).toEqual(first);
  });

  it("executes concurrent duplicates once", async () => {
    const h = await harness();
    const before = await h.balance();
    const request = await h.build(await h.quote(), 1);
    const sameKey = await Promise.all([1, 2, 3].map(() => h.submit(request, "same")));
    expect(sameKey.map((r) => r.status)).toEqual([201, 201, 201]);
    expect(new Set(sameKey.map((r) => r.body.receiptId)).size).toBe(1);

    const second = await h.build(await h.quote(), 2);
    const otherKeys = await Promise.all([1, 2, 3].map((n) => h.submit(second, `other-${n}`)));
    expect(otherKeys.map((r) => r.status).sort()).toEqual([201, 409, 409]);
    expect(await h.balance()).toBe(before - 200n);
  });

  it("uses each quote once and normalizes nonces", async () => {
    const h = await harness();
    const quote = await h.quote();
    await h.submit(await h.build(quote, 1), "k1");
    expect((await h.submit(await h.build(quote, 2), "k2")).body.code).toBe("MW3_INVALID_STATE_TRANSITION");
    expect((await h.submit(await h.build(await h.quote(), 3, { nonce: "001" }), "k3")).body.code).toBe("MW3_NONCE_REPLAY");
  });

  it("rejects an approval that does not match the stored quote", async () => {
    const h = await harness();
    const quote = await h.quote();
    // Correctly signed by the owner, but for a better price than the partner quoted.
    const request = await h.build({ ...quote, amountOut: `${quote.amountOut}0` }, 1);
    expect(await h.submit(request, "k")).toMatchObject({ status: 400, body: { code: "MW3_INVALID_SCHEMA" } });
  });

  it("rejects an owner who is not linked to the user", async () => {
    const h = await harness({
      accounts: createInMemoryAccounts({ [DEMO_USER_ID]: { owner: TEST_ONLY_AGENT.address, balance: 1_000n } }),
    });
    const response = await h.submit(await h.build(await h.quote(), 1), "k");
    expect(response).toMatchObject({ status: 403, body: { code: "MW3_OWNER_APPROVAL_REQUIRED" } });
  });

  it("lets a request be retried with the same key after a balance rejection", async () => {
    const accounts = createInMemoryAccounts({ [DEMO_USER_ID]: { owner: TEST_ONLY_OWNER.address, balance: 0n } });
    const h = await harness({ accounts });
    const request = await h.build(await h.quote(), 1);
    expect(await h.submit(request, "k")).toMatchObject({ status: 422, body: { code: "MW3_INSUFFICIENT_BALANCE" } });
    await accounts.credit(DEMO_USER_ID, 100n, "top-up");
    expect((await h.submit(request, "k")).body.state).toBe("SETTLED");
  });

  it("returns the points when settlement fails", async () => {
    const errors: unknown[] = [];
    const h = await harness({
      onError: (error) => errors.push(error),
      settlement: {
        payOut: async () => Promise.reject(new Error("RPC down: internal-host")),
        collect: async () => ({}),
      },
    });
    const before = await h.balance();
    const response = await h.submit(await h.build(await h.quote(), 1), "k");
    expect(response).toMatchObject({ status: 502, body: { code: "MW3_SETTLEMENT_FAILED", retryable: true } });
    expect(JSON.stringify(response.body)).not.toContain("internal-host");
    expect(errors).toHaveLength(1);
    expect((await h.get(`/v1/conversions/${id(1)}`)).body.state).toBe("RELEASED");
    expect(await h.balance()).toBe(before);
  });

  it("supports cancel, owner revocation and expiry before a deferred settlement", async () => {
    const h = await harness({ autoSettle: false });
    const before = await h.balance();
    for (const n of [1, 2, 3, 4]) {
      expect((await h.submit(await h.build(await h.quote(), n), `k${n}`)).body.state).toBe("APPROVED");
    }
    const state = async (n: number) => (await h.get(`/v1/conversions/${id(n)}`)).body.state;

    expect((await h.post(`/v1/conversions/${id(1)}/cancel`, { reason: "changed my mind" })).body.state).toBe("CANCELED");
    await expect(h.server.settle(id(1))).rejects.toMatchObject({ code: "MW3_INVALID_STATE_TRANSITION" });

    const revocation = { targetId: id(2), targetKind: "approval", nonce: "1", nowSec: VECTOR_NOW } as const;
    expect((await h.post("/v1/revocations", await buildRevocation(DEMO_PARTNER, revocation))).status).toBe(201);
    expect(await state(2)).toBe("CANCELED");

    expect((await h.server.settle(id(3))).state).toBe("SETTLED");
    h.clock.now += 301;
    await expect(h.server.settle(id(4))).rejects.toMatchObject({ code: "MW3_APPROVAL_EXPIRED" });
    expect(await state(4)).toBe("EXPIRED");
    expect(await h.balance()).toBe(before - 100n);
  });

  it.each(["outbound", "inbound"] as const)("cancels a deferred %s conversion whose mandate was revoked", async (direction) => {
    let transfers = 0;
    const move = async () => {
      transfers++;
      return {};
    };
    const h = await harness({ autoSettle: false, settlement: { payOut: move, collect: move } });
    const before = await h.balance();
    const quote = await h.quote(direction, direction === "outbound" ? "100" : "10000000000000000000");
    const okrw = direction === "outbound" ? quote.amountOut : quote.amountIn;
    const mandate = await buildMandate(DEMO_PARTNER, {
      mandateId: id(99),
      nonce: "1",
      nowSec: VECTOR_NOW,
      allowedDirections: 3,
      maxPerTxOkrwMinor: okrw,
      maxWindowOkrwMinor: okrw,
    });
    expect((await h.post("/v1/mandates", mandate)).status).toBe(201);
    expect((await h.submit(await h.build(quote, 1, { mandateId: id(99) }), "k")).body.state).toBe("APPROVED");

    const revocation = { targetId: id(99), targetKind: "mandate", nonce: "1", nowSec: VECTOR_NOW } as const;
    expect((await h.post("/v1/revocations", await buildRevocation(DEMO_PARTNER, revocation))).status).toBe(201);
    await expect(h.server.settle(id(1))).rejects.toMatchObject({ code: "MW3_MANDATE_REVOKED" });
    expect((await h.get(`/v1/conversions/${id(1)}`)).body.state).toBe("CANCELED");
    expect(await h.balance()).toBe(before);
    expect(transfers).toBe(0);
  });

  it("refuses an approval revoked before it was submitted", async () => {
    const h = await harness();
    const request = await h.build(await h.quote(), 1);
    const revocation = { targetId: id(1), targetKind: "approval", nonce: "1", nowSec: VECTOR_NOW } as const;
    await h.post("/v1/revocations", await buildRevocation(DEMO_PARTNER, revocation));
    expect(await h.submit(request, "k")).toMatchObject({ status: 403, body: { code: "MW3_OWNER_APPROVAL_REQUIRED" } });
  });

  it("enforces the mandate window and keeps it when the mandate is registered again", async () => {
    const h = await harness();
    const quotes = [await h.quote(), await h.quote()];
    const { amountOut } = quotes[0]!;
    const mandate = await buildMandate(DEMO_PARTNER, {
      mandateId: id(99),
      nonce: "1",
      nowSec: VECTOR_NOW,
      maxPerTxOkrwMinor: amountOut,
      maxWindowOkrwMinor: amountOut,
    });
    expect((await h.post("/v1/mandates", mandate)).status).toBe(201);
    expect((await h.submit(await h.build(quotes[0]!, 1, { mandateId: id(99) }), "k1")).status).toBe(201);
    expect((await h.post("/v1/mandates", mandate)).status).toBe(201);
    expect((await h.submit(await h.build(quotes[1]!, 2, { mandateId: id(99) }), "k2")).body.code).toBe("MW3_LIMIT_EXCEEDED");
  });

  it("answers malformed requests with problem details", async () => {
    const h = await harness({ authorize: (req) => req.headers["x-deny"] === undefined });
    const cases = [
      [await h.post("/v1/quotes", "{not json"), 400],
      [await h.post("/v1/quotes", JSON.stringify("x".repeat(70_000))), 400],
      [await h.post("/v1/quotes", "null"), 400],
      [await h.get("/v1/balances/%E0%A4%A"), 400],
      [await h.get("/v1/balances/__proto__"), 404],
      [await h.get("/v1/conversions/0x12"), 400],
      [await h.get("/v1/receipts/nope"), 404],
      [await h.get("/v1/unknown"), 404],
      [await h.post("/v1/manifest"), 404],
      [await h.post("/v1/quotes", {}, { "x-deny": "1" }), 403],
    ] as const;
    for (const [response, status] of cases) {
      expect(response.status, JSON.stringify(response.body)).toBe(status);
      expect(validateError(response.body)).toEqual({ valid: true });
    }
  });
});
