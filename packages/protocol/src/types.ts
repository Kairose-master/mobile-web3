import type { Address, Hex } from "viem";
import type {
  ConversionState,
  EIP712_DOMAIN_NAME,
  EIP712_DOMAIN_VERSION,
  Mw3ErrorCode,
  PROTOCOL_VERSION,
} from "./constants.js";

// These are JSON wire types: uint256 amounts and nonces are base-10 strings,
// and timestamps are Unix seconds.

export type ProtocolVersion = typeof PROTOCOL_VERSION;
export type ConversionDirection = "outbound" | "inbound";
/** 0 = outbound (app points to OKRW), 1 = inbound (OKRW to app points). */
export type DirectionCode = 0 | 1;
/** Bitmask: 1 = outbound, 2 = inbound, 3 = both. */
export type AllowedDirections = 1 | 2 | 3;
/** 0 = mandate, 1 = approval, 2 = partner_key. */
export type RevocationTargetKind = 0 | 1 | 2;

export interface PartnerKey {
  kid: string;
  algorithm: "Ed25519" | "secp256k1";
  publicKey: string;
  status: "active" | "rotating" | "revoked";
  validFrom: number;
  validUntil?: number;
}

/** Optional metadata for ERC-8004, which is a draft standard. */
export interface Erc8004AgentRegistry {
  /** eip155:{chainId}:{identityRegistry} */
  agentRegistry: string;
  agentId?: string;
}

export interface PartnerManifest {
  protocolVersion: ProtocolVersion;
  partnerId: string;
  displayName: string;
  assetSymbol: string;
  assetDecimals: number;
  okrwDecimals: 18;
  chainId: number;
  verifyingContract: Address;
  partnerIdHash: Hex;
  keys: PartnerKey[];
  capabilities: string[];
  conformanceLevel: 1 | 2 | 3;
  erc8004AgentRegistry?: Erc8004AgentRegistry;
  webhookPublicEndpoints?: string[];
}

export interface ProtocolQuote {
  protocolVersion: ProtocolVersion;
  quoteId: string;
  quoteHash: Hex;
  partnerId: string;
  direction: ConversionDirection;
  userId: string;
  assetSymbol: string;
  amountIn: string;
  amountOut: string;
  rateNumerator: string;
  rateDenominator: string;
  bonusAmountOut?: string;
  appPoolAddress: Address;
  issuedAt: number;
  expiresAt: number;
}

export interface Eip712Domain {
  name: typeof EIP712_DOMAIN_NAME;
  version: typeof EIP712_DOMAIN_VERSION;
  chainId: number;
  verifyingContract: Address;
  /** keccak256(utf8(partnerId)) */
  salt: Hex;
}

export interface OwnerApprovalMessage {
  conversionId: Hex;
  quoteHash: Hex;
  partnerIdHash: Hex;
  owner: Address;
  agent: Address;
  agentIdHash: Hex;
  direction: DirectionCode;
  amountIn: string;
  amountOut: string;
  recipient: Address;
  nonce: string;
  deadline: number;
}

export interface DelegationMandateMessage {
  mandateId: Hex;
  partnerIdHash: Hex;
  owner: Address;
  agentIdHash: Hex;
  maxPerTxOkrwMinor: string;
  maxWindowOkrwMinor: string;
  windowSeconds: number;
  allowedDirections: AllowedDirections;
  nonce: string;
  expiresAt: number;
}

export interface RevocationMessage {
  targetId: Hex;
  targetKind: RevocationTargetKind;
  owner: Address;
  nonce: string;
  revokedAt: number;
}

export interface OwnerApprovalEnvelope {
  protocolVersion: ProtocolVersion;
  scheme: "eip712" | "ed25519";
  domain: Eip712Domain;
  message: OwnerApprovalMessage;
  signature: Hex;
}

export interface DelegationMandateEnvelope {
  protocolVersion: ProtocolVersion;
  domain: Eip712Domain;
  message: DelegationMandateMessage;
  signature: Hex;
}

export interface RevocationEnvelope {
  protocolVersion: ProtocolVersion;
  domain: Eip712Domain;
  message: RevocationMessage;
  signature: Hex;
  /** Not covered by the signature. */
  reason?: string;
}

export interface ConversionRequest {
  protocolVersion: ProtocolVersion;
  conversionId: Hex;
  partnerId: string;
  quoteId: string;
  quoteHash: Hex;
  direction: ConversionDirection;
  userId: string;
  agentId: string;
  erc8004AgentId?: string;
  amountIn: string;
  amountOut: string;
  recipient: Address;
  approval: OwnerApprovalEnvelope;
  mandateId?: Hex;
  requestedAt: number;
}

export interface ProtocolReceipt {
  protocolVersion: ProtocolVersion;
  receiptId: string;
  conversionId: Hex;
  partnerId: string;
  state: ConversionState;
  quoteHash: Hex;
  owner: Address;
  agentId: string;
  direction: ConversionDirection;
  amountIn: string;
  amountOut: string;
  recipient: Address;
  settlementTxHash?: Hex;
  createdAt: number;
  updatedAt: number;
  signerKid: string;
  signature: Hex;
}

export type WebhookEventType =
  | "conversion.state_changed"
  | "mandate.registered"
  | "mandate.revoked"
  | "key.rotated";

export interface WebhookEvent {
  protocolVersion: ProtocolVersion;
  eventId: string;
  eventType: WebhookEventType;
  partnerId: string;
  occurredAt: number;
  data: Record<string, unknown>;
}

/** RFC 9457 Problem Details with protocol extension members. */
export interface ProtocolError {
  type: string;
  title: string;
  status: number;
  detail: string;
  instance?: string;
  code: Mw3ErrorCode;
  retryable: boolean;
  requestId?: string;
}

export type ValidationResult = { valid: true } | { valid: false; errors: string[] };

export type VerificationResult =
  | { valid: true }
  | { valid: false; code: Mw3ErrorCode; error: string };
