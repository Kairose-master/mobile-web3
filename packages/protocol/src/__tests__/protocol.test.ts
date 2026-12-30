import { existsSync, readFileSync } from "node:fs";
import { keccak256, recoverAddress, stringToBytes, verifyTypedData, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it } from "vitest";
import * as p from "../index.js";

const KEY: Hex = `0x${"11".repeat(32)}`;
const OTHER_KEY: Hex = `0x${"22".repeat(32)}`;
const owner = privateKeyToAccount(KEY).address;
const other = privateKeyToAccount(OTHER_KEY).address;
const b32 = (byte: string): Hex => `0x${byte.repeat(32)}`;
const NOW = 1_800_000_000;
const params = { chainId: 31337, verifyingContract: other, partnerId: "starlight-quest" };
const options = { ...params, nowSec: NOW };
const domain = p.buildApp2AppDomain(params);

const quoteBody: Omit<p.ProtocolQuote, "quoteHash"> = {
  protocolVersion: "1.0",
  quoteId: "q-1",
  partnerId: params.partnerId,
  direction: "outbound",
  userId: "user-1",
  assetSymbol: "STAR",
  amountIn: "1000",
  amountOut: "1000000000000000000",
  rateNumerator: "1",
  rateDenominator: "1",
  appPoolAddress: other,
  issuedAt: NOW,
  expiresAt: NOW + 60,
};
const quote: p.ProtocolQuote = { ...quoteBody, quoteHash: p.hashQuote(quoteBody) };

const approvalMessage: p.OwnerApprovalMessage = {
  conversionId: b32("aa"),
  quoteHash: quote.quoteHash,
  partnerIdHash: domain.salt,
  owner,
  agent: other,
  agentIdHash: p.agentIdHash("agent-1"),
  direction: 0,
  amountIn: quote.amountIn,
  amountOut: quote.amountOut,
  recipient: owner,
  nonce: "1",
  deadline: NOW + 60,
};
const mandateMessage: p.DelegationMandateMessage = {
  mandateId: b32("bb"),
  partnerIdHash: domain.salt,
  owner,
  agentIdHash: p.agentIdHash("agent-1"),
  maxPerTxOkrwMinor: "100",
  maxWindowOkrwMinor: "150",
  windowSeconds: 3600,
  allowedDirections: 1,
  nonce: "2",
  expiresAt: NOW + 86_400,
};
const revocationMessage: p.RevocationMessage = {
  targetId: mandateMessage.mandateId,
  targetKind: 0,
  owner,
  nonce: "3",
  revokedAt: NOW,
};

const signApproval = (message = approvalMessage) => p.signOwnerApproval({ privateKey: KEY, domain, message });
const signMandate = (message = mandateMessage) => p.signDelegationMandate({ privateKey: KEY, domain, message });
const signRevoke = () => p.signRevocation({ privateKey: KEY, domain, message: revocationMessage, reason: "lost phone" });

function thrownCode(fn: () => unknown): string | undefined {
  try {
    fn();
  } catch (error) {
    if (error instanceof p.ProtocolException) return error.code;
    throw error;
  }
  return undefined;
}

describe("schemas", () => {
  it.each(Object.entries(p.PROTOCOL_SCHEMAS))("embedded %s schema matches docs/spec", (name, schema) => {
    const file = new URL(`../../../../docs/spec/v1/schemas/${name}.schema.json`, import.meta.url);
    if (!existsSync(file)) return; // Outside the monorepo there is no spec to compare with.
    expect(schema).toEqual(JSON.parse(readFileSync(file, "utf8")));
  });

  it("accepts a valid example of each object and rejects changes to it", async () => {
    const approval = await signApproval();
    const receipt: p.ProtocolReceipt = {
      protocolVersion: "1.0",
      receiptId: "r-1",
      conversionId: approvalMessage.conversionId,
      partnerId: params.partnerId,
      state: "SETTLED",
      quoteHash: quote.quoteHash,
      owner,
      agentId: "agent-1",
      direction: "outbound",
      amountIn: quote.amountIn,
      amountOut: quote.amountOut,
      recipient: owner,
      createdAt: NOW,
      updatedAt: NOW,
      signerKid: "k1",
      signature: approval.signature,
    };
    const manifest: p.PartnerManifest = {
      protocolVersion: "1.0",
      partnerId: params.partnerId,
      displayName: "Starlight Quest",
      assetSymbol: "STAR",
      assetDecimals: 0,
      okrwDecimals: 18,
      chainId: params.chainId,
      verifyingContract: params.verifyingContract,
      partnerIdHash: domain.salt,
      keys: [{ kid: "k1", algorithm: "secp256k1", publicKey: "0x04", status: "active", validFrom: NOW }],
      capabilities: ["convert.outbound"],
      conformanceLevel: 1,
      webhookPublicEndpoints: ["https://partner.example.com/hooks"],
    };
    const request: p.ConversionRequest = {
      protocolVersion: "1.0",
      conversionId: approvalMessage.conversionId,
      partnerId: params.partnerId,
      quoteId: quote.quoteId,
      quoteHash: quote.quoteHash,
      direction: "outbound",
      userId: "user-1",
      agentId: "agent-1",
      amountIn: quote.amountIn,
      amountOut: quote.amountOut,
      recipient: owner,
      approval,
      requestedAt: NOW,
    };
    const event: p.WebhookEvent = {
      protocolVersion: "1.0",
      eventId: "e-1",
      eventType: "conversion.state_changed",
      partnerId: params.partnerId,
      occurredAt: NOW,
      data: { state: "SETTLED" },
    };
    const cases: [(value: unknown) => p.ValidationResult, object, object][] = [
      [p.validatePartnerManifest, manifest, { webhookPublicEndpoints: ["not a uri"] }],
      [p.validateQuote, quote, { rateDenominator: "0" }],
      [p.validateConversionRequest, request, { direction: "inbound" }],
      [p.validateOwnerApproval, approval, { signature: "0x00" }],
      [p.validateDelegationMandate, await signMandate(), { message: { ...mandateMessage, allowedDirections: 4 } }],
      [p.validateRevocation, await signRevoke(), { message: { ...revocationMessage, targetKind: 3 } }],
      [p.validateReceipt, receipt, { state: "DONE" }],
      [p.validateWebhookEvent, event, { eventType: "unknown" }],
      [p.validateError, p.createProtocolError("MW3_NOT_FOUND", "x"), { status: 400 }],
    ];
    for (const [validate, value, change] of cases) {
      expect(validate(value)).toEqual({ valid: true });
      expect(validate({ ...value, ...change })).toEqual({ valid: false, errors: expect.arrayContaining([expect.any(String)]) });
      expect(validate({ ...value, extra: true }).valid).toBe(false);
      expect(validate(null).valid).toBe(false);
    }
  });
});

describe("hashing", () => {
  it("hashes IDs as UTF-8, including IDs that look like hex", () => {
    expect(p.partnerIdHash("0xab")).toBe(keccak256(stringToBytes("0xab")));
    expect(p.partnerIdHash("0xab")).not.toBe(keccak256("0xab"));
    expect(domain.salt).toBe(p.partnerIdHash(params.partnerId));
  });

  it("hashes canonical quote JSON regardless of key order, quoteHash or undefined members", () => {
    const reversed = Object.fromEntries(Object.entries(quote).reverse()) as unknown as p.ProtocolQuote;
    expect(p.hashQuote(reversed)).toBe(quote.quoteHash);
    expect(p.hashQuote({ ...quote, bonusAmountOut: undefined })).toBe(quote.quoteHash);
    expect(p.hashQuote({ ...quote, amountOut: "2" })).not.toBe(quote.quoteHash);
    expect(p.hashQuote(quoteBody)).toBe(
      keccak256(stringToBytes(JSON.stringify(quoteBody, Object.keys(quoteBody).sort()))),
    );
    expect(thrownCode(() => p.hashQuote({ ...quote, issuedAt: NaN }))).toBe("MW3_INVALID_SCHEMA");
    expect(thrownCode(() => p.hashQuote({ ...quote, userId: "\ud800" }))).toBe("MW3_INVALID_SCHEMA");
  });
});

describe("EIP-712", () => {
  it("verifies an approval, through its deadline and with any address case", async () => {
    const approval = await signApproval();
    expect(await p.verifyOwnerApproval(approval, options)).toEqual({ valid: true });
    expect(await p.verifyOwnerApproval(approval, { ...options, nowSec: approvalMessage.deadline })).toEqual({ valid: true });
    const upper = `0x${owner.slice(2).toUpperCase()}` as Hex;
    const recased = { ...approval, message: { ...approval.message, owner: upper, recipient: upper } };
    expect(await p.verifyOwnerApproval(recased, options)).toEqual({ valid: true });
  });

  it("agrees with viem's own typed-data verifier", async () => {
    const { signature } = await signApproval();
    const message = {
      ...approvalMessage,
      amountIn: BigInt(approvalMessage.amountIn),
      amountOut: BigInt(approvalMessage.amountOut),
      nonce: 1n,
      deadline: BigInt(approvalMessage.deadline),
    };
    const typed = { domain, types: p.EIP712_TYPES, primaryType: "OwnerApproval", message } as const;
    expect(await verifyTypedData({ address: owner, ...typed, signature })).toBe(true);
  });

  it.each([
    ["chainId", { chainId: 1 }],
    ["verifyingContract", { verifyingContract: owner }],
    ["salt", { partnerId: "another-partner" }],
  ])("rejects a different %s", async (field, change) => {
    const expected = { valid: false, code: "MW3_DOMAIN_MISMATCH", error: expect.stringContaining(field) };
    expect(await p.verifyOwnerApproval(await signApproval(), { ...options, ...change })).toEqual(expected);
    expect(await p.verifyDelegationMandate(await signMandate(), { ...options, ...change })).toEqual(expected);
    expect(await p.verifyRevocation(await signRevoke(), { ...options, ...change })).toEqual(expected);
  });

  it("rejects a wrong domain name and a mismatched partnerIdHash", async () => {
    const approval = await signApproval();
    const renamed = { ...approval, domain: { ...domain, name: "Evil" } } as unknown as p.OwnerApprovalEnvelope;
    expect((await p.verifyOwnerApproval(renamed, options)).valid).toBe(false);
    const wrongPartner = { ...approval, message: { ...approvalMessage, partnerIdHash: b32("cc") } };
    expect(await p.verifyOwnerApproval(wrongPartner, options)).toMatchObject({ code: "MW3_DOMAIN_MISMATCH" });
  });

  it("rejects expired approvals and mandates", async () => {
    const late = { ...options, nowSec: mandateMessage.expiresAt + 1 };
    expect(await p.verifyOwnerApproval(await signApproval(), late)).toMatchObject({ code: "MW3_APPROVAL_EXPIRED" });
    expect(await p.verifyDelegationMandate(await signMandate(), late)).toMatchObject({ code: "MW3_APPROVAL_EXPIRED" });
  });

  it.each([
    { amountOut: "2" },
    { recipient: other },
    { direction: 1 as const },
    { nonce: "9" },
    { deadline: NOW + 61 },
    { owner: other },
    { amountIn: "9".repeat(78) },
  ])("rejects a tampered approval: %o", async (change) => {
    const approval = await signApproval();
    const tampered = { ...approval, message: { ...approval.message, ...change } };
    expect(await p.verifyOwnerApproval(tampered, options)).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
  });

  it("rejects malformed envelopes, unrecoverable signatures and ed25519", async () => {
    const approval = await signApproval();
    const verify = (change: object) => p.verifyOwnerApproval({ ...approval, ...change }, options);
    expect(await verify({ message: {} })).toMatchObject({ code: "MW3_INVALID_SCHEMA" });
    expect(await verify({ signature: `0x${"00".repeat(65)}` })).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
    expect(await verify({ scheme: "ed25519", signature: `0x${"00".repeat(64)}` })).toMatchObject({
      code: "MW3_INVALID_SIGNATURE",
    });
  });

  describe("canonical signatures", () => {
    const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
    const join = (r: string, s: bigint, v: number): Hex =>
      `0x${r}${s.toString(16).padStart(64, "0")}${v.toString(16).padStart(2, "0")}`;
    const parse = (signature: string) => ({
      r: signature.slice(2, 66),
      s: BigInt(`0x${signature.slice(66, 130)}`),
      v: Number.parseInt(signature.slice(130), 16),
    });
    // Two approvals whose signatures have v=27 and v=28, so both recovery values are covered.
    const approvalWithV = async (v: number) => {
      for (let nonce = 1; nonce <= 64; nonce++) {
        const approval = await signApproval({ ...approvalMessage, nonce: String(nonce) });
        if (parse(approval.signature).v === v) return approval;
      }
      throw new Error(`No signature with v=${v}`);
    };

    it.each([27, 28])("rejects the high-s twin of a v=%i signature", async (originalV) => {
      const approval = await approvalWithV(originalV);
      const { r, s, v } = parse(approval.signature);
      const signature = join(r, N - s, v === 27 ? 28 : 27);
      // The twin recovers to the owner, so only the canonical check can reject it.
      const digest = p.hashOwnerApproval(domain, approval.message);
      expect(await recoverAddress({ hash: digest, signature })).toBe(owner);
      expect(await p.verifyOwnerApproval(approval, options)).toEqual({ valid: true });
      expect(await p.verifyOwnerApproval({ ...approval, signature }, options)).toEqual({
        valid: false,
        code: "MW3_INVALID_SIGNATURE",
        error: expect.stringContaining("Signature s"),
      });
    });

    it.each([0, 1])("rejects v=%i", async (parity) => {
      const approval = await approvalWithV(27 + parity);
      const { r, s } = parse(approval.signature);
      const signature = join(r, s, parity);
      const digest = p.hashOwnerApproval(domain, approval.message);
      expect(await recoverAddress({ hash: digest, signature })).toBe(owner);
      expect(await p.verifyOwnerApproval({ ...approval, signature }, options)).toEqual({
        valid: false,
        code: "MW3_INVALID_SIGNATURE",
        error: expect.stringContaining("Signature v"),
      });
    });

    it("rejects s=0, and leaves a wrong length to the schema", async () => {
      const approval = await signApproval();
      const { r, v } = parse(approval.signature);
      const verify = (signature: Hex) => p.verifyOwnerApproval({ ...approval, signature }, options);
      expect(await verify(join(r, 0n, v))).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
      expect(await verify(approval.signature.slice(0, -2) as Hex)).toMatchObject({ code: "MW3_INVALID_SCHEMA" });
    });

    it("applies the same rules to mandates and revocations", async () => {
      const mandate = await signMandate();
      const revocation = await signRevoke();
      const variants = (signature: Hex): Hex[] => {
        const { r, s, v } = parse(signature);
        return [join(r, N - s, v === 27 ? 28 : 27), join(r, s, v - 27)];
      };
      for (const signature of variants(mandate.signature)) {
        expect(await p.verifyDelegationMandate({ ...mandate, signature }, options)).toMatchObject({
          code: "MW3_INVALID_SIGNATURE",
        });
      }
      for (const signature of variants(revocation.signature)) {
        expect(await p.verifyRevocation({ ...revocation, signature }, params)).toMatchObject({
          code: "MW3_INVALID_SIGNATURE",
        });
      }
    });
  });

  it("verifies mandates and revocations, and rejects tampering", async () => {
    const mandate = await signMandate();
    expect(await p.verifyDelegationMandate(mandate, options)).toEqual({ valid: true });
    mandate.message = { ...mandate.message, maxPerTxOkrwMinor: "999" };
    expect(await p.verifyDelegationMandate(mandate, options)).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });

    const revocation = await signRevoke();
    expect(await p.verifyRevocation(revocation, params)).toEqual({ valid: true });
    revocation.message = { ...revocation.message, targetId: b32("dd") };
    expect(await p.verifyRevocation(revocation, params)).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
  });

  it("refuses to sign for another owner or partner", async () => {
    const wrongKey = p.signOwnerApproval({ privateKey: OTHER_KEY, domain, message: approvalMessage });
    await expect(wrongKey).rejects.toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
    await expect(signApproval({ ...approvalMessage, partnerIdHash: b32("cc") })).rejects.toMatchObject({
      code: "MW3_DOMAIN_MISMATCH",
    });
  });
});

describe("state machine", () => {
  const allowed: Record<string, string[]> = {
    QUOTED: ["REQUESTED", "EXPIRED"],
    REQUESTED: ["AWAITING_OWNER_APPROVAL", "APPROVED", "REJECTED", "EXPIRED", "CANCELED"],
    AWAITING_OWNER_APPROVAL: ["APPROVED", "REJECTED", "EXPIRED", "CANCELED"],
    APPROVED: ["HELD", "ESCROWED", "CANCELED", "EXPIRED"],
    HELD: ["SETTLING", "RELEASED"],
    ESCROWED: ["SETTLING", "REFUNDED"],
    SETTLING: ["SETTLED", "RELEASED", "REFUNDED"],
    SETTLED: ["REVERSAL_PENDING"],
    REVERSAL_PENDING: ["REVERSED"],
  };
  const states = Object.keys(p.ALLOWED_TRANSITIONS) as p.ConversionState[];

  it("allows exactly the contract's transitions", () => {
    expect(states).toHaveLength(15);
    for (const from of states) {
      for (const to of states) {
        const ok = allowed[from]?.includes(to) ?? false;
        expect(p.isValidTransition(from, to), `${from} -> ${to}`).toBe(ok);
        expect(thrownCode(() => p.assertValidTransition(from, to))).toBe(ok ? undefined : "MW3_INVALID_STATE_TRANSITION");
      }
    }
    expect(p.isValidTransition("constructor" as p.ConversionState, "SETTLED")).toBe(false);
  });

  it("identifies terminal states", () => {
    expect(states.filter(p.isTerminalState).sort()).toEqual(
      ["CANCELED", "EXPIRED", "REFUNDED", "REJECTED", "RELEASED", "REVERSED", "SETTLED"],
    );
  });
});

describe("errors", () => {
  it("builds a schema-valid problem for all 18 codes", () => {
    const codes = Object.keys(p.MW3_ERROR_CODES) as p.Mw3ErrorCode[];
    expect(codes).toHaveLength(18);
    for (const code of codes) {
      const problem = p.createProtocolError(code, "detail", { instance: "/v1/quotes", requestId: "req-1" });
      expect(p.validateError(problem), code).toEqual({ valid: true });
    }
  });

  it("serializes ProtocolException as its problem object", () => {
    const error = new p.ProtocolException("MW3_RATE_LIMITED", "slow down");
    expect(error).toMatchObject({ message: "slow down", status: 429, retryable: true });
    expect(JSON.parse(JSON.stringify(error))).toEqual(p.createProtocolError("MW3_RATE_LIMITED", "slow down"));
  });
});

describe("webhooks", () => {
  const secret = "whsec";
  const rawBody = '{"hello":"안녕"}';
  const signatureHeader = p.signWebhook(secret, rawBody, NOW);
  const verify = (change: Partial<p.VerifyWebhookParams> = {}) =>
    p.verifyWebhook({ secret, rawBody, signatureHeader, nowSec: NOW, ...change });

  it("matches an independently computed HMAC", () => {
    // printf '1800000000.{}' | openssl dgst -sha256 -hmac whsec
    expect(p.signWebhook(secret, "{}", NOW)).toBe("t=1800000000,v1=77b7eef0d31630eb2979f9c5a7773983688ccf849f9d5a79d0a01c0a8bbaffa0");
  });

  it("accepts valid string and byte bodies within the tolerance", () => {
    expect(verify()).toEqual({ valid: true });
    expect(verify({ rawBody: new TextEncoder().encode(rawBody) })).toEqual({ valid: true });
    expect(verify({ nowSec: NOW + 300 })).toEqual({ valid: true });
    expect(verify({ nowSec: NOW - 300 })).toEqual({ valid: true });
  });

  it.each([
    ["body", { rawBody: "{}" }],
    ["secret", { secret: "other" }],
    ["timestamp", { signatureHeader: signatureHeader.replace(`t=${NOW}`, `t=${NOW + 1}`) }],
    ["empty header", { signatureHeader: "" }],
    ["short signature", { signatureHeader: `t=${NOW},v1=ab` }],
    ["old timestamp", { nowSec: NOW + 301 }],
    ["future timestamp", { nowSec: NOW - 301 }],
    ["custom tolerance", { nowSec: NOW + 11, toleranceSec: 10 }],
    ["NaN clock", { nowSec: NaN }],
  ])("rejects a bad %s", (_name, change) => {
    expect(verify(change)).toMatchObject({ valid: false, code: "MW3_INVALID_SIGNATURE" });
  });

  it("refuses an empty secret", () => {
    expect(() => p.signWebhook("", rawBody, NOW)).toThrow(TypeError);
    expect(() => verify({ secret: "" })).toThrow(TypeError);
  });
});

describe("MandateTracker", () => {
  const spend = (change: Partial<p.MandateSpend> = {}): p.MandateSpend => ({
    mandateId: mandateMessage.mandateId,
    agentIdHash: mandateMessage.agentIdHash,
    partnerIdHash: mandateMessage.partnerIdHash,
    direction: "outbound",
    amountOkrwMinor: 100n,
    nowSec: NOW,
    ...change,
  });
  const create = (change: Partial<p.DelegationMandateMessage> = {}) => {
    const tracker = new p.MandateTracker();
    tracker.register({ ...mandateMessage, ...change });
    return tracker;
  };
  const code = (tracker: p.MandateTracker, change: Partial<p.MandateSpend> = {}) =>
    thrownCode(() => tracker.consume(spend(change)));

  it("enforces the per-transaction cap", () => {
    expect(code(create(), { amountOkrwMinor: 101n })).toBe("MW3_LIMIT_EXCEEDED");
    expect(code(create(), { amountOkrwMinor: 100n })).toBeUndefined();
  });

  it("enforces the sliding window and does not record checks or failures", () => {
    const tracker = create();
    expect(tracker.check(spend())).toEqual({ valid: true });
    expect(code(tracker)).toBeUndefined();
    expect(code(tracker, { amountOkrwMinor: 51n })).toBe("MW3_LIMIT_EXCEEDED");
    expect(code(tracker, { amountOkrwMinor: 50n, nowSec: NOW + 1800 })).toBeUndefined();
    expect(code(tracker, { amountOkrwMinor: 1n, nowSec: NOW + 3599 })).toBe("MW3_LIMIT_EXCEEDED");
    // The first spend leaves the window at 3600s; the second still counts.
    expect(code(tracker, { amountOkrwMinor: 100n, nowSec: NOW + 3600 })).toBeUndefined();
    expect(code(tracker, { amountOkrwMinor: 1n, nowSec: NOW + 3600 })).toBe("MW3_LIMIT_EXCEEDED");
  });

  it("enforces directions", () => {
    expect(code(create(), { direction: "inbound" })).toBe("MW3_OWNER_APPROVAL_REQUIRED");
    expect(code(create({ allowedDirections: 2 }))).toBe("MW3_OWNER_APPROVAL_REQUIRED");
    expect(code(create({ allowedDirections: 3 }), { direction: "inbound" })).toBeUndefined();
  });

  it("enforces expiry, agent, partner, amount and registration", () => {
    expect(code(create(), { nowSec: mandateMessage.expiresAt })).toBeUndefined();
    expect(code(create(), { nowSec: mandateMessage.expiresAt + 1 })).toBe("MW3_APPROVAL_EXPIRED");
    expect(code(create(), { agentIdHash: b32("cc") })).toBe("MW3_OWNER_APPROVAL_REQUIRED");
    expect(code(create(), { partnerIdHash: b32("cc") })).toBe("MW3_DOMAIN_MISMATCH");
    expect(code(create(), { amountOkrwMinor: -1n })).toBe("MW3_INVALID_SCHEMA");
    expect(code(new p.MandateTracker())).toBe("MW3_NOT_FOUND");
  });

  it("revokes only for the mandate owner, and stays revoked", () => {
    const tracker = create();
    expect(thrownCode(() => tracker.applyRevocation({ ...revocationMessage, owner: other }))).toBe("MW3_INVALID_SIGNATURE");
    expect(thrownCode(() => tracker.applyRevocation({ ...revocationMessage, targetKind: 1 }))).toBe("MW3_INVALID_SCHEMA");
    expect(tracker.isRevoked(mandateMessage.mandateId)).toBe(false);
    tracker.applyRevocation(revocationMessage);
    expect(code(tracker)).toBe("MW3_MANDATE_REVOKED");
    tracker.register(mandateMessage);
    expect(code(tracker)).toBe("MW3_MANDATE_REVOKED");
  });

  it("keeps spending on re-registration and rejects changed terms", () => {
    const tracker = create();
    tracker.consume(spend());
    tracker.register(mandateMessage);
    expect(code(tracker)).toBe("MW3_LIMIT_EXCEEDED");
    expect(thrownCode(() => tracker.register({ ...mandateMessage, maxPerTxOkrwMinor: "9999" }))).toBe("MW3_NONCE_REPLAY");
  });
});
