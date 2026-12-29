import { createPrivateKey, createPublicKey, generateKeyPairSync, randomUUID, sign, verify, type KeyObject } from "node:crypto";
import { canonicalJson, sha256Hex, type SignedReceipt } from "@mobile-web3/shared";

export type ExecutionPath = SignedReceipt["executionPath"];

export interface IssueReceiptInput {
  appId: string;
  action: string;
  callerAgentId: string;
  executionPath: ExecutionPath;
  request: unknown;
  response: unknown;
  approvalNonce?: string;
  timestamp?: number;
}

/** Canonical bytes signed for a receipt: every field except `signature`. */
export function receiptSigningPayload(receipt: Omit<SignedReceipt, "signature"> | SignedReceipt): string {
  const { signature: _s, ...rest } = receipt as SignedReceipt;
  const body: Record<string, unknown> = { ...rest };
  if (body.approvalNonce === undefined) delete body.approvalNonce;
  return canonicalJson(body);
}

export class ReceiptIssuer {
  private readonly privateKey: KeyObject;
  readonly publicKeyPem: string;

  constructor(privateKeyPem?: string) {
    if (privateKeyPem) {
      this.privateKey = createPrivateKey(privateKeyPem);
      if (this.privateKey.asymmetricKeyType !== "ed25519") throw new Error("ReceiptIssuer requires an Ed25519 key");
    } else {
      this.privateKey = generateKeyPairSync("ed25519").privateKey;
    }
    this.publicKeyPem = createPublicKey(this.privateKey).export({ type: "spki", format: "pem" }).toString();
  }

  issue(input: IssueReceiptInput): SignedReceipt {
    const unsigned: Omit<SignedReceipt, "signature"> = {
      receiptId: randomUUID(),
      appId: input.appId,
      action: input.action,
      callerAgentId: input.callerAgentId,
      executionPath: input.executionPath,
      requestHash: sha256Hex(input.request),
      responseHash: sha256Hex(input.response ?? null),
      ...(input.approvalNonce !== undefined ? { approvalNonce: input.approvalNonce } : {}),
      timestamp: input.timestamp ?? Date.now(),
      signerPublicKeyPem: this.publicKeyPem,
    };
    const signature = sign(null, Buffer.from(receiptSigningPayload(unsigned)), this.privateKey).toString("base64");
    return { ...unsigned, signature };
  }
}

/**
 * Verifies the Ed25519 signature of a receipt. Optionally pin the expected signer key.
 * Never throws; returns false on any malformed input.
 */
export function verifyReceipt(receipt: SignedReceipt, expectedPublicKeyPem?: string): boolean {
  try {
    if (!receipt || typeof receipt.signature !== "string" || typeof receipt.signerPublicKeyPem !== "string") return false;
    if (expectedPublicKeyPem && expectedPublicKeyPem.trim() !== receipt.signerPublicKeyPem.trim()) return false;
    const key = createPublicKey(receipt.signerPublicKeyPem);
    if (key.asymmetricKeyType !== "ed25519") return false;
    return verify(null, Buffer.from(receiptSigningPayload(receipt)), key, Buffer.from(receipt.signature, "base64"));
  } catch {
    return false;
  }
}
