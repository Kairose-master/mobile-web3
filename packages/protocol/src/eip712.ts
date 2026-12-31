import { canonicalJson } from "@mobile-web3/shared";
import { hashTypedData, keccak256, recoverTypedDataAddress, stringToBytes, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { EIP712_DOMAIN_NAME, EIP712_DOMAIN_VERSION, PROTOCOL_VERSION } from "./constants.js";
import { ProtocolException } from "./errors.js";
import { validateDelegationMandate, validateOwnerApproval, validateRevocation } from "./schemas.js";
import type {
  DelegationMandateEnvelope,
  DelegationMandateMessage,
  Eip712Domain,
  OwnerApprovalEnvelope,
  OwnerApprovalMessage,
  ProtocolQuote,
  RevocationEnvelope,
  RevocationMessage,
  ValidationResult,
  VerificationResult,
} from "./types.js";

export const EIP712_TYPES = {
  OwnerApproval: [
    { name: "conversionId", type: "bytes32" },
    { name: "quoteHash", type: "bytes32" },
    { name: "partnerIdHash", type: "bytes32" },
    { name: "owner", type: "address" },
    { name: "agent", type: "address" },
    { name: "agentIdHash", type: "bytes32" },
    { name: "direction", type: "uint8" },
    { name: "amountIn", type: "uint256" },
    { name: "amountOut", type: "uint256" },
    { name: "recipient", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "deadline", type: "uint256" },
  ],
  DelegationMandate: [
    { name: "mandateId", type: "bytes32" },
    { name: "partnerIdHash", type: "bytes32" },
    { name: "owner", type: "address" },
    { name: "agentIdHash", type: "bytes32" },
    { name: "maxPerTxOkrwMinor", type: "uint256" },
    { name: "maxWindowOkrwMinor", type: "uint256" },
    { name: "windowSeconds", type: "uint256" },
    { name: "allowedDirections", type: "uint8" },
    { name: "nonce", type: "uint256" },
    { name: "expiresAt", type: "uint256" },
  ],
  Revocation: [
    { name: "targetId", type: "bytes32" },
    { name: "targetKind", type: "uint8" },
    { name: "owner", type: "address" },
    { name: "nonce", type: "uint256" },
    { name: "revokedAt", type: "uint256" },
  ],
} as const;

/** The part of a viem PublicClient needed to verify EOA, ERC-1271 and ERC-6492 signatures. */
export interface TypedDataVerifier {
  verifyTypedData(parameters: {
    address: Address;
    domain: Record<string, unknown>;
    /** Record<string, readonly { name: string; type: string }[]>. Typed as any because viem's generic PublicClient is not assignable otherwise. */
    types: any;
    primaryType: string;
    message: Record<string, unknown>;
    signature: Hex;
  }): Promise<boolean>;
}

export interface DomainParams {
  chainId: number;
  verifyingContract: Address;
  partnerId: string;
  /**
   * Client for the chain in chainId. Required to verify contract wallets. Without it,
   * verification is offline and accepts only 65-byte EOA signatures.
   */
  publicClient?: TypedDataVerifier;
}

export interface VerifyOptions extends DomainParams {
  /** Current Unix time in seconds. Defaults to the system clock. */
  nowSec?: number;
}

export interface SignParams<TMessage> {
  privateKey: Hex;
  domain: Eip712Domain;
  message: TMessage;
}

// stringToBytes, unlike toBytes, always encodes UTF-8 even when an ID looks like 0x hex.
export function partnerIdHash(partnerId: string): Hex {
  return keccak256(stringToBytes(partnerId));
}

export function agentIdHash(agentId: string): Hex {
  return keccak256(stringToBytes(agentId));
}

export function buildApp2AppDomain({ chainId, verifyingContract, partnerId }: DomainParams): Eip712Domain {
  return {
    name: EIP712_DOMAIN_NAME,
    version: EIP712_DOMAIN_VERSION,
    chainId,
    verifyingContract,
    salt: partnerIdHash(partnerId),
  };
}

/**
 * keccak256 of the quote's RFC 8785 canonical JSON. The quoteHash member is left
 * out because it cannot contain its own hash; undefined members are omitted.
 */
export function hashQuote(quote: Omit<ProtocolQuote, "quoteHash"> & { quoteHash?: Hex }): Hex {
  const members = Object.entries(quote).filter(([key, value]) => key !== "quoteHash" && value !== undefined);
  for (const [key, value] of members) {
    const isJsonValue =
      (typeof value === "string" && !/\p{Surrogate}/u.test(value)) || (typeof value === "number" && Number.isFinite(value));
    if (!isJsonValue) {
      throw new ProtocolException("MW3_INVALID_SCHEMA", `Quote member ${key} must be a valid string or finite number`);
    }
  }
  return keccak256(stringToBytes(canonicalJson(Object.fromEntries(members))));
}

// viem rejects mixed-case addresses with a bad checksum, but the protocol schemas
// accept any case. Lowercasing does not change the encoded value.
const lower = (address: Address): Address => address.toLowerCase() as Address;
const typedDomain = (domain: Eip712Domain) => ({ ...domain, verifyingContract: lower(domain.verifyingContract) });

function ownerApprovalTypedData(domain: Eip712Domain, m: OwnerApprovalMessage) {
  return {
    domain: typedDomain(domain),
    types: { OwnerApproval: EIP712_TYPES.OwnerApproval },
    primaryType: "OwnerApproval" as const,
    message: {
      ...m,
      owner: lower(m.owner),
      agent: lower(m.agent),
      recipient: lower(m.recipient),
      amountIn: BigInt(m.amountIn),
      amountOut: BigInt(m.amountOut),
      nonce: BigInt(m.nonce),
      deadline: BigInt(m.deadline),
    },
  };
}

function delegationMandateTypedData(domain: Eip712Domain, m: DelegationMandateMessage) {
  return {
    domain: typedDomain(domain),
    types: { DelegationMandate: EIP712_TYPES.DelegationMandate },
    primaryType: "DelegationMandate" as const,
    message: {
      ...m,
      owner: lower(m.owner),
      maxPerTxOkrwMinor: BigInt(m.maxPerTxOkrwMinor),
      maxWindowOkrwMinor: BigInt(m.maxWindowOkrwMinor),
      windowSeconds: BigInt(m.windowSeconds),
      nonce: BigInt(m.nonce),
      expiresAt: BigInt(m.expiresAt),
    },
  };
}

function revocationTypedData(domain: Eip712Domain, m: RevocationMessage) {
  return {
    domain: typedDomain(domain),
    types: { Revocation: EIP712_TYPES.Revocation },
    primaryType: "Revocation" as const,
    message: { ...m, owner: lower(m.owner), nonce: BigInt(m.nonce), revokedAt: BigInt(m.revokedAt) },
  };
}

/** EIP-712 digest of an OwnerApproval, for wallets and on-chain checks. */
export function hashOwnerApproval(domain: Eip712Domain, message: OwnerApprovalMessage): Hex {
  return hashTypedData(ownerApprovalTypedData(domain, message));
}

export function hashDelegationMandate(domain: Eip712Domain, message: DelegationMandateMessage): Hex {
  return hashTypedData(delegationMandateTypedData(domain, message));
}

export function hashRevocation(domain: Eip712Domain, message: RevocationMessage): Hex {
  return hashTypedData(revocationTypedData(domain, message));
}

const sameHex = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();
const invalid = (code: Extract<VerificationResult, { valid: false }>["code"], error: string): VerificationResult => ({
  valid: false,
  code,
  error,
});

async function signDigest(privateKey: Hex, owner: Address, digest: Hex): Promise<Hex> {
  const account = privateKeyToAccount(privateKey);
  if (!sameHex(account.address, owner)) {
    throw new ProtocolException("MW3_INVALID_SIGNATURE", "Signing key does not belong to message.owner");
  }
  return account.sign({ hash: digest });
}

function assertSchema(result: ValidationResult): void {
  if (!result.valid) throw new ProtocolException("MW3_INVALID_SCHEMA", result.errors.join("; "));
}

function assertPartner(domain: Eip712Domain, partnerHash: Hex): void {
  if (!sameHex(domain.salt, partnerHash)) {
    throw new ProtocolException("MW3_DOMAIN_MISMATCH", "message.partnerIdHash does not match domain.salt");
  }
}

function checkDomain(domain: Eip712Domain, params: DomainParams): VerificationResult {
  const expected = buildApp2AppDomain(params);
  const mismatched = [
    domain.name !== expected.name && "name",
    domain.version !== expected.version && "version",
    domain.chainId !== expected.chainId && "chainId",
    !sameHex(domain.verifyingContract, expected.verifyingContract) && "verifyingContract",
    !sameHex(domain.salt, expected.salt) && "salt",
  ].filter((field) => field !== false);
  return mismatched.length === 0
    ? { valid: true }
    : invalid("MW3_DOMAIN_MISMATCH", `Domain mismatch: ${mismatched.join(", ")}`);
}

/** secp256k1 curve order / 2. A larger s is the malleable twin of a valid signature. */
const SECP256K1N_HALF = 0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0n;

/** SPEC.md section 5.5. The same rules as OkrwConversionPool, so both accept the same signatures. */
function checkCanonicalSignature(signature: Hex): VerificationResult {
  if (signature.length !== 132) {
    return invalid(
      "MW3_INVALID_SIGNATURE",
      "EOA signature must be 65 bytes; pass publicClient to verify ERC-1271 contract wallet signatures",
    );
  }
  const s = BigInt(`0x${signature.slice(66, 130)}`);
  if (s === 0n || s > SECP256K1N_HALF) return invalid("MW3_INVALID_SIGNATURE", "Signature s is zero or not in the lower half order");
  const v = Number.parseInt(signature.slice(130), 16);
  if (v !== 27 && v !== 28) return invalid("MW3_INVALID_SIGNATURE", "Signature v must be 27 or 28");
  return { valid: true };
}

async function checkSigner(
  owner: Address,
  signature: Hex,
  typedData: Omit<Parameters<TypedDataVerifier["verifyTypedData"]>[0], "address" | "signature">,
  publicClient: TypedDataVerifier | undefined,
): Promise<VerificationResult> {
  if (publicClient) {
    try {
      if ((await publicClient.verifyTypedData({ address: lower(owner), ...typedData, signature })) === true) {
        return { valid: true };
      }
    } catch {
      // Fail closed. The cause is not reported because RPC errors can contain the endpoint URL and its API key.
      return invalid("MW3_INVALID_SIGNATURE", "Signature could not be verified: the wallet or RPC call failed");
    }
    return invalid("MW3_INVALID_SIGNATURE", "Signature is not valid for message.owner");
  }

  const canonical = checkCanonicalSignature(signature);
  if (!canonical.valid) return canonical;
  try {
    if (sameHex(await recoverTypedDataAddress({ ...typedData, signature }), owner)) return { valid: true };
  } catch {
    // Unrecoverable signatures and out-of-range uint256 values are invalid input.
  }
  return invalid("MW3_INVALID_SIGNATURE", "Signature does not recover to message.owner");
}

export async function signOwnerApproval(
  params: SignParams<OwnerApprovalMessage>,
): Promise<OwnerApprovalEnvelope> {
  const { privateKey, domain, message } = params;
  assertPartner(domain, message.partnerIdHash);
  const signature = await signDigest(privateKey, message.owner, hashOwnerApproval(domain, message));
  const envelope: OwnerApprovalEnvelope = {
    protocolVersion: PROTOCOL_VERSION,
    scheme: "eip712",
    domain,
    message,
    signature,
  };
  assertSchema(validateOwnerApproval(envelope));
  return envelope;
}

/**
 * Checks shape, domain, deadline and the EIP-712 signature. The caller must still
 * match the message to the conversion request and quote, and reject reused nonces
 * and revoked approvals. Ed25519 approvals are not verified here and are rejected.
 */
export async function verifyOwnerApproval(
  envelope: unknown,
  options: VerifyOptions,
): Promise<VerificationResult> {
  const schema = validateOwnerApproval(envelope);
  if (!schema.valid) return invalid("MW3_INVALID_SCHEMA", schema.errors.join("; "));
  const { domain, message, signature } = envelope as OwnerApprovalEnvelope;

  const domainResult = checkDomain(domain, options);
  if (!domainResult.valid) return domainResult;
  if (!sameHex(message.partnerIdHash, domain.salt)) {
    return invalid("MW3_DOMAIN_MISMATCH", "message.partnerIdHash does not match the partner");
  }
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  if (!(message.deadline >= nowSec)) return invalid("MW3_APPROVAL_EXPIRED", "Approval deadline has passed");

  return checkSigner(message.owner, signature, ownerApprovalTypedData(domain, message), options.publicClient);
}

export async function signDelegationMandate(
  params: SignParams<DelegationMandateMessage>,
): Promise<DelegationMandateEnvelope> {
  const { privateKey, domain, message } = params;
  assertPartner(domain, message.partnerIdHash);
  const signature = await signDigest(privateKey, message.owner, hashDelegationMandate(domain, message));
  const envelope: DelegationMandateEnvelope = { protocolVersion: PROTOCOL_VERSION, domain, message, signature };
  assertSchema(validateDelegationMandate(envelope));
  return envelope;
}

/** Checks shape, domain, expiry and signature. Limits and revocation are MandateTracker's job. */
export async function verifyDelegationMandate(
  envelope: DelegationMandateEnvelope,
  options: VerifyOptions,
): Promise<VerificationResult> {
  const schema = validateDelegationMandate(envelope);
  if (!schema.valid) return invalid("MW3_INVALID_SCHEMA", schema.errors.join("; "));
  const { domain, message, signature } = envelope;

  const domainResult = checkDomain(domain, options);
  if (!domainResult.valid) return domainResult;
  if (!sameHex(message.partnerIdHash, domain.salt)) {
    return invalid("MW3_DOMAIN_MISMATCH", "message.partnerIdHash does not match the partner");
  }
  const nowSec = options.nowSec ?? Math.floor(Date.now() / 1000);
  if (!(message.expiresAt >= nowSec)) return invalid("MW3_APPROVAL_EXPIRED", "Mandate has expired");

  return checkSigner(message.owner, signature, delegationMandateTypedData(domain, message), options.publicClient);
}

export async function signRevocation(
  params: SignParams<RevocationMessage> & { reason?: string },
): Promise<RevocationEnvelope> {
  const { privateKey, domain, message, reason } = params;
  const signature = await signDigest(privateKey, message.owner, hashRevocation(domain, message));
  const envelope: RevocationEnvelope = {
    protocolVersion: PROTOCOL_VERSION,
    domain,
    message,
    signature,
    ...(reason !== undefined && { reason }),
  };
  assertSchema(validateRevocation(envelope));
  return envelope;
}

/**
 * Checks shape, domain and signature. Revocations do not expire. The caller must
 * confirm that message.owner is allowed to revoke the target.
 */
export async function verifyRevocation(
  envelope: RevocationEnvelope,
  options: DomainParams,
): Promise<VerificationResult> {
  const schema = validateRevocation(envelope);
  if (!schema.valid) return invalid("MW3_INVALID_SCHEMA", schema.errors.join("; "));
  const { domain, message, signature } = envelope;

  const domainResult = checkDomain(domain, options);
  if (!domainResult.valid) return domainResult;

  return checkSigner(message.owner, signature, revocationTypedData(domain, message), options.publicClient);
}
