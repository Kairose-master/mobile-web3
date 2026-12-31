import { randomBytes } from "node:crypto";
import { canonicalJson, type PolicyEvaluationRequest } from "@mobile-web3/shared";
import {
  agentIdHash, buildApp2AppDomain, hashQuote, signOwnerApproval, verifyOwnerApproval,
  type DomainParams, type OwnerApprovalEnvelope, type OwnerApprovalMessage, type ProtocolQuote,
} from "@mobile-web3/protocol";
import { keccak256, stringToBytes, zeroAddress, type Address, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";

export type ConsumeApprovalContext = Pick<PolicyEvaluationRequest, "actionType" | "recipient" | "payload" | "callerAgentId" | "appId" | "action" | "amountOkrwMinor" | "now">;
export interface IssueApprovalInput extends ConsumeApprovalContext { ttlSeconds: number }
export type ApprovalFailureCode = "APPROVAL_MALFORMED" | "APPROVAL_UNTRUSTED_ISSUER" | "APPROVAL_BAD_SIGNATURE" |
  "APPROVAL_DOMAIN_MISMATCH" | "APPROVAL_EXPIRED" | "APPROVAL_RECIPIENT_MISMATCH" | "APPROVAL_PAYLOAD_MISMATCH" | "APPROVAL_REPLAYED";
export type ConsumeApprovalResult = { ok: true; nonce: string } | { ok: false; code: ApprovalFailureCode; reason: string };

export type ApprovalDeployment = Pick<DomainParams, "chainId" | "verifyingContract">;
export interface ApprovalVerifierOptions { ownerAddress: Address; deployment: ApprovalDeployment }

/** Isolated namespace for off-chain simulations; production callers supply their own deployment. */
export const SIMULATION_APPROVAL_DEPLOYMENT: ApprovalDeployment = {
  chainId: 31337,
  verifyingContract: "0x000000000000000000000000000000000000a221",
};

const addressPattern = /^0x[0-9a-fA-F]{40}$/;
const hash = (value: unknown) => keccak256(stringToBytes(canonicalJson(value)));

/** The quote is the stored v1 quote, not a quote provided with an approval submission. */
export interface ConversionApprovalPayload {
  quote: ProtocolQuote;
  payer?: Address;
}

function approvalTarget(ctx: ConsumeApprovalContext) {
  if (ctx.action === "value.convert" || ctx.action === "value.convert.inbound" || ctx.action === "a2a.convert") {
    const { quote, payer } = ctx.payload as ConversionApprovalPayload;
    if (!ctx.callerAgentId || !addressPattern.test(ctx.recipient) || ctx.actionType !== "payment") throw new Error("Conversion approval context is incomplete");
    return {
      partnerId: quote.partnerId,
      // The v1 inbound message identifies the pool, not the payer. Bind the simulator's payer in the conversion ID.
      conversionId: hash([quote.direction, quote.partnerId, quote.quoteId, payer?.toLowerCase() ?? null]),
      quoteHash: hashQuote(quote), direction: quote.direction === "outbound" ? 0 as const : 1 as const,
      amountIn: quote.amountIn, amountOut: quote.amountOut, recipient: ctx.recipient.toLowerCase() as Address,
      expiresAt: quote.expiresAt,
    };
  }
  // Non-conversion IFC actions reuse the envelope but not the v1 conversion quote format.
  const partnerId = `ifc:${ctx.appId ?? "local"}`;
  const quoteHash = hash([ctx.actionType, ctx.action ?? null, ctx.recipient, ctx.payload, ctx.amountOkrwMinor?.toString() ?? null]);
  return { partnerId, conversionId: quoteHash, quoteHash, direction: 0 as const,
    amountIn: "0", amountOut: ctx.amountOkrwMinor?.toString() ?? "0",
    recipient: addressPattern.test(ctx.recipient) ? ctx.recipient.toLowerCase() as Address : zeroAddress,
    expiresAt: Number.MAX_SAFE_INTEGER };
}

function approvalFields(ctx: ConsumeApprovalContext, owner: Address, deployment: ApprovalDeployment) {
  const { partnerId, expiresAt, ...target } = approvalTarget(ctx);
  const domain = buildApp2AppDomain({ ...deployment, partnerId });
  const message: Omit<OwnerApprovalMessage, "nonce" | "deadline"> = {
    ...target, partnerIdHash: domain.salt, owner, agent: zeroAddress, agentIdHash: agentIdHash(ctx.callerAgentId ?? ""),
  };
  return { domain, message, partnerId, expiresAt };
}

const fail = (code: ApprovalFailureCode, reason: string): ConsumeApprovalResult => ({ ok: false, code, reason });

/** Verifies against a pinned owner address and deployment. Contains no signing key. */
export class ApprovalVerifier {
  private readonly spentNonces = new Set<string>();
  readonly ownerAddress: Address;
  readonly deployment: ApprovalDeployment;

  constructor({ ownerAddress, deployment }: ApprovalVerifierOptions) {
    if (!addressPattern.test(ownerAddress) || ownerAddress.toLowerCase() === zeroAddress) throw new Error("Invalid owner address");
    if (!addressPattern.test(deployment.verifyingContract) || deployment.verifyingContract.toLowerCase() === zeroAddress ||
      !Number.isSafeInteger(deployment.chainId) || deployment.chainId < 1) throw new Error("Invalid approval deployment");
    this.ownerAddress = ownerAddress.toLowerCase() as Address;
    this.deployment = Object.freeze({ ...deployment });
  }

  isSpent(nonce: string): boolean { return this.spentNonces.has(nonce); }

  async verifyApproval(approval: OwnerApprovalEnvelope, ctx: ConsumeApprovalContext): Promise<ConsumeApprovalResult> {
    try {
      const token = structuredClone(approval);
      const expected = approvalFields(ctx, this.ownerAddress, this.deployment);
      const nowSec = Math.floor((ctx.now ?? Date.now()) / 1000);
      const verified = await verifyOwnerApproval(token, { ...this.deployment, partnerId: expected.partnerId, nowSec });
      if (!verified.valid) {
        switch (verified.code) {
          case "MW3_INVALID_SCHEMA": return fail("APPROVAL_MALFORMED", verified.error);
          case "MW3_DOMAIN_MISMATCH": return fail("APPROVAL_DOMAIN_MISMATCH", verified.error);
          case "MW3_APPROVAL_EXPIRED": return fail("APPROVAL_EXPIRED", verified.error);
          default: return fail("APPROVAL_BAD_SIGNATURE", verified.error);
        }
      }
      const m = token.message;
      if (m.owner.toLowerCase() !== this.ownerAddress) return fail("APPROVAL_UNTRUSTED_ISSUER", "approval signer is not the configured owner");
      const { nonce: wireNonce, deadline, ...signed } = m;
      const nonce = BigInt(wireNonce).toString();
      if (this.isSpent(nonce)) return fail("APPROVAL_REPLAYED", "approval nonce already spent");
      if (nowSec > expected.expiresAt) return fail("APPROVAL_EXPIRED", "the quote expired");
      if (signed.recipient.toLowerCase() !== expected.message.recipient) return fail("APPROVAL_RECIPIENT_MISMATCH", "recipient mismatch");
      for (const key of Object.keys(expected.message) as Array<keyof typeof signed>) {
        const value = signed[key];
        if ((typeof value === "string" && value.startsWith("0x") ? value.toLowerCase() : value) !== expected.message[key]) {
          return fail("APPROVAL_PAYLOAD_MISMATCH", `${key} does not match the request`);
        }
      }
      // Compare with this quote's expiry only after the binding checks: an approval for another quote has its own deadline.
      if (deadline > expected.expiresAt) return fail("APPROVAL_EXPIRED", "approval extends beyond the quote");
      return { ok: true, nonce };
    } catch {
      return fail("APPROVAL_MALFORMED", "invalid approval or request context");
    }
  }

  /** The optional synchronous guard is checked after signature verification and before spending the nonce. */
  async consumeApproval(token: OwnerApprovalEnvelope, ctx: ConsumeApprovalContext, guard?: () => boolean): Promise<ConsumeApprovalResult | undefined> {
    const result = await this.verifyApproval(token, ctx);
    if (!result.ok) return result;
    if (this.isSpent(result.nonce)) return fail("APPROVAL_REPLAYED", "approval nonce already spent");
    if (guard && !guard()) return undefined;
    this.spentNonces.add(result.nonce);
    return result;
  }
}

/** Owner-side signer, or an in-process signer for tests and local demos. */
export class ApprovalAuthority extends ApprovalVerifier {
  readonly #privateKey: Hex;

  constructor(privateKey = generatePrivateKey(), deployment = SIMULATION_APPROVAL_DEPLOYMENT) {
    super({ ownerAddress: privateKeyToAccount(privateKey).address, deployment });
    this.#privateKey = privateKey;
  }

  async issueOneTimeApproval(input: IssueApprovalInput): Promise<OwnerApprovalEnvelope> {
    if (!Number.isFinite(input.ttlSeconds) || input.ttlSeconds <= 0) throw new Error("ttlSeconds must be positive and finite");
    const { domain, message, expiresAt } = approvalFields(input, this.ownerAddress, this.deployment);
    const now = input.now ?? Date.now();
    const deadline = Math.min(expiresAt, Math.floor((now + input.ttlSeconds * 1000) / 1000));
    if (deadline < Math.floor(now / 1000)) throw new Error("quote has expired; request a new quote");
    const nonce = BigInt(`0x${randomBytes(32).toString("hex")}`).toString();
    return signOwnerApproval({ privateKey: this.#privateKey, domain, message: { ...message, nonce, deadline } });
  }
}
