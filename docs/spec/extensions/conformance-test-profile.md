# Conformance Test Profile: Owner-Approved Value Transfer Protocol v1 (`mobile-web3-app2app/v1`)

| Field | Value |
| :--- | :--- |
| **Author** | Jinu Jang (장진우, `@Kairose-master`) |
| **Date** | 2027-01-01 (updated for `main` @ `9111be8`) |
| **License** | Apache-2.0 |
| **Protocol Under Test** | `mobile-web3-app2app/v1` (`protocolVersion: "1.0"`) |
| **Suite Package** | `@mobile-web3/conformance` (`packages/conformance` @ `9111be8`) |
| **Automated Coverage** | **26 HTTP checks** (19 Level 1 + 7 Level 2) + **23 deterministic signed test vectors** (7 `owner-approval`, 5 `erc1271-owner-approval`, 6 `http`, 5 `webhook`) |
| **Reference Repo** | [`https://github.com/Kairose-master/mobile-web3`](https://github.com/Kairose-master/mobile-web3) |

---

## 1. Abstract

This document specifies an executable **Conformance Test Profile** for implementations of the **Owner-Approved Value Transfer Protocol (`mobile-web3-app2app/v1`)**. Any independent partner server, SDK, or verifier can run the suite against a staging endpoint via CLI (`mobile-web3-conformance <url> --level 2`) or programmatically via `runConformanceSuite()`, and can validate off-chain signature/HTTP/webhook verifiers against **23 deterministic signed test vectors** produced by `generateTestVectors()` (including 5 ERC-1271 smart-account vectors added in `9111be8`). The profile defines three conformance levels (Levels 1–3), enumerates all **26 automated HTTP checks** in the self-test suite, states current coverage boundaries honestly, and documents the Foundry on-chain unit/fuzz/invariant suite alongside the Level 3 extension blueprint for A2A TCK and MCP conformance.

---

## 2. Conformance Levels

Per [`docs/spec/v1/SPEC.md` §14.1](https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/docs/spec/v1/SPEC.md#141-levels), each level is cumulative:

| Level | Name | Normative Scope | Automated in `@mobile-web3/conformance`? |
| :---: | :--- | :--- | :---: |
| **Level 1** | Core Partner API | Schemas, RFC 8785 JCS, `quoteHash`, manifest & active keys, EIP-712 `OwnerApproval` verification (signature, tampering, 3 domain-mismatch axes, expiry), single-use nonces, `Idempotency-Key` replay/conflict, outbound settlement, signed receipts, RFC 9457 Problem Details errors. | **Yes (19 checks)** |
| **Level 2** | Mandates, Webhooks, Lifecycle & Audit | Level 1 plus EIP-712 `DelegationMandate` (within-limit, tampered signature, over-limit), EIP-712 `Revocation` (revoked mandate), HMAC-SHA256 webhooks (`X-MW3-Signature`), state-machine cancel/reverse rules, tamper-evident hash-chained audit log. | **Yes (7 checks; audit log is manual/internal)** |
| **Level 3** | On-Chain Enforcement & Agent Transports | Level 2 plus EVM settlement contract verification of `OwnerApproval` (EOA + ERC-1271), partner owner registration (`OwnerNotRegistered`), `deadline`, `nonce`, and `amountOut` before moving funds (`OkrwConversionPool.sol`), AND at least one agent transport binding (MCP or A2A). | **No unified remote Level 3 CLI suite yet** (on-chain invariants covered by Foundry unit/fuzz/invariant tests in `contracts/test/`; MCP/A2A covered by Vitest; see §7) |

---

## 3. Test Environment Prerequisites & Execution

> **Warning:** The suite executes real conversions for a test account using **publicly known Anvil/Hardhat development keys #0 and #1**. Never link these addresses to production accounts or real funds.

### 3.1 Required Test Fixtures (`packages/conformance/src/signing.ts`)

| Role | Address | Notes |
| :--- | :--- | :--- |
| **Test Owner (Anvil #0)** | `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` | Linked to `user-demo` (or `--user <userId>`). |
| **Test Agent (Anvil #1)** | `0x70997970C51812dc3A010C7d01b50e0d17dc79C8` | Used as `approval.message.agent` and to forge `approval.invalid-signature`. |
| **Test Agent ID** | `agent.conformance` | `agentIdHash = keccak256(utf8("agent.conformance"))`. |
| **Test User Balance** | `>= 2,000` whole points (`user-demo`) | No concurrent balance mutations during the run. |

### 3.2 CLI Invocation & Exit Codes

```bash
# Self-test against the built-in reference partner server + local loopback webhook receiver (runs all 26 checks)
pnpm --filter @mobile-web3/conformance conformance --self-test

# Remote staging partner server (Level 1 or Level 2; JSON report for CI)
mobile-web3-conformance https://staging.partner.example --level 2 --user user-demo --header "Authorization: Bearer <token>" --json
```

| Exit Code | Meaning |
| :---: | :--- |
| `0` | Zero checks failed (`report.failed === 0`). Implementers MUST still inspect `report.skipped` (e.g., `webhook.signed` is skipped on remote CLI runs unless a webhook receiver is supplied via the library API). |
| `1` | One or more checks failed (`report.failed > 0`). |
| `2` | Invalid CLI usage or arguments. |

---

## 4. Complete Normative Catalog of All 26 Automated Checks

The checks execute in deterministic order (`packages/conformance/src/runner.ts`). Crucially, rejected conversion checks (Checks #6–#13) run *between* `balance.read` (#2) and `balance.unchanged-by-rejections` (#14) before any conversion settles, proving that failed/forged attempts never mutate balances or consume nonces.

### 4.1 Level 1 Checks (19 Checks)

| # | Check ID | Title | Expected Normative Behavior |
| :---: | :--- | :--- | :--- |
| 1 | `manifest.valid` | Manifest is valid, with an active key and the right `partnerIdHash` | `GET /v1/manifest` → `200`; valid `PartnerManifest` schema; `partnerIdHash == keccak256(utf8(partnerId))`; >=1 key with `status === "active"`. |
| 2 | `balance.read` | Balance of the test user can be read | `GET /v1/balances/{userId}` → `200`; records `balanceBefore`. |
| 3 | `quote.valid` | Quote matches the request and its own `quoteHash` | `POST /v1/quotes` → `201`; valid `ProtocolQuote`; echoed fields match; `quoteHash == hashQuote(quote)`; `expiresAt > issuedAt` and `expiresAt > now`. |
| 4 | `quote.invalid-schema` | Malformed quote request is rejected | `POST /v1/quotes` with `amountIn: "-1"` → `400` RFC 9457 Problem Details, `code: "MW3_INVALID_SCHEMA"`. |
| 5 | `conversion.not-found` | Unknown conversion returns 404 | `GET /v1/conversions/{randomBytes32}` → `404`, `code: "MW3_NOT_FOUND"`. |
| 6 | `conversion.idempotency-key-required` | Conversion without an `Idempotency-Key` is rejected | `POST /v1/conversions` without `Idempotency-Key` header → `400`, `code: "MW3_INVALID_SCHEMA"`. |
| 7 | `conversion.approval-required` | Conversion without an owner approval is rejected | `POST /v1/conversions` omitting `approval` → `400`, `code: "MW3_INVALID_SCHEMA"`. |
| 8 | `approval.invalid-signature` | Approval signed by the agent is rejected | Approval signed by Anvil #1 (agent) in owner's name → `401`, `code: "MW3_INVALID_SIGNATURE"`. |
| 9 | `approval.tampered-amount` | Amount changed after signing is rejected | `amountOut` incremented by `+1` minor unit post-signing → `401`, `code: "MW3_INVALID_SIGNATURE"`. |
| 10 | `approval.wrong-chain-id` | Approval signed for another chain is rejected | EIP-712 domain `chainId + 1` → `401`, `code: "MW3_DOMAIN_MISMATCH"`. |
| 11 | `approval.wrong-verifying-contract` | Approval signed for another contract is rejected | EIP-712 domain `verifyingContract = 0x...dEaD` → `401`, `code: "MW3_DOMAIN_MISMATCH"`. |
| 12 | `approval.wrong-partner-id` | Approval signed for another partner is rejected | EIP-712 domain `salt = keccak256(utf8(partnerId + ".other"))` → `401`, `code: "MW3_DOMAIN_MISMATCH"`. |
| 13 | `approval.expired` | Expired approval is rejected | `deadline = nowSec - 1` → `410`, `code: "MW3_APPROVAL_EXPIRED"`. |
| 14 | `balance.unchanged-by-rejections` | Rejected requests do not change the balance | `GET /v1/balances/{userId}` equals `balanceBefore` exactly. |
| 15 | `conversion.settles` | Approved conversion settles and debits the exact amount | Valid `ConversionRequest` → `201`, reaches `SETTLED`, valid `ProtocolReceipt` with usable `signerKid`, balance debited by exact `amountIn`. |
| 16 | `receipt.read` | Receipt can be read by its ID | `GET /v1/receipts/{receiptId}` → `200`, matches settled receipt. |
| 17 | `approval.replayed-nonce` | New approval that reuses a nonce is rejected | Fresh quote + new `conversionId` reusing owner's consumed `nonce` → `409`, `code: "MW3_NONCE_REPLAY"`. |
| 18 | `idempotency.replay` | Same key and body return the original result without a second debit | Re-sending exact `Idempotency-Key` + body returns identical receipt; balance unchanged. |
| 19 | `idempotency.conflict` | Same key with a different body is rejected | Same `Idempotency-Key` with a different valid request → `409`, `code: "MW3_IDEMPOTENCY_CONFLICT"`. |

### 4.2 Level 2 Checks (7 Checks)

| # | Check ID | Title | Expected Normative Behavior |
| :---: | :--- | :--- | :--- |
| 20 | `mandate.within-limit` | Conversion exactly at the mandate limit is accepted | Register `DelegationMandate` with `maxPerTxOkrwMinor == amountOut` (`POST /v1/mandates` → `201`); conversion settles (`SETTLED`). |
| 21 | `mandate.invalid-signature` | Mandate with limits changed after signing is rejected | Tampered mandate submitted to `POST /v1/mandates` → `401`, `code: "MW3_INVALID_SIGNATURE"`. |
| 22 | `mandate.over-limit` | Conversion over the mandate limit is rejected | Mandate with `maxPerTxOkrwMinor == amountOut - 1`; conversion → `422`, `code: "MW3_LIMIT_EXCEEDED"`. |
| 23 | `mandate.revoked` | Conversion under a revoked mandate is rejected | Register mandate, submit EIP-712 `Revocation` (`POST /v1/revocations` → `201`), attempt conversion → `403`, `code: "MW3_MANDATE_REVOKED"`. |
| 24 | `webhook.signed` | Settlement webhook is delivered with a valid signature | Verifies `X-MW3-Signature` (HMAC-SHA256 over raw body + timestamp within ±300s) and `WebhookEvent` schema (`conversion.state_changed`). *Skipped on remote CLI runs without a receiver.* |
| 25 | `state.cancel-after-settled` | Settled conversion cannot be canceled | `POST /v1/conversions/{id}/cancel` on a `SETTLED` conversion → `409`, `code: "MW3_INVALID_STATE_TRANSITION"`. |
| 26 | `state.reverse` | Settled conversion can be reversed once, returning the points | `POST /v1/conversions/{id}/reverse` → `202` → transitions to `REVERSED`; exact `amountIn` credited back; second `reverse` → `409`, `code: "MW3_INVALID_STATE_TRANSITION"`. |

---

## 5. Deterministic Signed Test Vectors (`generateTestVectors()`)

For language-independent verifiers (Rust, Go, Python, Solidity, Swift), `packages/conformance/src/vectors.ts` generates **23 identical, deterministically signed vectors** at fixed Unix clock `VECTOR_NOW = 1_800_000_000`:

| Vector Kind | Count | Vector IDs |
| :--- | :---: | :--- |
| **`owner-approval`** | 7 | `valid-owner-approval`, `invalid-signature`, `tampered-amount`, `wrong-chain-id`, `wrong-verifying-contract`, `wrong-partner-id`, `expired-approval` |
| **`erc1271-owner-approval`** | 5 | `valid-erc1271-approval` (200-byte signature, `TEST_ONLY_CONTRACT_WALLET = 0x0000000000000000000000000000000000001271`), `erc1271-wrong-magic-value` (`0xffffffff`), `erc1271-reverting-wallet`, `erc1271-eoa-regression`, `erc1271-eoa-invalid-signature` (run offline via `createErc1271VectorClient(vector)` or against deployed mock wallets) |
| **`http`** | 6 | `replayed-nonce`, `idempotency-replay`, `idempotency-conflict`, `over-limit-mandate`, `revoked-mandate`, `invalid-state-transition` |
| **`webhook`** | 5 | `valid-webhook-signature`, `webhook-at-replay-tolerance` (`+300s`), `invalid-webhook-tampered-body`, `invalid-webhook-wrong-secret`, `invalid-webhook-stale-timestamp` (`+301s`) |

---

## 6. Known Coverage Gaps & Open Points in v1.0 (Honest Disclosure)

Per [`docs/spec/v1/SPEC.md` §14.2](https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/docs/spec/v1/SPEC.md#142-test-suite) and [`packages/conformance/README.md`](https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/packages/conformance/README.md), a passing run of the current 26-check suite is **evidence, not certification, and not a security audit**. Known gaps:

1. **Remote CLI skips `webhook.signed`** unless invoked via `runConformanceSuite({ webhooks: ... })`.
2. **Not covered by remote HTTP runs:** inbound conversions (`OKRW → points`), individual approval revocation (`targetKind = 1`), successful pre-hold cancellation, quote expiry (`MW3_QUOTE_EXPIRED`), receipt signature byte verification (currently checks `signerKid` usability only), hash-chained audit logs, cross-process concurrency, and key rotation.
3. **No unified remote Level 3 CLI suite yet:** On-chain contract enforcement—including partner owner registry (`OwnerNotRegistered`) and deployed ERC-1271 signatures—is tested via Foundry (`contracts/test/OkrwConversionPool.t.sol`, `Mock1271Wallet.sol`, `OkrwConversionPool.fuzz.t.sol`, `OkrwConversionPool.invariant.t.sol`), and MCP/A2A transports plus ERC-1271/ERC-6492 SDK paths via Vitest (`packages/protocol/src/__tests__/erc1271.test.ts`, `packages/mcp-server`, `packages/a2a`).
4. **ERC-6492 on-chain boundary:** Off-chain SDK verification supports counterfactual ERC-6492 wallets when a `publicClient` is supplied, whereas `OkrwConversionPool.sol` verifies deployed ERC-1271 wallets only; live HTTP partner conformance checks (`runner.ts`) still use Anvil EOA keys `#0`/`#1` while ERC-1271 is verified via the 5 `erc1271-owner-approval` vectors and Foundry tests.

---

## 7. Roadmap: Level 3 & Cross-Protocol Conformance Integration

To make this profile runnable across adjacent agentic standards ecosystems:

1. **Unified Remote Level 3 Harness (Foundry / Anvil):** Package the existing Foundry unit/fuzz/invariant tests (`OkrwConversionPool.t.sol`, `Mock1271Wallet.sol`, `OkrwConversionPool.fuzz.t.sol`, `OkrwConversionPool.invariant.t.sol` — covering EOA, deployed ERC-1271, partner owner registry, nonce/conversion replay, caps, reentrancy, and escrow invariants) into an automated CLI runner alongside remote HTTP checks.
2. **A2A TCK Profile:** Add an A2A v1.0 extension conformance module for the [A2A Technology Compatibility Kit (TCK)](https://github.com/a2aproject/A2A/blob/main/docs/roadmap.md#validation) validating `AgentCard.capabilities.extensions`, `A2A-Extensions` header negotiation, `TASK_STATE_INPUT_REQUIRED`/`AUTH_REQUIRED` metadata (`oavt.conversionState`), `oavt.quote`/`oavt.receipt` artifacts, and new-task immutable reversals.
3. **MCP Conformance Scenario (`sep-NNNN.yaml`):** Export the MCP server checks (public-key-only startup refusal, `REQUIRE_OWNER_APPROVAL`, `self-approval-forbidden`, EIP-712 negative vectors) in the YAML format required by [MCP SEP Guidelines](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/community/sep-guidelines.mdx).
4. **Conformance Claim Rule (`SPEC.md` §14.2):** Any public conformance claim MUST state: `protocolVersion`, `conformanceLevel`, `@mobile-web3/conformance` version, run date, and every skipped or untested requirement.

---

## 8. References

- Mobile-Web3 Spec v1 (§14 Conformance): <https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/docs/spec/v1/SPEC.md#14-conformance>
- `@mobile-web3/conformance` Package: <https://github.com/Kairose-master/mobile-web3/tree/9111be8689030f410bc7722f20ff033068e6f508/packages/conformance>
- `OkrwConversionPool.sol` & Foundry Tests: <https://github.com/Kairose-master/mobile-web3/tree/9111be8689030f410bc7722f20ff033068e6f508/contracts>
- A2A Roadmap (A2A Inspector & TCK): <https://github.com/a2aproject/A2A/blob/main/docs/roadmap.md>
- MCP SEP Guidelines (Conformance Test Requirement): <https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/community/sep-guidelines.mdx>
- EIP-712: <https://eips.ethereum.org/EIPS/eip-712>
- ERC-1271: <https://eips.ethereum.org/EIPS/eip-1271>
- RFC 8785 (JCS): <https://www.rfc-editor.org/info/rfc8785/>
- RFC 9457 (Problem Details): <https://www.rfc-editor.org/info/rfc9457/>

## Companion Documents

- [A2A extension: owner-approved value transfer](./a2a-owner-approved-value-transfer.md)
- [AP2 compatibility note: quote-bound owner approvals](./ap2-quote-bound-owner-approval.md)
- [MCP extension draft: out-of-band signed owner approval](./mcp-oob-signed-owner-approval.md)
