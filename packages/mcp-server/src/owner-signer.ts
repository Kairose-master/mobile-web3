import { ONE_OKRW_WEI } from "@mobile-web3/app2app";
import { ApprovalAuthority } from "@mobile-web3/policy-ifc";
import { hashQuote, validateQuote, type OwnerApprovalEnvelope, type ProtocolQuote } from "@mobile-web3/protocol";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { parseArgs } from "node:util";
import { generatePrivateKey } from "viem/accounts";
import { z } from "zod";

export const OWNER_SIGNER_USAGE = `Usage: mobile-web3-owner-signer <command>

  keygen --out <keyfile>                        Create a local-only key; print its EVM address
  address --key <keyfile>                       Print the address of an existing key file
  sign --key <keyfile> [--quote <json|file|->]    Sign a quote (default: read it from stdin)

Never give the private key to the agent or server. Use a dedicated local simulation key, not a funded wallet.
`;

const ADDR = z.string().regex(/^0x[0-9a-fA-F]{40}$/).transform((s) => s as `0x${string}`);
const LABEL = z.string().max(200).regex(/^[\p{L}\p{M}\p{N}\p{P}\p{S} ]+$/u);
const TARGET = z.strictObject({ callerAgentId: LABEL, recipient: ADDR, payer: ADDR.optional() });
export interface SignableConsent { quote: ProtocolQuote; approvalRequest: z.infer<typeof TARGET> }

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** Accepts the complete quote tool JSON or the MCP wrapper around it. */
export function parseQuotePayload(text: string): SignableConsent {
  let body: unknown;
  try {
    body = JSON.parse(text);
    if (isObj(body) && isObj(body.structuredContent)) body = body.structuredContent;
    else if (isObj(body) && Array.isArray(body.content)) body = JSON.parse(String((body.content[0] as Obj | undefined)?.text));
  } catch { throw new Error("quote is not valid JSON"); }
  if (!isObj(body) || !validateQuote(body.quote).valid) throw new Error("expected a valid v1 quote");
  const quote = body.quote as ProtocolQuote;
  if (hashQuote(quote) !== quote.quoteHash.toLowerCase()) throw new Error("quote hash does not match quote contents");
  for (const label of [quote.partnerId, quote.userId, quote.assetSymbol, quote.quoteId]) LABEL.parse(label);
  const approvalRequest = TARGET.parse(body.approvalRequest);
  if (quote.direction === "inbound" ? !approvalRequest.payer || approvalRequest.recipient.toLowerCase() !== quote.appPoolAddress.toLowerCase() : approvalRequest.payer !== undefined) {
    throw new Error("approval recipient or payer does not match quote direction");
  }
  return { quote, approvalRequest };
}

export function formatOkrw(minor: string): string {
  const v = BigInt(minor);
  const frac = (v % ONE_OKRW_WEI).toString().padStart(ONE_OKRW_WEI.toString().length - 1, "0").replace(/0+$/, "");
  return `${v / ONE_OKRW_WEI}${frac ? `.${frac}` : ""} OKRW`;
}

export function summarizeConsent({ quote: q, approvalRequest: a }: SignableConsent, now: number): string {
  const rows: Array<[string, string]> = [
    ["Direction", q.direction], ["App", q.partnerId], ["User", q.userId], ["Agent", a.callerAgentId],
    ["You give", q.direction === "outbound" ? `${q.amountIn} ${q.assetSymbol}` : formatOkrw(q.amountIn)],
    ["You receive", q.direction === "outbound" ? formatOkrw(q.amountOut) : `${q.amountOut} ${q.assetSymbol} + ${q.bonusAmountOut ?? "0"} non-convertible bonus`],
    ["Recipient", a.recipient], ["App pool", q.appPoolAddress], ["Rate", `${q.rateNumerator}/${q.rateDenominator}`],
    ["Quote", q.quoteId], ["Expires", `${new Date(q.expiresAt * 1000).toISOString()} (in ${q.expiresAt - Math.floor(now / 1000)}s)`],
  ];
  if (a.payer) rows.push(["Payer", a.payer]);
  return ["Owner approval request (local simulation)", ...rows.map(([k, v]) => `  ${`${k}:`.padEnd(13)}${v}`)].join("\n") + "\n";
}

export async function signConsent(signer: ApprovalAuthority, { quote, approvalRequest }: SignableConsent, now = Date.now()): Promise<OwnerApprovalEnvelope> {
  const ttlSeconds = quote.expiresAt - now / 1000;
  if (ttlSeconds <= 0 || quote.issuedAt > Math.floor(now / 1000)) throw new Error("quote is expired or not yet valid; request a new quote");
  return signer.issueOneTimeApproval({ actionType: "payment", action: quote.direction === "outbound" ? "value.convert" : "value.convert.inbound",
    callerAgentId: approvalRequest.callerAgentId, recipient: approvalRequest.recipient, payload: { quote, payer: approvalRequest.payer }, ttlSeconds, now });
}

export interface OwnerSignerIo { stdout(s: string): void; stderr(s: string): void; readStdin(): string }

export async function runOwnerSigner(argv: string[], io: OwnerSignerIo): Promise<number> {
  try {
    const { values: v, positionals } = parseArgs({
      args: argv, strict: true, allowPositionals: true,
      options: { out: { type: "string" }, key: { type: "string" }, quote: { type: "string" }, help: { type: "boolean", short: "h" } },
    });
    if (v.help) { io.stderr(OWNER_SIGNER_USAGE); return 0; }
    const allowed: Record<string, string[]> = { keygen: ["out"], address: ["key"], sign: ["key", "quote"] };
    const cmd = positionals[0] ?? "";
    if (positionals.length !== 1 || !Object.hasOwn(allowed, cmd)) { io.stderr(OWNER_SIGNER_USAGE); return 1; }
    for (const o of Object.keys(v)) if (!allowed[cmd].includes(o)) throw new Error(`--${o} is not valid for ${cmd}`);
    if (cmd === "keygen") {
      if (!v.out) throw new Error("--out <keyfile> is required; the private key is never printed");
      const key = generatePrivateKey();
      const signer = new ApprovalAuthority(key);
      mkdirSync(dirname(v.out), { recursive: true, mode: 0o700 });
      writeFileSync(v.out, `${key}\n`, { flag: "wx", mode: 0o600 });
      io.stderr("Private key saved (mode 0600). Give the MCP server only the address printed below.\n");
      io.stdout(`${signer.ownerAddress}\n`);
      return 0;
    }
    if (!v.key) throw new Error("--key <keyfile> is required");
    if (process.platform !== "win32" && statSync(v.key).mode & 0o077) throw new Error("key file is accessible to other users; restrict it to mode 0600");
    const key = readFileSync(v.key, "utf8").trim();
    if (!/^0x[0-9a-fA-F]{64}$/.test(key)) throw new Error("key file is not a 32-byte hex EVM signing key");
    let signer: ApprovalAuthority;
    try { signer = new ApprovalAuthority(key as `0x${string}`); } catch { throw new Error("invalid EVM signing key"); }
    if (cmd === "address") { io.stdout(`${signer.ownerAddress}\n`); return 0; }
    const q = v.quote ?? "-";
    const consent = parseQuotePayload(q === "-" ? io.readStdin() : q.trimStart().startsWith("{") ? q : readFileSync(q, "utf8"));
    const now = Date.now();
    io.stderr(summarizeConsent(consent, now));
    const approval = await signConsent(signer, consent, now);
    io.stderr("Signed. Discard the approval if anything above looks wrong. Nothing has moved.\n");
    io.stdout(`${JSON.stringify(approval)}\n`);
    return 0;
  } catch (e) {
    io.stderr(`error: ${(e as Error).message}\n`);
    return 1;
  }
}
