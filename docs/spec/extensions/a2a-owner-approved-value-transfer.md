# A2A Extension Proposal: Owner-Approved Value Transfer (`owner-approved-value-transfer/v1`)

| Field | Value |
| :--- | :--- |
| **Author** | Jinu Jang (장진우, `@Kairose-master`) |
| **Date** | 2027-01-01 (updated for `main` @ `9111be8`) |
| **License** | Apache-2.0 |
| **Target Protocol** | Agent2Agent (A2A) Protocol v1.0 (`a2aproject/A2A`) |
| **Extension Type** | Profile + State-Machine Metadata Extension (no new core RPC methods; no new core `TaskState` enum values) |
| **Proposed Tier** | Independent listing first → Experimental (`experimental-ext-owner-approved-value-transfer`) upon Maintainer sponsorship |
| **Draft Extension URI** | `https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SPEC.md` (proposed permanent URI upon graduation: `https://a2a-protocol.org/extensions/owner-approved-value-transfer/v1`) |
| **Reference Implementation** | [`Kairose-master/mobile-web3`](https://github.com/Kairose-master/mobile-web3) (`main` @ `9111be8`: `packages/protocol`, `packages/a2a`, `contracts/src/OkrwConversionPool.sol`) |

---

## 1. Abstract

This proposal specifies an Agent2Agent (A2A) v1.0 **Profile and State-Machine Metadata Extension** for **owner-approved value transfer** (`owner-approved-value-transfer/v1`). It enables an A2A client agent to request a two-sided value conversion or transfer quote from a serving agent, pause task execution until the human asset owner signs an out-of-band [EIP-712](https://eips.ethereum.org/EIPS/eip-712) typed approval bound to that exact quote (`quoteHash`, `amountIn`, `amountOut`, `recipient`, `partnerIdHash`, `nonce`, `deadline`), verify and settle the transfer on-chain with replay refusal, and return a signed partner receipt as an A2A `Artifact`. The extension adds no new core RPC methods and no new `TaskState` enum values; all extension semantics are carried via `AgentCard.capabilities.extensions`, `A2A-Extensions` header opt-in, `TaskStatus.message.metadata`, and structured `DataPart`/`Artifact` payloads conforming to [A2A v1.0](https://github.com/a2aproject/A2A/blob/main/docs/specification.md).

---

## 2. Motivation

A2A v1.0 provides agent discovery (`AgentCard`), stateful task lifecycles (`Task`, `TaskState`, `Artifact`), and transport security, including `TASK_STATE_AUTH_REQUIRED` and `TASK_STATE_INPUT_REQUIRED` ([A2A Specification v1.0, §4.1.3 and §7.6](https://github.com/a2aproject/A2A/blob/main/docs/specification.md)). However, **§7.6.4 (In-Task Authorization Scope)** explicitly leaves authorization semantics out of the core protocol:

> *"The `TASK_STATE_AUTH_REQUIRED` state signals that additional authorization is required to continue processing a Task. The A2A protocol does not define the scope, representation, validity, or revocation semantics of the authorization decision or credential obtained in response to this state. ... The meaning and scope of any resulting authorization decision or credential MUST be defined by the agent's implementation, by the credential issuer, or by an A2A extension."* ([A2A v1.0 §7.6.4](https://github.com/a2aproject/A2A/blob/main/docs/specification.md#764-in-task-authorization-scope))

When an A2A task moves financial value—such as converting in-app loyalty points into an on-chain stablecoin (e.g., KRW-denominated native coin `OKRW`) and back—three concrete requirements emerge that core A2A does not solve:

1. **Agent-to-agent authentication is not owner consent.** Even if an A2A request is signed by the calling agent's transport key (e.g., Ed25519 envelope or OAuth 2.0 client credentials), a prompt-injected or buggy agent can request an unauthorized transfer. Authority to move value MUST come from the asset owner's cryptographic signature over exact economic terms, never from the agent.
2. **Binding approval to an exact, immutable quote.** In FX or points-to-stablecoin conversions, a simple fiat amount is insufficient; the owner must approve the exact input amount, output amount, rate, partner, recipient, single-use nonce, and expiry so neither the agent nor a compromised relayer can alter terms after signing.
3. **On-chain settlement verification and replay refusal.** Off-chain task completion states do not guarantee that value moved once and only once. The approval structure carried over A2A MUST be directly verifiable by an EVM settlement contract (e.g., `OkrwConversionPool.sol`), which enforces expiry, nonce uniqueness, conversion ID uniqueness, and per-transaction caps before transferring funds.

---

## 3. Related Proposals and Honest Positioning

Before proposing a new extension, we surveyed active A2A extensions and proposals listed in [`a2aproject/A2A/docs/topics/extensions-list.md`](https://github.com/a2aproject/A2A/blob/main/docs/topics/extensions-list.md) and open issues in `a2aproject/A2A`:

| Existing Proposal / Extension | Venue & Link | Scope | Overlap & Concrete Gap Addressed Here |
| :--- | :--- | :--- | :--- |
| **Sanction Gate** | [`a2aproject/A2A#2250`](https://github.com/a2aproject/A2A/issues/2250) (Open) | Bounded human authorization for irreversible actions via `metadata`/`DataPart`; classifies evidence as `cryptographic` / `procedural` / `asserted`. | **Closest human-approval overlap.** Sanction Gate is domain-neutral and does not define a two-sided FX quote hash, an EVM EIP-712 typed-data schema, or on-chain settlement replay enforcement. Our extension can act as a concrete `cryptographic` value-transfer profile compatible with Sanction Gate's taxonomy. |
| **A202 Commercial Extension** | [`a2aproject/A2A#2143`](https://github.com/a2aproject/A2A/issues/2143) (Open) | B2B delegated organizational authority, multi-round negotiation state machine, and conformance suite. | Covers B2B multi-party commercial negotiation and delegation narrowing; does not target consumer owner-signed EIP-712 on-chain pool settlement. |
| **Agent Payments Protocol (AP2)** | [`google-agentic-commerce/AP2`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/specification.md) (Independent A2A Ext) | Verifiable `Checkout Mandate` and `Payment Mandate` (v0.2, SD-JWT + OpenID4VP) for agentic commerce. | Covers merchant checkout and single-currency ISO-4217 payment rails (`types/amount.json`). Does not natively represent two-sided FX/points conversion quotes or direct EVM contract EIP-712 verification (see our companion AP2 Compatibility Note). |
| **A2A x402 Payments Extension** | [`google-agentic-commerce/a2a-x402`](https://github.com/google-agentic-commerce/a2a-x402/blob/main/spec/v0.2/spec.md) (Independent A2A Ext) | HTTP 402 / crypto pay-per-call service fees via `x402.payment.*` metadata. | Solves agent-paid API/service fees, not owner-approved conversion of in-app value with partner quotes and receipts. `mobile-web3` treats x402 v2 as an optional orthogonal fee layer (§10.4 of `SPEC.md`). |
| **AlgoVoi Payment Extensions** | [`a2aproject/A2A#1897`](https://github.com/a2aproject/A2A/issues/1897), [PR #1886](https://github.com/a2aproject/A2A/pull/1886) | Compliance Gate, Settlement Attestation, Composite Trust Query, RFC 9421 HTTP signing. | Complementary compliance and post-settlement attestation primitives; does not define pre-settlement owner EIP-712 quote approval. |
| **KYAPay A2A Extension** | [`a2aproject/A2A` Discussion #1601](https://github.com/a2aproject/A2A/discussions/1601) | Identity-linked JWT payments where client agent mints tokens. | Agent-minted JWT payment tokens rather than human owner out-of-band EIP-712 signature verified on-chain. |
| **OID4VP In-Task Auth & CRATB-Auth** | [`#1463`](https://github.com/a2aproject/A2A/issues/1463), [`#2355`](https://github.com/a2aproject/A2A/issues/2355) (Experimental) | OpenID4VP / SD-JWT credential presentation during `TASK_STATE_AUTH_REQUIRED`. | Identity/claim verification for agents and users; orthogonal to EVM EIP-712 settlement approvals. |
| **Safe (Smart Accounts)** | [Safe Docs](https://docs.safefoundation.org/features/eip-7702/7702-safe), [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271) | Multisig / smart-account EIP-712 `SafeTx` and `isValidSignature(bytes32,bytes)` (`0x1626ba7e`). | **Supported (`main` @ `9111be8`):** Both `OkrwConversionPool.sol` (via OpenZeppelin `SignatureChecker.isValidERC1271SignatureNow`) and `@mobile-web3/protocol` (via optional `publicClient`) verify deployed ERC-1271 smart accounts such as Safe. Counterfactual ERC-6492 wallets are verified off-chain only and must be deployed on the settlement chain before on-chain settlement. |
| **GIWA Yeonjang** | [`docs.giwa.io/.../ai-agents.md`](https://docs.giwa.io/giwa-ecosystem/giwa-yeonjang/ai-agents.md) | EIP-7702 on-chain spending-limit policies (per-tx, period cap, expiry, fixed recipient, pause) on GIWA OP-Stack L2 (Sepolia chain ID `91342`; mainnet in development). | Enforces standing on-chain spending budgets—analogous to `mobile-web3`'s `DelegationMandate`—not per-quote two-sided FX approval signed by the owner. |

---

## 4. Requirements Language

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in BCP 14 ([RFC 2119](https://www.rfc-editor.org/info/rfc2119/), [RFC 8174](https://www.rfc-editor.org/info/rfc8174/)).

---

## 5. Extension Declaration and Negotiation

### 5.1 Agent Card Declaration

Per [A2A v1.0 §4.6.1 (Extension Declaration)](https://github.com/a2aproject/A2A/blob/main/docs/specification.md#461-extension-declaration) and [Extensions in A2A](https://github.com/a2aproject/A2A/blob/main/docs/topics/extensions.md), a serving agent declares support in `AgentCard.capabilities.extensions`:

```json
{
  "uri": "https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SPEC.md",
  "description": "Requires out-of-band owner EIP-712 v1 approval bound to an exact quote before settling value transfers.",
  "required": true,
  "params": {
    "protocolId": "mobile-web3-app2app/v1",
    "protocolVersion": "1.0",
    "approvalSchemes": ["eip712"],
    "chainId": 31337,
    "verifyingContract": "0x000000000000000000000000000000000000a221",
    "partnerId": "demo-app",
    "partnerIdHash": "0x...",
    "supportedDirections": ["outbound", "inbound"],
    "erc1271Supported": true,
    "conformanceLevel": 2
  }
}
```

**Normative rules:**

1. **Version separation:** `AgentCard.supportedInterfaces[].protocolVersion` declares the A2A protocol version (e.g., `"1.0"`). `params.protocolVersion` declares this extension's payload version (`"1.0"`). Implementations MUST NOT conflate the two.
2. **Required flag:** Agents whose primary skills move value SHOULD set `required: true` so extension-unaware clients fail fast rather than treating `TASK_STATE_INPUT_REQUIRED` or `TASK_STATE_AUTH_REQUIRED` as a generic prompt.
3. **Client opt-in:** Clients targeting A2A v1.0 MUST declare activation via the `A2A-Extensions` request header containing the extension URI (legacy A2A v0.3 clients use `X-A2A-Extensions`).
4. **Domain pinning:** Clients and Owner Signers MUST pin `chainId`, `verifyingContract`, and `partnerIdHash` from a verified Agent Card or Partner Manifest configuration, never trusting untrusted domain fields supplied inside a quote message alone.

---

## 6. Task Lifecycle and State Machine Mapping

This extension is a **Profile + State-Machine Metadata Extension**. It introduces **no new core `TaskState` enum values**, mapping the 15 normative conversion states of `mobile-web3-app2app/v1` (`packages/protocol/src/constants.ts`, `docs/spec/v1/SPEC.md` §9 and §10.3) onto A2A v1.0 `TaskState` values ([A2A v1.0 §4.1.3](https://github.com/a2aproject/A2A/blob/main/docs/specification.md#413-taskstate)) while carrying the exact substate in `TaskStatus.message.metadata["oavt.conversionState"]`.

### 6.1 Normative State Mapping Table

| Extension Substate (`oavt.conversionState`) | Core A2A v1.0 `TaskState` | Terminal? | Required Artifact / Metadata |
| :--- | :--- | :---: | :--- |
| `QUOTED` (quote-only task) | `TASK_STATE_COMPLETED` | Yes | `oavt.quote` artifact + unsigned `oavt.approval-request` artifact |
| `REQUESTED` | `TASK_STATE_SUBMITTED` | No | `oavt.conversionId` in metadata |
| `AWAITING_OWNER_APPROVAL` | `TASK_STATE_INPUT_REQUIRED` (or `TASK_STATE_AUTH_REQUIRED` when gated via §7.6) | No | `oavt.quote` + `oavt.approval-request` (with EIP-712 domain & unsigned message) |
| `APPROVED` | `TASK_STATE_WORKING` | No | Verified `OwnerApproval` recorded; awaiting hold/escrow |
| `HELD` | `TASK_STATE_WORKING` | No | Outbound in-app points held |
| `ESCROWED` | `TASK_STATE_WORKING` | No | Inbound on-chain funds escrowed |
| `SETTLING` | `TASK_STATE_WORKING` | No | On-chain settlement transaction submitted |
| `SETTLED` | `TASK_STATE_COMPLETED` | Yes | Signed `oavt.receipt` artifact (`settlementTxHash` included when on-chain) |
| `REJECTED` | `TASK_STATE_REJECTED` | Yes | `oavt.error` (`application/problem+json` shape, RFC 9457) or owner-rejection receipt |
| `CANCELED` | `TASK_STATE_CANCELED` | Yes | Signed `oavt.receipt` in `CANCELED` state |
| `EXPIRED`, `RELEASED`, `REFUNDED` | `TASK_STATE_FAILED` | Yes | Signed `oavt.receipt` + `oavt.error` (`MW3_QUOTE_EXPIRED` / `MW3_APPROVAL_EXPIRED` / `MW3_SETTLEMENT_FAILED`) |
| `REVERSAL_PENDING` | **New Task** in `TASK_STATE_WORKING` | No | `Message.referenceTaskIds` MUST reference the original `SETTLED` task ID |
| `REVERSED` | That **New Task** in `TASK_STATE_COMPLETED` | Yes | Signed `oavt.receipt` in `REVERSED` state; `settlementTxHash` remains original settlement |

### 6.2 Task Immutability and Reversals

Per [A2A Life of a Task (Task Immutability)](https://github.com/a2aproject/A2A/blob/main/docs/topics/life-of-a-task.md#task-immutability), once a task reaches `TASK_STATE_COMPLETED` (`SETTLED`), it MUST NOT be restarted. A reversal MUST initiate a new A2A `Task` within the same `contextId`, referencing the settled task via `Message.referenceTaskIds`. The signed partner `ProtocolReceipt`—not the A2A `TaskState`—is the authoritative financial record.

### 6.3 Two-Turn Interrupted Flow vs. Pre-Signed Single-Turn Flow

Implementations MUST support at least one of the following flows and declare it in skill descriptions:

- **Flow A (Two-Turn Interrupted Task):** Client sends a conversion intent → Server computes a quote, transitions to `TASK_STATE_INPUT_REQUIRED` (with `oavt.conversionState = "AWAITING_OWNER_APPROVAL"`), and attaches `oavt.quote` and `oavt.approval-request` → Client relays the raw quote to an external Owner Signer → Owner signs the EIP-712 `OwnerApproval` → Client resumes the same `taskId` with an `oavt.owner-approval` `DataPart` → Server verifies signature, domain, expiry, nonce, and quote hash, settles on-chain, and transitions to `TASK_STATE_COMPLETED` with `oavt.receipt`.
- **Flow B (Separate Quote Task + Pre-Signed Convert Task):** Client completes a quote task (`app2app.quote`, returning `oavt.quote`) → Owner signs out-of-band → Client submits a convert task (`app2app.convert`) carrying the full `ConversionRequest` including `approval` (as implemented in `packages/a2a/src/conversion-agent.ts`).

---

## 7. Normative Artifacts and Cryptographic Verification

All extension payloads MUST be transmitted as structured JSON (`application/json` `DataPart` or `Artifact`). Agents MUST NOT reconstruct an `OwnerApproval` from natural language.

### 7.1 Canonical Quote Artifact (`oavt.quote`)

The quote MUST contain `protocolVersion`, `quoteId`, `quoteHash`, `partnerId`, `direction` (`"outbound"` | `"inbound"`), `userId`, `assetSymbol`, `amountIn`, `amountOut`, `rateNumerator`, `rateDenominator`, `appPoolAddress`, `issuedAt`, and `expiresAt` (all `uint256` values as base-10 decimal strings; timestamps as Unix seconds).

`quoteHash` MUST equal `keccak256(utf8(JCS(quote without "quoteHash")))` using [RFC 8785 (JCS)](https://www.rfc-editor.org/info/rfc8785/).

### 7.2 EIP-712 v1 Owner Approval (`oavt.owner-approval`)

The approval conforms to [EIP-712](https://eips.ethereum.org/EIPS/eip-712) (`"\x19\x01" || domainSeparator || hashStruct(message)`):

- **Domain (`EIP712Domain`):**
  - `name`: `"MobileWeb3App2App"`
  - `version`: `"1"`
  - `chainId`: target EVM chain ID (`uint256`)
  - `verifyingContract`: settlement contract address (`address`)
  - `salt`: `keccak256(utf8(partnerId))` (`bytes32`)
- **Primary Type (`OwnerApproval`, 12 static fields in exact order):**
  `OwnerApproval(bytes32 conversionId,bytes32 quoteHash,bytes32 partnerIdHash,address owner,address agent,bytes32 agentIdHash,uint8 direction,uint256 amountIn,uint256 amountOut,address recipient,uint256 nonce,uint256 deadline)`

### 7.3 Verification and Replay Refusal Rules

Before moving value, both the serving agent/partner AND (for Level 3 on-chain settlement) the settlement contract MUST enforce:

1. **Schema & Domain Check:** `domain` matches the pinned `name`, `version`, `chainId`, `verifyingContract`, and `salt == partnerIdHash`; mismatch fails with `MW3_DOMAIN_MISMATCH`.
2. **Quote Binding:** `message.quoteHash == quote.quoteHash`, `message.amountIn == quote.amountIn`, `message.amountOut == quote.amountOut`, and `message.direction` matches `quote.direction`.
3. **Expiry Check:** `nowSec <= message.deadline` (inclusive); otherwise fail with `MW3_APPROVAL_EXPIRED`.
4. **Canonical ECDSA Check (EOA):** Signature length MUST be 65 bytes (`r || s || v`), `s <= SECP256K1N_HALF` (`0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0`) to prevent malleability, `v ∈ {27, 28}`, and `ecrecover(digest, v, r, s) == message.owner` (rejecting `address(0)`).
5. **Single-Use Nonce & Conversion ID:** `(owner, nonce)` and `conversionId` MUST each settle at most once (`usedOwnerNonces[owner][nonce]`, `outboundSettlements[conversionId].isSettled`). Reuse MUST fail with `MW3_NONCE_REPLAY` (HTTP 409) / `NonceAlreadyUsed` on-chain.
6. **Optional Delegation Mandate:** If `mandateId` is present, verify the owner-signed `DelegationMandate`, confirm it is not revoked (`MW3_MANDATE_REVOKED`), and enforce `maxPerTxOkrwMinor`, `maxWindowOkrwMinor` over `windowSeconds`, and `allowedDirections` (`MW3_LIMIT_EXCEEDED`).

### 7.4 ERC-1271 Smart Contract Wallet & Counterfactual ERC-6492 Support

As of `mobile-web3` `main` @ `9111be8` (PR #15), both the protocol SDK (`@mobile-web3/protocol`) and `OkrwConversionPool.sol` support deployed [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271) smart contract wallets (such as Safe). Verifiers advertising `erc1271Supported: true` MUST:
- Accept variable-length `0x`-prefixed even-hex signatures (`maxLength: 4096`) in the `OwnerApproval`, `DelegationMandate`, and `Revocation` schemas.
- Detect contract code at `message.owner` (`owner.code.length > 0`) and validate `isValidSignature(digest, signature) == 0x1626ba7e` via `STATICCALL` (e.g., OpenZeppelin `SignatureChecker.isValidERC1271SignatureNow`), without applying EOA 65-byte / low-`s` / `v` restrictions to contract signatures.
- Enforce the same EIP-712 domain, partner owner registration, expiry, nonce, and conversion-ID replay rules regardless of wallet type.
- **ERC-6492 boundary:** Off-chain verifiers supplied with a `publicClient` MAY verify counterfactual ERC-6492 signatures, whereas on-chain settlement (`OkrwConversionPool.sol`) verifies deployed ERC-1271 contracts only; counterfactual wallets MUST be deployed on the settlement chain before on-chain settlement.

### 7.5 Signed Receipt Artifact (`oavt.receipt`)

Upon reaching a terminal state (`SETTLED`, `CANCELED`, `EXPIRED`, `RELEASED`, `REFUNDED`, `REVERSED`), the serving agent MUST attach a `ProtocolReceipt` artifact signed by an active key listed in the partner manifest (`Ed25519` or `secp256k1` over `utf8(JCS(receipt without "signature"))`).

---

## 8. Security Considerations

1. **Key Separation & Prompt Injection:** The calling A2A agent and the serving A2A agent MUST NEVER hold the owner's private signing key. The Owner Signer MUST render economic terms (`direction`, `partnerId`, `amountIn`, `amountOut`, `rate`, `recipient`, `expiresAt`) directly from the verified `quote` / EIP-712 message, never from an agent's natural-language summary.
2. **Transport vs. Approval Separation:** A2A transport authentication (e.g., Ed25519 envelopes in `packages/a2a/src/security.ts`, OAuth 2.0, or Agent Card JWS signatures) authenticates the *agent*, NOT the *owner*. Transport success MUST NOT substitute for `OwnerApproval`.
3. **Compromised Coordinator / Relayer & On-Chain Partner Owner Registry:** `OkrwConversionPool.sol` enforces an on-chain partner owner registry (`registeredOwnerAccount[partnerIdHash][owner] -> accountIdHash`, managed exclusively by `issuer` or `partnerRegistrars[partnerIdHash]` via `registerOwner`/`revokeOwner`) and reverts with `OwnerNotRegistered` for unregistered owners. A compromised coordinator key alone can no longer invent an attacker-controlled EOA to drain the pool. Remaining boundary: the contract does not verify off-chain point balances or validate `quoteHash`/`amountIn` against a partner's off-chain ledger; issuer and partner registrar keys MUST remain separate from the hot coordinator key, and the agent MUST NOT hold the coordinator key.
4. **L2 Settlement Finality:** When settling on OP-Stack L2s with preconfirmations (such as GIWA Flashblocks, ~200ms `preconfirmed` vs L1-posted `safe` and `finalized`), serving agents SHOULD NOT emit `SETTLED` receipts for high-value irreversible payouts based solely on `preconfirmed` status; they SHOULD wait for at least `safe` or `finalized` confirmation.
5. **RFC 9457 Error Discipline:** Errors MUST be returned with machine-readable `code` values (`MW3_*`) and fixed `retryable` flags; clients MUST NOT request a new owner signature after `MW3_SETTLEMENT_FAILED` without first reading the task/conversion state.

---

## 9. Reference Implementation

- **Repository:** [`https://github.com/Kairose-master/mobile-web3`](https://github.com/Kairose-master/mobile-web3) (Apache-2.0, commit `9111be8`)
- **Extension URI:** The reference implementation declares `https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SPEC.md` as its default URI in `AgentCard.capabilities.extensions`. The Agent Card option `specUrl` can override this value. The default URI is an identifier; this document records the proposed A2A extension.
- **A2A Binding:** `packages/a2a/src/agent-card.ts`, `packages/a2a/src/conversion-agent.ts`, `packages/a2a/src/security.ts` (supports A2A v1.0 & v0.3 JSON-RPC via `@a2a-js/sdk`)
- **EIP-712 & State Machine:** `packages/protocol/src/eip712.ts`, `packages/protocol/src/state-machine.ts`, `packages/protocol/src/constants.ts`
- **On-Chain Settlement Contract:** `contracts/src/OkrwConversionPool.sol` (`settleOutboundWithOwnerApproval`, `verifyOwnerApproval`, `revokeNonce`, `registerOwner`, `revokeOwner`, `isRegisteredOwner`; ERC-1271 via OpenZeppelin `SignatureChecker`). The current Maroo testnet pool was built from `e7e1287` and is source-verified at [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF).
- **Conformance Suite:** `packages/conformance` (26 automated HTTP checks + 23 deterministic signed test vectors including 5 ERC-1271 vectors) + Foundry unit/fuzz/invariant tests (`contracts/test/`)

---

## 10. References

- A2A Protocol Specification v1.0.0: <https://github.com/a2aproject/A2A/blob/main/docs/specification.md>
- A2A Extensions Guide: <https://github.com/a2aproject/A2A/blob/main/docs/topics/extensions.md>
- A2A Extensions List: <https://github.com/a2aproject/A2A/blob/main/docs/topics/extensions-list.md>
- A2A Life of a Task: <https://github.com/a2aproject/A2A/blob/main/docs/topics/life-of-a-task.md>
- A2A Issue #2250 (Sanction Gate): <https://github.com/a2aproject/A2A/issues/2250>
- A2A Issue #2143 (A202 Commercial Extension): <https://github.com/a2aproject/A2A/issues/2143>
- A2A Issue #1897 (AlgoVoi Payment Extensions): <https://github.com/a2aproject/A2A/issues/1897>
- A2A Discussion #1601 (KYAPay): <https://github.com/a2aproject/A2A/discussions/1601>
- EIP-712 (Typed structured data hashing and signing): <https://eips.ethereum.org/EIPS/eip-712>
- ERC-1271 (Standard Signature Validation Method for Contracts): <https://eips.ethereum.org/EIPS/eip-1271>
- RFC 8785 (JSON Canonicalization Scheme — JCS): <https://www.rfc-editor.org/info/rfc8785/>
- RFC 9457 (Problem Details for HTTP APIs): <https://www.rfc-editor.org/info/rfc9457/>
- GIWA AI Agents & Finality Docs: <https://docs.giwa.io/giwa-ecosystem/giwa-yeonjang/ai-agents.md>
- Mobile-Web3 App2App Protocol v1 Spec: <https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/docs/spec/v1/SPEC.md>

## Companion Documents

- [AP2 compatibility note: quote-bound owner approvals](./ap2-quote-bound-owner-approval.md)
- [MCP extension draft: out-of-band signed owner approval](./mcp-oob-signed-owner-approval.md)
- [Conformance test profile](./conformance-test-profile.md)
