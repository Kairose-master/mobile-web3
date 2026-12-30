import type { Hex } from "viem";
import { DIRECTION_MASK, REVOCATION_TARGET_KIND, type Mw3ErrorCode } from "./constants.js";
import { ProtocolException } from "./errors.js";
import type {
  ConversionDirection,
  DelegationMandateMessage,
  RevocationMessage,
  VerificationResult,
} from "./types.js";

export interface MandateSpend {
  mandateId: Hex;
  /** Hash of the agent making the request; must be the mandate's agent. */
  agentIdHash: Hex;
  /** Hash of the partner receiving the request; must be the mandate's partner. */
  partnerIdHash: Hex;
  direction: ConversionDirection;
  /** The OKRW side of the conversion, in minor units. */
  amountOkrwMinor: bigint;
  /** Current Unix time in seconds. Defaults to the system clock. */
  nowSec?: number;
}

interface MandateRecord {
  message: DelegationMandateMessage;
  spends: { at: number; amount: bigint }[];
}

const key = (hex: string): string => hex.toLowerCase();

function sameMandate(a: DelegationMandateMessage, b: DelegationMandateMessage): boolean {
  return (Object.keys(a) as (keyof DelegationMandateMessage)[]).every(
    (field) => key(String(a[field])) === key(String(b[field])),
  );
}

/**
 * Enforces mandate limits in memory, within one process. It does not check
 * signatures: call verifyDelegationMandate or verifyRevocation first.
 */
export class MandateTracker {
  readonly #mandates = new Map<string, MandateRecord>();
  readonly #revoked = new Set<string>();

  /** Registering the same mandate again keeps its recorded spending. */
  register(message: DelegationMandateMessage): void {
    const id = key(message.mandateId);
    const existing = this.#mandates.get(id);
    if (!existing) {
      this.#mandates.set(id, { message: { ...message }, spends: [] });
    } else if (!sameMandate(existing.message, message)) {
      throw new ProtocolException("MW3_NONCE_REPLAY", "mandateId is already registered with different terms");
    }
  }

  /** Revokes by ID without an owner check. Also works before registration. */
  revoke(mandateId: Hex): void {
    this.#revoked.add(key(mandateId));
  }

  /** Applies a verified owner revocation to a registered mandate. */
  applyRevocation(message: RevocationMessage): void {
    if (message.targetKind !== REVOCATION_TARGET_KIND.mandate) {
      throw new ProtocolException("MW3_INVALID_SCHEMA", "Revocation does not target a mandate");
    }
    const record = this.#mandates.get(key(message.targetId));
    if (!record) throw new ProtocolException("MW3_NOT_FOUND", "Mandate is not registered");
    if (key(record.message.owner) !== key(message.owner)) {
      throw new ProtocolException("MW3_INVALID_SIGNATURE", "Only the mandate owner can revoke it");
    }
    this.revoke(message.targetId);
  }

  isRevoked(mandateId: Hex): boolean {
    return this.#revoked.has(key(mandateId));
  }

  /** Checks a spend without recording it. */
  check(spend: MandateSpend): VerificationResult {
    return this.#evaluate(spend, spend.nowSec ?? Math.floor(Date.now() / 1000));
  }

  /** Checks and records a spend in one synchronous step, or throws ProtocolException. */
  consume(spend: MandateSpend): void {
    const nowSec = spend.nowSec ?? Math.floor(Date.now() / 1000);
    const result = this.#evaluate(spend, nowSec);
    if (!result.valid) throw new ProtocolException(result.code, result.error);
    const record = this.#mandates.get(key(spend.mandateId))!;
    record.spends = record.spends.filter((s) => s.at > nowSec - record.message.windowSeconds);
    record.spends.push({ at: nowSec, amount: spend.amountOkrwMinor });
  }

  #evaluate(spend: MandateSpend, nowSec: number): VerificationResult {
    const fail = (code: Mw3ErrorCode, error: string): VerificationResult => ({ valid: false, code, error });
    if (!Number.isSafeInteger(nowSec) || nowSec < 0) return fail("MW3_INVALID_SCHEMA", "nowSec must be Unix seconds");
    if (typeof spend.amountOkrwMinor !== "bigint" || spend.amountOkrwMinor <= 0n) {
      return fail("MW3_INVALID_SCHEMA", "amountOkrwMinor must be a positive bigint");
    }
    if (this.isRevoked(spend.mandateId)) return fail("MW3_MANDATE_REVOKED", "Mandate has been revoked");
    const record = this.#mandates.get(key(spend.mandateId));
    if (!record) return fail("MW3_NOT_FOUND", "Mandate is not registered");

    const { message, spends } = record;
    if (key(message.partnerIdHash) !== key(spend.partnerIdHash)) {
      return fail("MW3_DOMAIN_MISMATCH", "Mandate was issued for another partner");
    }
    if (key(message.agentIdHash) !== key(spend.agentIdHash)) {
      return fail("MW3_OWNER_APPROVAL_REQUIRED", "Mandate was issued to another agent");
    }
    if (message.expiresAt < nowSec) return fail("MW3_APPROVAL_EXPIRED", "Mandate has expired");
    if ((message.allowedDirections & DIRECTION_MASK[spend.direction]) === 0) {
      return fail("MW3_OWNER_APPROVAL_REQUIRED", `Mandate does not allow ${spend.direction} conversions`);
    }
    if (spend.amountOkrwMinor > BigInt(message.maxPerTxOkrwMinor)) {
      return fail("MW3_LIMIT_EXCEEDED", "Amount exceeds the per-transaction limit");
    }
    const used = spends
      .filter((s) => s.at > nowSec - message.windowSeconds)
      .reduce((sum, s) => sum + s.amount, 0n);
    if (used + spend.amountOkrwMinor > BigInt(message.maxWindowOkrwMinor)) {
      return fail("MW3_LIMIT_EXCEEDED", "Amount exceeds the remaining window limit");
    }
    return { valid: true };
  }
}
