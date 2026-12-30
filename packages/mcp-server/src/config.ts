import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { DEFAULT_QUOTE_TTL_SEC, MAX_QUOTE_TTL_SEC } from "./runtime.js";

export const MCP_CLI_USAGE = `Usage: mobile-web3-mcp [options]

  --owner-address <address>      Owner's EVM address
  --owner-address-file <path>     File containing that address
  --quote-ttl-sec <seconds>       Quote lifetime, 1-${MAX_QUOTE_TTL_SEC} (default ${DEFAULT_QUOTE_TTL_SEC})
  --help                          Show this help

Environment (flags take precedence): MOBILE_WEB3_OWNER_ADDRESS,
MOBILE_WEB3_OWNER_ADDRESS_FILE, MOBILE_WEB3_QUOTE_TTL_SEC

Create a local-only owner key with: mobile-web3-owner-signer keygen --out <keyfile>
`;

export interface McpCliConfig {
  help: boolean;
  ownerAddress?: `0x${string}`;
  quoteTtlSec: number;
}

export function parseOwnerAddress(raw: string): `0x${string}` {
  const text = raw.trim();
  if (!/^0x[0-9a-fA-F]{40}$/.test(text) || /^0x0{40}$/.test(text)) throw new Error("owner address must be a nonzero 20-byte EVM address");
  return text.toLowerCase() as `0x${string}`;
}

/** Resolves flags and environment. Invalid configuration is never silently accepted. */
export function resolveMcpCliConfig(argv: string[], env: Record<string, string | undefined> = {}): McpCliConfig {
  const { values } = parseArgs({
    args: argv, strict: true, allowPositionals: false,
    options: { "owner-address": { type: "string" }, "owner-address-file": { type: "string" }, "quote-ttl-sec": { type: "string" }, help: { type: "boolean", short: "h" } },
  });
  if (values.help) return { help: true, quoteTtlSec: DEFAULT_QUOTE_TTL_SEC };
  if (env.MOBILE_WEB3_OWNER_PUBLIC_KEY !== undefined || env.MOBILE_WEB3_OWNER_PUBLIC_KEY_FILE !== undefined) {
    throw new Error("Legacy owner key configuration is unsupported; use MOBILE_WEB3_OWNER_ADDRESS");
  }
  let address = values["owner-address"], file = values["owner-address-file"];
  if (address === undefined && file === undefined) { address = env.MOBILE_WEB3_OWNER_ADDRESS; file = env.MOBILE_WEB3_OWNER_ADDRESS_FILE; }
  if (address !== undefined && file !== undefined) throw new Error("set either the owner address or the owner address file, not both");
  if (file !== undefined) address = readFileSync(file, "utf8");
  const raw = values["quote-ttl-sec"] ?? env.MOBILE_WEB3_QUOTE_TTL_SEC;
  const quoteTtlSec = raw === undefined ? DEFAULT_QUOTE_TTL_SEC : /^[0-9]+$/.test(raw) ? Number(raw) : NaN;
  if (!(quoteTtlSec >= 1 && quoteTtlSec <= MAX_QUOTE_TTL_SEC)) throw new Error(`quote TTL must be an integer from 1 to ${MAX_QUOTE_TTL_SEC} seconds`);
  return { help: false, ownerAddress: address === undefined ? undefined : parseOwnerAddress(address), quoteTtlSec };
}
