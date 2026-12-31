/**
 * Run after `pnpm build`:  pnpm exec tsx examples/custom-partner-app/run.ts
 *
 * Local simulation only: a fictional app, an in-memory OKRW ledger, no keys to configure and no real funds.
 */
import assert from "node:assert/strict";
import { ConversionCoordinator, ONE_OKRW_WEI, ReceiptIssuer, verifyReceipt } from "../../packages/app2app/dist/index.js";
import type { ConsentPayload, InboundConsentPayload } from "../../packages/app2app/dist/index.js";
import { LocalOkrwSimulatorSettler } from "../../packages/mcp-server/dist/index.js";
import { ApprovalAuthority, PolicyEngine } from "../../packages/policy-ifc/dist/index.js";
import { checkPartnerValueApp } from "./conformance.js";
import { BeanBrewPointsApp } from "./partner-app.js";

const USER = "user-demo";
const AGENT = "agent.assistant";
const WALLET = `0x${"a1".repeat(20)}` as const;

// 1. Check the integration before wiring it up.
const report = await checkPartnerValueApp({
  createApp: () => new BeanBrewPointsApp({ [USER]: 5_000n }),
  fundedUserId: USER,
  amountIn: 1_000n,
  amountInOkrwMinor: 100n * ONE_OKRW_WEI,
});
console.log(`Conformance: ${report.appId}`);
for (const c of report.checks) console.log(`  ${c.passed ? "PASS" : "FAIL"} ${c.name}${c.error ? `: ${c.error}` : ""}`);
assert.ok(report.passed, "conformance checks failed");

// 2. Register the app with a coordinator. The policy engine only accepts approvals from this owner authority.
const owner = new ApprovalAuthority();
const policy = new PolicyEngine({
  authority: owner,
  spendingLimits: { maxPerTxOkrwMinor: 1_000n * ONE_OKRW_WEI, maxPerPeriodOkrwMinor: 5_000n * ONE_OKRW_WEI },
});
const settler = new LocalOkrwSimulatorSettler();
settler.fundPool(10_000n * ONE_OKRW_WEI);
const receipts = new ReceiptIssuer();
const coordinator = new ConversionCoordinator({
  receiptIssuer: receipts,
  policyEvaluator: { evaluate: (request) => policy.evaluateActionPolicy(request) },
  settler,
});
const app = new BeanBrewPointsApp({ [USER]: 5_000n });
coordinator.registerApp(app);
const { appId } = app.manifest;

/** Stands in for the owner's approval screen. In production the signing key stays on the owner's device. */
function ownerApproves(consent: ConsentPayload | InboundConsentPayload) {
  const recipient = consent.direction === "outbound" ? consent.recipient : consent.appPoolAddress;
  return owner.issueOneTimeApproval({ actionType: "payment", action: consent.direction === "outbound" ? "value.convert" : "value.convert.inbound", callerAgentId: AGENT, recipient, payload: consent, ttlSeconds: 60 });
}

async function printBalances(label: string) {
  const b = await app.getBalance(USER);
  console.log(`  ${label}: ${b.available} BEAN + ${b.bonus} bonus | wallet ${settler.balanceOf(WALLET) / ONE_OKRW_WEI} OKRW`);
}

// 3. Outbound: 2,000 BEAN -> 200 OKRW.
console.log("\nOutbound: points -> OKRW");
await printBalances("before");
const outQuote = await app.getQuote({ userId: USER, amountIn: 2_000n });
const outRequest = { appId, quoteId: outQuote.quoteId, recipient: WALLET, callerAgentId: AGENT, idempotencyKey: "demo-outbound-1" };

const unapproved = await coordinator.convert(outRequest);
assert.ok(!unapproved.ok && unapproved.error.includes("REQUIRE_OWNER_APPROVAL"));
console.log("  agent request without approval: refused");

const outConsent = coordinator.buildConsentPayload(outQuote, WALLET);
const selfSigned = await new ApprovalAuthority().issueOneTimeApproval({
  actionType: "payment", action: "value.convert", callerAgentId: AGENT, recipient: WALLET, payload: outConsent, ttlSeconds: 60,
});
const selfApproved = await coordinator.convert({ ...outRequest, approvalToken: selfSigned });
assert.ok(!selfApproved.ok && selfApproved.error.includes("APPROVAL_UNTRUSTED_ISSUER"));
console.log("  approval signed by the agent itself: refused");

const outbound = await coordinator.convert({ ...outRequest, approvalToken: await ownerApproves(outConsent) });
assert.ok(outbound.ok, outbound.ok ? undefined : outbound.error);
assert.ok(verifyReceipt(outbound.receipt, receipts.publicKeyPem));
console.log("  owner-approved request: converted, signed receipt verified");
await printBalances("after");
assert.equal((await app.getBalance(USER)).available, 3_000n);
assert.equal(settler.balanceOf(WALLET), 200n * ONE_OKRW_WEI);

// 4. Inbound: 100 OKRW -> 1,000 BEAN + 50 bonus.
console.log("\nInbound: OKRW -> points");
await printBalances("before");
const inQuote = await app.getInboundQuote({ userId: USER, amountInOkrwMinor: 100n * ONE_OKRW_WEI });
const inbound = await coordinator.convertInbound({
  appId,
  quoteId: inQuote.quoteId,
  payer: WALLET,
  callerAgentId: AGENT,
  idempotencyKey: "demo-inbound-1",
  approvalToken: await ownerApproves(coordinator.buildInboundConsentPayload(inQuote, WALLET)),
});
assert.ok(inbound.ok, inbound.ok ? undefined : inbound.error);
assert.ok(verifyReceipt(inbound.receipt, receipts.publicKeyPem));
console.log("  owner-approved request: converted, signed receipt verified");
await printBalances("after");
const final = await app.getBalance(USER);
assert.deepEqual([final.available, final.bonus, final.held], [4_000n, 50n, 0n]);
assert.equal(settler.balanceOf(WALLET), 100n * ONE_OKRW_WEI);

console.log("\nDone.");
