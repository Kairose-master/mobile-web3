import { createHmac, timingSafeEqual } from "node:crypto";
import { WEBHOOK_TOLERANCE_SECONDS } from "./constants.js";
import type { VerificationResult } from "./types.js";

export type RawBody = string | Uint8Array;

export interface VerifyWebhookParams {
  secret: string;
  /** Body exactly as received, before any JSON parsing. */
  rawBody: RawBody;
  signatureHeader: string;
  nowSec?: number;
  toleranceSec?: number;
}

function hmac(secret: string, timestamp: string, rawBody: RawBody): Buffer {
  if (secret.length === 0) throw new TypeError("Webhook secret must not be empty");
  return createHmac("sha256", secret).update(`${timestamp}.`).update(rawBody).digest();
}

export function signWebhook(
  secret: string,
  rawBody: RawBody,
  timestampSec: number = Math.floor(Date.now() / 1000),
): string {
  if (!Number.isSafeInteger(timestampSec) || timestampSec < 0) {
    throw new TypeError("timestampSec must be a non-negative integer in Unix seconds");
  }
  return `t=${timestampSec},v1=${hmac(secret, String(timestampSec), rawBody).toString("hex")}`;
}

/** Does not deduplicate: callers must also track X-MW3-Event-Id. */
export function verifyWebhook(params: VerifyWebhookParams): VerificationResult {
  const {
    secret,
    rawBody,
    signatureHeader,
    nowSec = Math.floor(Date.now() / 1000),
    toleranceSec = WEBHOOK_TOLERANCE_SECONDS,
  } = params;
  const fail = (error: string): VerificationResult => ({ valid: false, code: "MW3_INVALID_SIGNATURE", error });

  const match = /^t=([0-9]+),v1=([0-9a-fA-F]{64})$/.exec(signatureHeader);
  if (!match) return fail("Malformed webhook signature header");
  const [, timestamp, signature] = match as unknown as [string, string, string];

  if (!timingSafeEqual(hmac(secret, timestamp, rawBody), Buffer.from(signature, "hex"))) {
    return fail("Webhook signature does not match");
  }
  // Written so that a NaN clock or tolerance fails closed.
  if (!(Math.abs(nowSec - Number(timestamp)) <= toleranceSec)) {
    return fail("Webhook timestamp is outside the replay tolerance");
  }
  return { valid: true };
}
