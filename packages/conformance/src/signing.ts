import {
  agentIdHash,
  buildApp2AppDomain,
  DIRECTION_CODE,
  hashOwnerApproval,
  PROTOCOL_VERSION,
  REVOCATION_TARGET_KIND,
  signDelegationMandate,
  signOwnerApproval,
  signRevocation,
  type AllowedDirections,
  type ConversionRequest,
  type DelegationMandateEnvelope,
  type DomainParams,
  type OwnerApprovalEnvelope,
  type ProtocolQuote,
  type RevocationEnvelope,
} from "@mobile-web3/protocol";
import type { Address, Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";

// TEST-ONLY. DO NOT USE IN PRODUCTION.
// These are the publicly known Anvil/Hardhat development keys #0 and #1. Anyone
// can sign with them, and anything sent to their addresses can be stolen.

/** TEST-ONLY, DO NOT USE IN PRODUCTION: Anvil account #0, the asset owner. */
export const TEST_ONLY_OWNER: { privateKey: Hex; address: Address } = {
  privateKey: "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80",
  address: "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
};

/** TEST-ONLY, DO NOT USE IN PRODUCTION: Anvil account #1, the agent. */
export const TEST_ONLY_AGENT: { privateKey: Hex; address: Address } = {
  privateKey: "0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d",
  address: "0x70997970C51812dc3A010C7d01b50e0d17dc79C8",
};

export const TEST_AGENT_ID = "agent.conformance";
export const DEMO_USER_ID = "user-demo";

export interface ConversionInput {
  conversionId: Hex;
  nonce: string;
  nowSec: number;
  deadline?: number;
  mandateId?: Hex;
}

/** Builds a request for this quote with a valid approval from the test owner. */
export async function buildConversionRequest(
  params: DomainParams,
  quote: ProtocolQuote,
  input: ConversionInput,
): Promise<ConversionRequest> {
  const { conversionId, nonce, nowSec, deadline = nowSec + 300, mandateId } = input;
  const recipient = TEST_ONLY_OWNER.address;
  const domain = buildApp2AppDomain(params);
  const approval = await signOwnerApproval({
    privateKey: TEST_ONLY_OWNER.privateKey,
    domain,
    message: {
      conversionId,
      quoteHash: quote.quoteHash,
      partnerIdHash: domain.salt,
      owner: TEST_ONLY_OWNER.address,
      agent: TEST_ONLY_AGENT.address,
      agentIdHash: agentIdHash(TEST_AGENT_ID),
      direction: DIRECTION_CODE[quote.direction],
      amountIn: quote.amountIn,
      amountOut: quote.amountOut,
      recipient,
      nonce,
      deadline,
    },
  });
  return {
    protocolVersion: PROTOCOL_VERSION,
    conversionId,
    partnerId: quote.partnerId,
    quoteId: quote.quoteId,
    quoteHash: quote.quoteHash,
    direction: quote.direction,
    userId: quote.userId,
    agentId: TEST_AGENT_ID,
    amountIn: quote.amountIn,
    amountOut: quote.amountOut,
    recipient,
    approval,
    ...(mandateId !== undefined && { mandateId }),
    requestedAt: nowSec,
  };
}

/** The agent signs in the owner's name. */
export async function forgeWithAgentKey(approval: OwnerApprovalEnvelope): Promise<OwnerApprovalEnvelope> {
  const agent = privateKeyToAccount(TEST_ONLY_AGENT.privateKey);
  return { ...approval, signature: await agent.sign({ hash: hashOwnerApproval(approval.domain, approval.message) }) };
}

/** Raises amountOut by one minor unit after signing, in the request and the approval. */
export function tamperAmount(request: ConversionRequest): ConversionRequest {
  const amountOut = (BigInt(request.amountOut) + 1n).toString();
  const { approval } = request;
  return { ...request, amountOut, approval: { ...approval, message: { ...approval.message, amountOut } } };
}

/** Domains that differ from the partner's in exactly one field. */
export const FOREIGN_DOMAINS = {
  "wrong-chain-id": (p: DomainParams): DomainParams => ({ ...p, chainId: p.chainId + 1 }),
  "wrong-verifying-contract": (p: DomainParams): DomainParams => ({
    ...p,
    verifyingContract: "0x000000000000000000000000000000000000dEaD",
  }),
  "wrong-partner-id": (p: DomainParams): DomainParams => ({ ...p, partnerId: `${p.partnerId}.other` }),
};

export interface MandateInput {
  mandateId: Hex;
  nonce: string;
  nowSec: number;
  maxPerTxOkrwMinor: string;
  maxWindowOkrwMinor: string;
  allowedDirections?: AllowedDirections;
}

/** A one-hour mandate from the test owner to the test agent. */
export function buildMandate(params: DomainParams, input: MandateInput): Promise<DelegationMandateEnvelope> {
  const { nowSec, allowedDirections = 1, ...limits } = input;
  const domain = buildApp2AppDomain(params);
  return signDelegationMandate({
    privateKey: TEST_ONLY_OWNER.privateKey,
    domain,
    message: {
      ...limits,
      partnerIdHash: domain.salt,
      owner: TEST_ONLY_OWNER.address,
      agentIdHash: agentIdHash(TEST_AGENT_ID),
      windowSeconds: 3600,
      allowedDirections,
      expiresAt: nowSec + 3600,
    },
  });
}

export function buildRevocation(
  params: DomainParams,
  input: { targetId: Hex; targetKind: keyof typeof REVOCATION_TARGET_KIND; nonce: string; nowSec: number },
): Promise<RevocationEnvelope> {
  return signRevocation({
    privateKey: TEST_ONLY_OWNER.privateKey,
    domain: buildApp2AppDomain(params),
    message: {
      targetId: input.targetId,
      targetKind: REVOCATION_TARGET_KIND[input.targetKind],
      owner: TEST_ONLY_OWNER.address,
      nonce: input.nonce,
      revokedAt: input.nowSec,
    },
  });
}
