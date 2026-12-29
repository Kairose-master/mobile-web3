import { generateKeyPairSync, randomBytes, randomUUID, sign, verify, createPublicKey, type KeyObject } from "node:crypto";
import { canonicalJson, sha256Hex, type ActionCategory, type OneTimeApprovalToken } from "@mobile-web3/shared";

export interface IssueApprovalInput {
  actionType: ActionCategory;
  recipient: string;
  payload: unknown;
  scope: string;
  ttlSeconds: number;
  now?: number;
}

export interface ConsumeApprovalContext {
  actionType: ActionCategory;
  recipient: string;
  payload: unknown;
  now?: number;
}

export type ApprovalFailureCode =
  | "APPROVAL_MALFORMED"
  | "APPROVAL_UNTRUSTED_ISSUER"
  | "APPROVAL_BAD_SIGNATURE"
  | "APPROVAL_EXPIRED"
  | "APPROVAL_NOT_YET_VALID"
  | "APPROVAL_ACTION_MISMATCH"
  | "APPROVAL_RECIPIENT_MISMATCH"
  | "APPROVAL_PAYLOAD_MISMATCH"
  | "APPROVAL_REPLAYED";

export type ConsumeApprovalResult =
  | { ok: true; nonce: string }
  | { ok: false; code: ApprovalFailureCode; reason: string };

type Unsigned = Omit<OneTimeApprovalToken, "signature">;

function signingBytes(t: Unsigned): Buffer {
  const body: Unsigned = {
    version: t.version, tokenId: t.tokenId, nonce: t.nonce, actionType: t.actionType,
    recipient: t.recipient, payloadHash: t.payloadHash, scope: t.scope,
    issuedAt: t.issuedAt, expiresAt: t.expiresAt, issuerPublicKeyPem: t.issuerPublicKeyPem,
  };
  return Buffer.from(canonicalJson(body), "utf8");
}

/** Issues and consumes Ed25519-signed, single-use approval tokens. Fail-closed. */
export class ApprovalAuthority {
  private readonly privateKey: KeyObject;
  private readonly publicKey: KeyObject;
  readonly publicKeyPem: string;
  private readonly spentNonces = new Set<string>();

  constructor() {
    const { privateKey, publicKey } = generateKeyPairSync("ed25519");
    this.privateKey = privateKey;
    this.publicKey = publicKey;
    this.publicKeyPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  }

  issueOneTimeApproval(input: IssueApprovalInput): OneTimeApprovalToken {
    if (!(input.ttlSeconds > 0) || !Number.isFinite(input.ttlSeconds)) throw new Error("ttlSeconds must be a positive finite number");
    const issuedAt = input.now ?? Date.now();
    const unsigned: Unsigned = {
      version: "1",
      tokenId: randomUUID(),
      nonce: randomBytes(32).toString("hex"),
      actionType: input.actionType,
      recipient: input.recipient,
      payloadHash: sha256Hex(input.payload),
      scope: input.scope,
      issuedAt,
      expiresAt: issuedAt + Math.floor(input.ttlSeconds * 1000),
      issuerPublicKeyPem: this.publicKeyPem,
    };
    const signature = sign(null, signingBytes(unsigned), this.privateKey).toString("base64");
    return { ...unsigned, signature };
  }

  isSpent(nonce: string): boolean {
    return this.spentNonces.has(nonce);
  }

  /** Verifies without consuming. */
  verifyApproval(token: OneTimeApprovalToken, ctx: ConsumeApprovalContext): ConsumeApprovalResult {
    const fail = (code: ApprovalFailureCode, reason: string): ConsumeApprovalResult => ({ ok: false, code, reason });
    try {
      if (!token || token.version !== "1" || typeof token.nonce !== "string" || !token.nonce || typeof token.signature !== "string"
        || typeof token.issuedAt !== "number" || typeof token.expiresAt !== "number") {
        return fail("APPROVAL_MALFORMED", "token is malformed");
      }
      // Only trust our own key, regardless of the PEM embedded in the token.
      let embedded: string;
      try {
        embedded = createPublicKey(token.issuerPublicKeyPem).export({ type: "spki", format: "pem" }).toString();
      } catch {
        return fail("APPROVAL_UNTRUSTED_ISSUER", "issuer key unparseable");
      }
      if (embedded !== this.publicKeyPem) return fail("APPROVAL_UNTRUSTED_ISSUER", "token not issued by this authority");
      const { signature, ...rest } = token;
      const okSig = verify(null, signingBytes(rest), this.publicKey, Buffer.from(signature, "base64"));
      if (!okSig) return fail("APPROVAL_BAD_SIGNATURE", "signature verification failed");
      if (this.spentNonces.has(token.nonce)) return fail("APPROVAL_REPLAYED", "approval nonce already spent");
      const now = ctx.now ?? Date.now();
      if (now >= token.expiresAt) return fail("APPROVAL_EXPIRED", "approval expired");
      if (now < token.issuedAt) return fail("APPROVAL_NOT_YET_VALID", "approval issued in the future");
      if (token.actionType !== ctx.actionType) return fail("APPROVAL_ACTION_MISMATCH", "actionType mismatch");
      if (token.recipient !== ctx.recipient) return fail("APPROVAL_RECIPIENT_MISMATCH", "recipient mismatch");
      if (token.payloadHash !== sha256Hex(ctx.payload)) return fail("APPROVAL_PAYLOAD_MISMATCH", "payload hash mismatch");
      return { ok: true, nonce: token.nonce };
    } catch (e) {
      return fail("APPROVAL_MALFORMED", `verification error: ${(e as Error).message}`);
    }
  }

  consumeApproval(token: OneTimeApprovalToken, ctx: ConsumeApprovalContext): ConsumeApprovalResult {
    const res = this.verifyApproval(token, ctx);
    if (res.ok) this.spentNonces.add(res.nonce);
    return res;
  }
}
