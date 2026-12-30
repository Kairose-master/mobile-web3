import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { parseOwnerPublicKey } from "./owner-keys.js";
import { DEFAULT_QUOTE_TTL_SEC, MAX_QUOTE_TTL_SEC } from "./runtime.js";

export const MCP_CLI_USAGE = `Usage: mobile-web3-mcp [options]

  --owner-public-key <key>        Owner Ed25519 public key (SPKI PEM or base64 SPKI)
  --owner-public-key-file <path>  File containing that key
  --quote-ttl-sec <seconds>       Quote lifetime, 1-${MAX_QUOTE_TTL_SEC} (default ${DEFAULT_QUOTE_TTL_SEC})
  --help                          Show this help

Environment (flags take precedence): MOBILE_WEB3_OWNER_PUBLIC_KEY,
MOBILE_WEB3_OWNER_PUBLIC_KEY_FILE, MOBILE_WEB3_QUOTE_TTL_SEC

Create an owner key with: mobile-web3-owner-signer keygen --out <keyfile>
`;

export interface McpCliConfig {
  help: boolean;
  /** Normalized PEM; undefined when no owner key was configured. */
  ownerPublicKeyPem?: string;
  quoteTtlSec: number;
}

function parseTtl(raw: string): number {
  const n = /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  if (!(n >= 1 && n <= MAX_QUOTE_TTL_SEC)) throw new Error(`quote TTL must be an integer from 1 to ${MAX_QUOTE_TTL_SEC} seconds`);
  return n;
}

/** Resolves flags and environment. A configured but invalid value is always an error, never a silent fallback. */
export function resolveMcpCliConfig(argv: string[], env: Record<string, string | undefined> = {}): McpCliConfig {
  // parseArgs rejects a separate value that starts with "-", which every PEM does.
  const args: string[] = [];
  for (const a of argv) {
    if (args.at(-1) === "--owner-public-key" && a.startsWith("-----BEGIN ")) args[args.length - 1] += `=${a}`;
    else args.push(a);
  }
  const { values } = parseArgs({
    args, strict: true, allowPositionals: false,
    options: { "owner-public-key": { type: "string" }, "owner-public-key-file": { type: "string" }, "quote-ttl-sec": { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) return { help: true, quoteTtlSec: DEFAULT_QUOTE_TTL_SEC };

  let key = values["owner-public-key"], file = values["owner-public-key-file"];
  if (key === undefined && file === undefined) { key = env.MOBILE_WEB3_OWNER_PUBLIC_KEY; file = env.MOBILE_WEB3_OWNER_PUBLIC_KEY_FILE; }
  if (key !== undefined && file !== undefined) throw new Error("set either the owner public key or the owner public key file, not both");
  if (file !== undefined) key = readFileSync(file, "utf8");

  const ttl = values["quote-ttl-sec"] ?? env.MOBILE_WEB3_QUOTE_TTL_SEC;
  return { help: false, ownerPublicKeyPem: key === undefined ? undefined : parseOwnerPublicKey(key), quoteTtlSec: ttl === undefined ? DEFAULT_QUOTE_TTL_SEC : parseTtl(ttl) };
}
