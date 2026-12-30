import { ApprovalAuthority } from "@mobile-web3/policy-ifc";
import { createPrivateKey, createPublicKey, type KeyObject } from "node:crypto";

const spkiPem = (k: KeyObject) => k.export({ type: "spki", format: "pem" }).toString();

/**
 * Parses an Ed25519 owner PUBLIC key given as SPKI PEM or single-line base64 SPKI DER; returns normalized PEM.
 * Private keys are refused: Node would happily derive a public key from one, hiding that the server was handed a secret.
 */
export function parseOwnerPublicKey(input: string): string {
  const text = input.trim().replace(/\\n/g, "\n"); // env files often carry a PEM with literal "\n"
  if (!text) throw new Error("owner public key is empty");
  if (/PRIVATE KEY/.test(text)) throw new Error("this is a PRIVATE key; the MCP server must only receive the owner's public key");
  let key: KeyObject;
  try {
    if (text.startsWith("-----BEGIN PUBLIC KEY-----")) key = createPublicKey(text);
    else if (/^[A-Za-z0-9+/]+={0,2}$/.test(text)) key = createPublicKey({ key: Buffer.from(text, "base64"), format: "der", type: "spki" });
    else throw new Error("unrecognized format");
  } catch {
    throw new Error("owner public key must be an Ed25519 public key in SPKI PEM or base64 SPKI DER form");
  }
  if (key.asymmetricKeyType !== "ed25519") throw new Error(`owner public key must be Ed25519, got ${key.asymmetricKeyType}`);
  return spkiPem(key);
}

/** Single-line base64 SPKI DER, convenient for JSON configs and env vars. */
export function publicKeyToBase64(publicKeyPem: string): string {
  return createPublicKey(publicKeyPem).export({ type: "spki", format: "der" }).toString("base64");
}

/**
 * ApprovalAuthority always generates its own key pair, so swap in ours. Reusing the class (rather than copying its
 * signing/verification code) keeps the token format and checks identical by construction.
 */
function adoptKeys(authority: ApprovalAuthority, keys: { privateKey: KeyObject | undefined; publicKey: KeyObject }): void {
  const slots = { ...keys, publicKeyPem: spkiPem(keys.publicKey) };
  for (const name of Object.keys(slots)) if (!(name in authority)) throw new Error(`ApprovalAuthority no longer has '${name}'`);
  Object.assign(authority, slots);
}

/** Verify-and-consume authority holding only the owner's public key. It cannot issue approvals. */
export class OwnerApprovalVerifier extends ApprovalAuthority {
  constructor(ownerPublicKey: string) {
    super();
    adoptKeys(this, { privateKey: undefined, publicKey: createPublicKey(parseOwnerPublicKey(ownerPublicKey)) });
  }
  override issueOneTimeApproval(): never {
    throw new Error("OWNER_KEY_NOT_AVAILABLE: only the owner's public key is loaded; approvals must be signed externally");
  }
}

/** Owner-side signer for an existing private key. Must never be constructed inside the MCP server. */
export class OwnerApprovalSigner extends ApprovalAuthority {
  constructor(privateKeyPem: string) {
    super();
    let privateKey: KeyObject;
    try { privateKey = createPrivateKey(privateKeyPem); } catch { throw new Error("key file is not a readable, unencrypted PEM private key"); }
    if (privateKey.asymmetricKeyType !== "ed25519") throw new Error(`owner key must be Ed25519, got ${privateKey.asymmetricKeyType}`);
    adoptKeys(this, { privateKey, publicKey: createPublicKey(privateKey) });
  }
}
