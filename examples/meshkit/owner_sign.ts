/**
 * Stands in for the owner's separate wallet app. Reads a quote as JSON on stdin and
 * prints a ConversionRequest that contains the owner's EIP-712 approval.
 *
 *   node --import tsx examples/meshkit/owner_sign.ts < quote.json
 *
 * TEST-ONLY: signs with a public Anvil key and approves without asking. A real wallet
 * keeps its key away from the agent and signs only after the owner confirms the terms.
 *
 * --maroo signs for the Maroo testnet partner instead of the example partner.
 *
 * --forge-with-agent-key replaces the signature with one made by the agent's key, to
 * show that the partner refuses it.
 */
import { randomBytes } from "node:crypto";
import { text } from "node:stream/consumers";
import { buildConversionRequest, forgeWithAgentKey } from "../../packages/conformance/dist/index.js";
import { hashQuote, type ProtocolQuote } from "../../packages/protocol/dist/index.js";
import { createExamplePartnerServer } from "../partner-server/server.js";

const quote = JSON.parse(await text(process.stdin)) as ProtocolQuote;

// The wallet pins the partner it registered with. It must not take the signing domain
// from the agent: a quote from any other partner is refused, and a different contract or
// chain makes the partner reject the signature.
const MAROO_TESTNET_PARTNER = {
  partnerId: "maroo-testnet-partner",
  chainId: 4100101,
  verifyingContract: "0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF",
} as const;
const { partnerId, chainId, verifyingContract } = process.argv.includes("--maroo")
  ? MAROO_TESTNET_PARTNER
  : createExamplePartnerServer().manifest; // Reads the example's configuration; starts no server.
if (quote.partnerId !== partnerId) throw new Error(`Unknown partner: ${quote.partnerId}`);

const { quoteHash, ...unsigned } = quote;
if (hashQuote(unsigned).toLowerCase() !== quoteHash.toLowerCase()) {
  throw new Error("quoteHash does not match the quote");
}
const nowSec = Math.floor(Date.now() / 1000);
if (nowSec > quote.expiresAt) throw new Error("Quote has expired");

const request = await buildConversionRequest({ partnerId, chainId, verifyingContract }, quote, {
  conversionId: `0x${randomBytes(32).toString("hex")}`,
  nonce: BigInt(`0x${randomBytes(32).toString("hex")}`).toString(),
  nowSec,
  deadline: quote.expiresAt,
});

// stderr, so that stdout contains only the request.
console.error(
  `[owner wallet] ${quote.direction} at ${partnerId}: ${quote.amountIn} -> ${quote.amountOut} minor units, to ${request.recipient}`,
);

if (process.argv.includes("--forge-with-agent-key")) {
  request.approval = await forgeWithAgentKey(request.approval);
}
console.log(JSON.stringify(request));
