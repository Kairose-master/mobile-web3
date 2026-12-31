// Compares signatures made by App B's code, on the iOS Simulator or macOS, with viem and packages/protocol.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { hashTypedData, recoverAddress, recoverTypedDataAddress, type Hex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { buildApp2AppDomain, EIP712_TYPES, verifyOwnerApproval } from "../../../../packages/protocol/dist/index.js";

const [target, binary, script, network] = process.argv.slice(2) as [string, string, string, string];
const CHAINS: Record<string, { chainId: number; label: string }> = {
  anvil: { chainId: 31337, label: "local chain 31337" },
  maroo: { chainId: 4100101, label: "Maroo testnet chain 4100101" },
};
const chain = CHAINS[network];
assert(chain, `unknown network ${network}`);
const otherChains = [1, 450815, ...Object.values(CHAINS).map((c) => c.chainId)].filter((id) => id !== chain.chainId);

// SPEC.md section 5.7. The key is the public Anvil account #0: TEST-ONLY.
const SPEC_KEY = "0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80";
const SPEC_DIGEST = "0x6757f160c7b5b4176c837de898c1506f2461cb9257ecf18602f6b16daa510d09";
const SPEC_SIGNATURE =
  "0xe73826af4187ba369b0e9553e155126abcb1f96b4e72d2505bde6637a2f71d19569a98d4a8cdb22056ce0b68825aecf08437fc67618f5a939ec2af184fc7835b1b";
const specMessage = {
  conversionId: `0x${"11".repeat(32)}`,
  quoteHash: "0xaec91896d3ec5898a1967be58990ee7c4fa088733e4695598a4927ef87093477",
  agent: "0x70997970c51812dc3a010c7d01b50e0d17dc79c8",
  agentIdHash: "0x2ae74e753a04270cf1464fa48426b2c3c29b2bdd1e506380587b8ac34f787e8a",
  direction: 0,
  amountIn: "1000",
  amountOut: "100000000000000000000",
  nonce: "1",
  deadline: 1800000300,
};
const specFormatted = { amountInFormatted: "1,000", amountOutFormatted: "100" };

function makeQuote(owner: string, domain: any, message: any, formatted: any) {
  const m = { ...message, partnerIdHash: domain.salt, owner, recipient: owner };
  return {
    conversionId: m.conversionId, partnerName: "Example Partner", rate: "test", ...formatted,
    amountIn: m.amountIn, amountOut: m.amountOut, recipient: m.recipient, deadline: m.deadline,
    approval: { protocolVersion: "1.0", scheme: "eip712", domain, message: m },
  };
}

function runWallet(key: Hex, quote: unknown) {
  const payload = Buffer.from(JSON.stringify(quote)).toString("base64url");
  const command = target === "--macos" ? [binary] : ["xcrun", "simctl", "spawn", target, binary];
  const out = execFileSync(command[0]!, [...command.slice(1), script, key, payload], { encoding: "utf8" });
  return JSON.parse(out) as { address: Hex; digest?: Hex; callback?: string; error?: string };
}

async function checkSigned(key: Hex, quote: any, params: any) {
  const result = runWallet(key, quote);
  assert.equal(result.error, undefined);
  const callback = JSON.parse(Buffer.from(result.callback!, "base64url").toString());
  const { signature, ...unsigned } = callback.approval;
  assert.equal(callback.decision, "approved");
  assert.equal(callback.conversionId, quote.conversionId);
  assert.deepEqual(unsigned, quote.approval, "the approval must return unchanged");

  const m = quote.approval.message;
  const typedData = {
    domain: quote.approval.domain,
    types: { OwnerApproval: EIP712_TYPES.OwnerApproval },
    primaryType: "OwnerApproval" as const,
    message: { ...m, amountIn: BigInt(m.amountIn), amountOut: BigInt(m.amountOut), nonce: BigInt(m.nonce), deadline: BigInt(m.deadline) },
  };
  const owner = privateKeyToAccount(key).address;
  assert.equal(result.address, owner);
  assert.equal(result.digest, hashTypedData(typedData));
  assert.equal(await recoverAddress({ hash: result.digest!, signature }), owner);
  assert.equal(await recoverTypedDataAddress({ ...typedData, signature }), owner);
  // Also enforces the canonical low-s, v = 27/28 form that the pool contract requires.
  const verified = await verifyOwnerApproval(callback.approval, { ...params, nowSec: m.deadline - 60 });
  assert.deepEqual(verified, { valid: true });
  return { digest: result.digest, signature };
}

// The published vector: exact digest and signature.
const specOwner = privateKeyToAccount(SPEC_KEY).address;
const specSalt = "0x00d8c3793a978389250b3c9314b550615fcbe4b57c43e5cae7e9ad2620abffd0";
// appPoolAddress of the section 4.6 quote, which the section 5.7 example uses.
const specContract = "0x5fbdb2315678afecb367f032d93f642f64180aa3";
const specDomain = { name: "MobileWeb3App2App", version: "1", chainId: 31337, verifyingContract: specContract, salt: specSalt };
const specQuote = makeQuote(specOwner, specDomain, specMessage, specFormatted);
const specResult = runWallet(SPEC_KEY, specQuote);
if (chain.chainId === specDomain.chainId) {
  assert.equal(specResult.digest, SPEC_DIGEST);
  assert.equal(JSON.parse(Buffer.from(specResult.callback!, "base64url").toString()).approval.signature, SPEC_SIGNATURE);
  console.log("ok - SPEC.md 5.7 digest and signature match exactly");
} else {
  assert(specResult.error && !specResult.callback, "the chain 31337 vector must be refused");
  console.log(`ok - refuses the SPEC.md 5.7 vector: ${specResult.error}`);
}

// Random keys and nonces with the demo amounts.
const params = { chainId: chain.chainId, verifyingContract: "0x5FbDB2315678afecb367f032d93F642f64180aa3" as Hex, partnerId: "partner.example" };
const domain = buildApp2AppDomain(params);
const demoFormatted = { amountInFormatted: "20,000", amountOutFormatted: "1,000" };
const demoQuote = (key: Hex) => makeQuote(privateKeyToAccount(key).address, domain, {
  ...specMessage, amountIn: "20000", amountOut: "1000000000000000000000",
  nonce: BigInt(generatePrivateKey()).toString(), deadline: Math.floor(Date.now() / 1000) + 300,
}, demoFormatted);
for (let i = 0; i < 8; i++) {
  const key = generatePrivateKey();
  await checkSigned(key, demoQuote(key), params);
}
console.log("ok - 8 random keys: digests equal viem, signers recovered, protocol verifier accepts");

// Requests the wallet must refuse to sign.
const key = generatePrivateKey();
const refusals: Record<string, (q: any) => void> = {
  "different displayed amount": (q) => { q.amountOut = "1"; },
  "different formatted amount": (q) => { q.amountOutFormatted = "9,000"; },
  "tampered signed amount": (q) => { q.approval.message.amountIn = "200000"; },
  "other recipient": (q) => { q.recipient = q.approval.message.recipient = specOwner; },
  "other owner": (q) => { q.approval.message.owner = specOwner; },
  "other partner salt": (q) => { q.approval.domain.salt = `0x${"22".repeat(32)}`; },
  "inbound direction": (q) => { q.approval.message.direction = 1; },
  "expired quote": (q) => { q.deadline = q.approval.message.deadline = 1; },
  "nonce above uint256": (q) => { q.approval.message.nonce = "9".repeat(78); },
};
for (const [name, change] of Object.entries(refusals)) {
  const quote = structuredClone(demoQuote(key));
  change(quote);
  const { error, callback } = runWallet(key, quote);
  assert(error && !callback, `${name} must be refused`);
  console.log(`ok - refuses ${name}: ${error}`);
}

// Every other chain, including the other build's, must be refused because of the pin.
for (const chainId of otherChains) {
  const quote = structuredClone(demoQuote(key));
  quote.approval.domain.chainId = chainId;
  const { error, callback } = runWallet(key, quote);
  assert.equal(error, `This demo wallet signs only for ${chain.label}.`);
  assert.equal(callback, undefined);
  console.log(`ok - refuses chain ${chainId}: ${error}`);
}
