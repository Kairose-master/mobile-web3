import { createPublicKey, sign, verify, type KeyObject } from "node:crypto";
import type { PartnerManifest, ProtocolReceipt } from "@mobile-web3/protocol";
import type { Hex } from "viem";

/** RFC 8785 canonical form for the JSON values this package handles. */
export function canonicalize(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalize).join(",")}]`;
  if (value !== null && typeof value === "object") {
    const members = Object.entries(value)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`);
    return `{${members.join(",")}}`;
  }
  return JSON.stringify(value);
}

// Protocol v1 does not yet say which bytes a receipt signature covers or how a
// manifest key is encoded. This package uses Ed25519 over the canonical receipt
// without its signature member, and raw 32-byte public keys as 0x-prefixed hex.

const receiptBytes = ({ signature: _signature, ...unsigned }: Omit<ProtocolReceipt, "signature"> & { signature?: Hex }) =>
  Buffer.from(canonicalize(unsigned), "utf8");

export function ed25519PublicKeyHex(key: KeyObject): Hex {
  const { x } = createPublicKey(key).export({ format: "jwk" });
  return `0x${Buffer.from(x!, "base64url").toString("hex")}`;
}

export function signReceipt(receipt: Omit<ProtocolReceipt, "signature">, privateKey: KeyObject): ProtocolReceipt {
  return { ...receipt, signature: `0x${sign(null, receiptBytes(receipt), privateKey).toString("hex")}` };
}

/** Verifies a receipt from the reference server against its manifest. */
export function verifyReceiptSignature(receipt: ProtocolReceipt, manifest: PartnerManifest): boolean {
  const key = manifest.keys.find((k) => k.kid === receipt.signerKid && k.status !== "revoked");
  if (key?.algorithm !== "Ed25519" || !/^0x[0-9a-fA-F]{64}$/.test(key.publicKey)) return false;
  const x = Buffer.from(key.publicKey.slice(2), "hex").toString("base64url");
  const publicKey = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x }, format: "jwk" });
  return verify(null, receiptBytes(receipt), publicKey, Buffer.from(receipt.signature.slice(2), "hex"));
}
