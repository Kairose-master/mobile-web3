import { ONE_OKRW_WEI } from "@mobile-web3/app2app";
import type { OneTimeApprovalToken } from "@mobile-web3/shared";
import { generateKeyPairSync } from "node:crypto";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { z } from "zod";
import { OwnerApprovalSigner, publicKeyToBase64 } from "./owner-keys.js";

export const OWNER_SIGNER_USAGE = `Usage: mobile-web3-owner-signer <command>

  keygen [--out <keyfile>] [--format base64|pem]   Create an owner key pair and print the public key
  pubkey --key <keyfile> [--format base64|pem]     Print the public key of an existing key file
  sign --key <keyfile> [--quote <json|file|->]     Sign a quote (default: read it from stdin)

The private key stays with the owner. Give the MCP server only the public key.
`;

const ADDR = z.string().regex(/^0x[0-9a-fA-F]{40}$/);
const UINT = z.string().regex(/^[0-9]+$/);
/** Visible characters only: quote text comes from the agent and must not smuggle terminal escapes into the summary. */
const LABEL = z.string().max(200).regex(/^[\p{L}\p{M}\p{N}\p{P}\p{S} ]+$/u);
const base = { appId: LABEL, quoteId: LABEL, assetSymbol: LABEL, rateNumerator: UINT, rateDenominator: UINT, expiresAt: z.number().int().positive().max(8.64e15) };
/** Strict, so the owner never signs a field the summary does not know about. */
const CONSENT = z.discriminatedUnion("direction", [
  z.strictObject({ direction: z.literal("outbound"), ...base, amountIn: UINT, amountOutOkrwMinor: UINT, recipient: ADDR }),
  z.strictObject({ direction: z.literal("inbound"), ...base, amountInOkrwMinor: UINT, baseAmountOut: UINT, bonusAmountOut: UINT, totalAmountOut: UINT, inboundBonusBps: z.number().int().nonnegative(), appPoolAddress: ADDR, payer: ADDR }),
]);
export type SignableConsent = z.infer<typeof CONSENT>;

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const recipientOf = (c: SignableConsent) => (c.direction === "outbound" ? c.recipient : c.appPoolAddress);

/** Accepts the quote tool's JSON, a raw MCP tool result wrapping it, or a bare consentPayload. */
export function parseQuotePayload(text: string): SignableConsent {
  let body: unknown;
  try {
    body = JSON.parse(text);
    if (isObj(body) && isObj(body.structuredContent)) body = body.structuredContent;
    else if (isObj(body) && Array.isArray(body.content)) body = JSON.parse(String((body.content[0] as Obj | undefined)?.text));
  } catch { throw new Error("quote is not valid JSON"); }
  if (!isObj(body)) throw new Error("quote must be a JSON object");
  const parsed = CONSENT.safeParse(body.consentPayload ?? body);
  if (!parsed.success) throw new Error(`not a recognized consentPayload: ${parsed.error.issues.map((i) => `${i.path.join(".") || "payload"}: ${i.message}`).join("; ")}`);
  const consent = parsed.data;
  // Only consentPayload is signed. Refuse surrounding data that tells a different story.
  if (isObj(body.quote) && body.quote.quoteId !== consent.quoteId) throw new Error("quote.quoteId does not match consentPayload.quoteId");
  if (isObj(body.approval) && (body.approval.recipient !== recipientOf(consent) || body.approval.actionType !== "payment")) throw new Error("approval target does not match consentPayload");
  return consent;
}

export function formatOkrw(minor: string): string {
  const v = BigInt(minor);
  const frac = (v % ONE_OKRW_WEI).toString().padStart(ONE_OKRW_WEI.toString().length - 1, "0").replace(/0+$/, "");
  return `${v / ONE_OKRW_WEI}${frac ? `.${frac}` : ""} OKRW`;
}

export function summarizeConsent(c: SignableConsent, now: number): string {
  const rows: Array<[string, string]> = c.direction === "outbound"
    ? [["Direction", "outbound (in-app points -> OKRW)"], ["App", c.appId], ["You give", `${c.amountIn} ${c.assetSymbol}`], ["You receive", formatOkrw(c.amountOutOkrwMinor)], ["Recipient", c.recipient]]
    : [["Direction", "inbound (OKRW -> in-app points)"], ["App", c.appId], ["You give", formatOkrw(c.amountInOkrwMinor)], ["You receive", `${c.baseAmountOut} ${c.assetSymbol} + ${c.bonusAmountOut} non-convertible bonus`], ["Payer", c.payer], ["Recipient", `${c.appPoolAddress} (app pool)`]];
  rows.push(["Quote", c.quoteId], ["Expires", `${new Date(c.expiresAt).toISOString()} (in ${Math.floor((c.expiresAt - now) / 1000)}s)`]);
  return ["Owner approval request", ...rows.map(([k, v]) => `  ${`${k}:`.padEnd(13)}${v}`)].join("\n") + "\n";
}

/** Signs exactly this consent; the approval expires together with the quote. */
export function signConsent(signer: OwnerApprovalSigner, consent: SignableConsent, now = Date.now()): OneTimeApprovalToken {
  if (now >= consent.expiresAt) throw new Error("quote has expired; ask the agent for a new one");
  return signer.issueOneTimeApproval({ actionType: "payment", recipient: recipientOf(consent), payload: consent, scope: "app2app.convert", ttlSeconds: (consent.expiresAt - now) / 1000, now });
}

export interface OwnerSignerIo { stdout(s: string): void; stderr(s: string): void; readStdin(): string }

/** Runs one command and returns the exit code. Machine-readable output goes to stdout, everything else to stderr. */
export function runOwnerSigner(argv: string[], io: OwnerSignerIo): number {
  try {
    const { values: v, positionals } = parseArgs({
      args: argv, strict: true, allowPositionals: true,
      options: { out: { type: "string" }, key: { type: "string" }, quote: { type: "string" }, format: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
    if (v.help) { io.stderr(OWNER_SIGNER_USAGE); return 0; }
    const allowed: Record<string, string[]> = { keygen: ["out", "format"], pubkey: ["key", "format"], sign: ["key", "quote"] };
    const cmd = positionals[0] ?? "";
    if (positionals.length !== 1 || !Object.hasOwn(allowed, cmd)) { io.stderr(OWNER_SIGNER_USAGE); return 1; }
    for (const o of Object.keys(v)) if (!allowed[cmd].includes(o)) throw new Error(`--${o} is not valid for ${cmd}`);
    const format = v.format ?? "base64";
    if (format !== "base64" && format !== "pem") throw new Error("--format must be base64 or pem");
    const printPublic = (pem: string) => io.stdout(format === "pem" ? pem : `${publicKeyToBase64(pem)}\n`);

    if (cmd === "keygen") {
      const pair = generateKeyPairSync("ed25519");
      const pem = pair.privateKey.export({ type: "pkcs8", format: "pem" }).toString();
      if (v.out !== undefined) {
        mkdirSync(dirname(v.out), { recursive: true, mode: 0o700 });
        writeFileSync(v.out, pem, { flag: "wx", mode: 0o600 }); // wx: never overwrite an existing key
        io.stderr(`Private key saved to ${v.out} (mode 0600). Keep it away from the agent and the MCP server.\nPublic key for mobile-web3-mcp --owner-public-key:\n`);
      } else {
        io.stderr(`No --out given, so the private key was NOT saved. Store it in a file only you can read (chmod 600), or rerun with --out <keyfile>:\n${pem}Public key for mobile-web3-mcp --owner-public-key:\n`);
      }
      printPublic(pair.publicKey.export({ type: "spki", format: "pem" }).toString());
      return 0;
    }

    if (!v.key) throw new Error("--key <keyfile> is required");
    const signer = new OwnerApprovalSigner(readFileSync(v.key, "utf8"));
    if (process.platform !== "win32" && statSync(v.key).mode & 0o077) io.stderr(`WARNING: ${v.key} is accessible to other users; run chmod 600 on it.\n`);
    if (cmd === "pubkey") { printPublic(signer.publicKeyPem); return 0; }

    const q = v.quote ?? "-";
    const consent = parseQuotePayload(q === "-" ? io.readStdin() : q.trimStart().startsWith("{") ? q : readFileSync(q, "utf8"));
    const now = Date.now();
    io.stderr(summarizeConsent(consent, now));
    const token = signConsent(signer, consent, now);
    io.stderr("Signed. Nothing moves until this approval is submitted; discard it if anything above looks wrong.\n");
    io.stdout(`${JSON.stringify(token)}\n`);
    return 0;
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n`);
    return 1;
  }
}
