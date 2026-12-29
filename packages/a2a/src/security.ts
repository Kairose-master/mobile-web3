import { generateKeyPairSync, randomUUID, sign, verify, createPublicKey } from "node:crypto";
import { canonicalJson, type SignedA2AEnvelope } from "@mobile-web3/shared";

export interface AgentKeyPair {
  publicKeyPem: string;
  privateKeyPem: string;
}

export function generateAgentKeyPair(): AgentKeyPair {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  return {
    publicKeyPem: publicKey.export({ type: "spki", format: "pem" }).toString(),
    privateKeyPem: privateKey.export({ type: "pkcs8", format: "pem" }).toString(),
  };
}

export type UnsignedEnvelope<T> = Omit<SignedA2AEnvelope<T>, "signature">;

export function envelopeSigningBytes<T>(env: UnsignedEnvelope<T> | SignedA2AEnvelope<T>): Buffer {
  const { signature: _sig, ...rest } = env as SignedA2AEnvelope<T>;
  return Buffer.from(canonicalJson(rest), "utf8");
}

export interface CreateEnvelopeInput<T> {
  method: SignedA2AEnvelope<T>["method"];
  senderAgentId: string;
  recipientAgentId: string;
  payload: T;
  keyPair: AgentKeyPair;
  timestamp?: number;
  nonce?: string;
  messageId?: string;
}

export function signEnvelope<T>(input: CreateEnvelopeInput<T>): SignedA2AEnvelope<T> {
  const unsigned: UnsignedEnvelope<T> = {
    messageId: input.messageId ?? randomUUID(),
    method: input.method,
    senderAgentId: input.senderAgentId,
    recipientAgentId: input.recipientAgentId,
    timestamp: input.timestamp ?? Date.now(),
    nonce: input.nonce ?? randomUUID(),
    payload: input.payload,
    senderPublicKeyPem: input.keyPair.publicKeyPem,
  };
  const signature = sign(null, envelopeSigningBytes(unsigned), input.keyPair.privateKeyPem).toString("base64");
  return { ...unsigned, signature };
}

/** Returns false (never throws) on malformed or invalid signatures. */
export function verifyEnvelopeSignature<T>(env: SignedA2AEnvelope<T>, trustedPublicKeyPem?: string): boolean {
  try {
    if (!env || typeof env.signature !== "string" || typeof env.senderPublicKeyPem !== "string") return false;
    if (trustedPublicKeyPem && normalizePem(trustedPublicKeyPem) !== normalizePem(env.senderPublicKeyPem)) return false;
    const key = createPublicKey(env.senderPublicKeyPem);
    if (key.asymmetricKeyType !== "ed25519") return false;
    return verify(null, envelopeSigningBytes(env), key, Buffer.from(env.signature, "base64"));
  } catch {
    return false;
  }
}

function normalizePem(pem: string): string {
  return pem.replace(/\s+/g, "");
}

export interface ReplayGuardOptions {
  maxSkewMs?: number;
  maxCacheSize?: number;
  now?: () => number;
}

export type ReplayCheckResult = { ok: true } | { ok: false; reason: "stale-timestamp" | "replayed-nonce" | "invalid" };

export class ReplayGuard {
  private readonly maxSkewMs: number;
  private readonly maxCacheSize: number;
  private readonly now: () => number;
  private readonly seen = new Map<string, number>();

  constructor({ maxSkewMs = 300_000, maxCacheSize = 10_000, now = Date.now }: ReplayGuardOptions = {}) {
    this.maxSkewMs = maxSkewMs;
    this.maxCacheSize = maxCacheSize;
    this.now = now;
  }

  check(senderAgentId: string, nonce: string, timestamp: number): ReplayCheckResult {
    if (!senderAgentId || !nonce || !Number.isFinite(timestamp)) return { ok: false, reason: "invalid" };
    const now = this.now();
    if (Math.abs(now - timestamp) > this.maxSkewMs) return { ok: false, reason: "stale-timestamp" };
    this.evict(now);
    const key = `${senderAgentId}\u0000${nonce}`;
    if (this.seen.has(key)) return { ok: false, reason: "replayed-nonce" };
    this.seen.set(key, timestamp);
    while (this.seen.size > this.maxCacheSize) {
      const oldest = this.seen.keys().next().value as string;
      this.seen.delete(oldest);
    }
    return { ok: true };
  }

  get size(): number {
    return this.seen.size;
  }

  private evict(now: number): void {
    for (const [k, ts] of this.seen) {
      if (now - ts > this.maxSkewMs * 2) this.seen.delete(k);
    }
  }
}
