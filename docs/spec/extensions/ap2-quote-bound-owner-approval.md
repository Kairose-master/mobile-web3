# AP2 Compatibility Note & Extension Profile: Quote-Bound EIP-712 Owner Approvals for On-Chain Value Conversion

| Field | Value |
| :--- | :--- |
| **Author** | Jinu Jang (장진우, `@Kairose-master`) |
| **Date** | 2027-01-01 (updated for `main` @ `9111be8`) |
| **License** | Apache-2.0 |
| **Target Protocol** | Agent Payments Protocol (AP2) v0.2 (`google-agentic-commerce/AP2`; core specification governed at FIDO Alliance) |
| **Document Type** | Compatibility Note & Extension Profile (VDC Format + Checkout Object + Payment Instrument) |
| **Reference Implementation** | [`Kairose-master/mobile-web3`](https://github.com/Kairose-master/mobile-web3) (`main` @ `9111be8`: `packages/protocol`, `contracts/src/OkrwConversionPool.sol`) |

---

## 1. Abstract

This document analyzes compatibility between the **Agent Payments Protocol (AP2) v0.2** ([`google-agentic-commerce/AP2`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/specification.md)) and the **Mobile-Web3 App2App Protocol v1** (`mobile-web3-app2app/v1`), and specifies an AP2 extension profile for **quote-bound, EIP-712 owner-signed on-chain value conversions**. We distinguish precisely what AP2 v0.2 already provides—its five-role architecture, non-agentic Trusted Surface invariant, open/closed `Checkout Mandate` and `Payment Mandate` schemas, SD-JWT cryptographic binding, and four normative extension points—from the concrete gaps that arise when settling two-sided FX/points-to-stablecoin conversions directly on an EVM contract.

---

## 2. What AP2 v0.2 Already Covers (Precise Baseline)

Older summaries of AP2 still refer to v0.1 terminology (`IntentMandate`, `CartMandate`, `PaymentMandate`). Implementers MUST ground compatibility work in **AP2 v0.2** ([`docs/ap2/specification.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/specification.md), [`agent_authorization.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/agent_authorization.md), [`checkout_mandate.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/checkout_mandate.md), [`payment_mandate.md`](https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/payment_mandate.md)):

1. **Five Roles & Non-Agentic Trusted Surface:** AP2 defines **Shopping Agent (SA)** (expected agentic), **Trusted Surface (TS)** (**MUST be non-agentic**), **Merchant (M)**, **Credential Provider (CP)**, and **Merchant Payment Processor (MPP)**. It explicitly models the Shopping Agent as a potential attacker when LLM-driven and requires tamper-evident credentials signed on a non-agentic Trusted Surface.
2. **Two-Step Agent Authorization Framework:**
   - **Mandate Delegation:** User reviews Mandate Content on a Trusted Surface and delegates a signed Mandate to the Agent (via **User Credential** using [OpenID4VP](https://openid.net/specs/openid4vp-1_0.html) `transaction_data` + [SD-JWT (RFC 9901)](https://datatracker.ietf.org/doc/rfc9901/), or **Trusted Agent Provider**). Notably, `agent_authorization.md` explicitly notes that future models *"include a directly trusted user key, rather than a full credential, such as a passkey or hardware-attested key."*
   - **Action Authorization:** Agent presents the Mandate to the Verifier and receives a signed **Receipt**.
3. **Closed and Open Mandates (v0.2):**
   - **Checkout Mandate** (`vct: "mandate.checkout.1"` closed; `"mandate.checkout.open.1"` open): Closed form binds user approval to a merchant-signed `checkout_jwt` via `checkout_hash`. Open form supports `checkout.allowed_merchants` and `checkout.line_items`.
   - **Payment Mandate** (`vct: "mandate.payment.1"` closed; `"mandate.payment.open.1"` open): Authorizes payment for a checkout. Open form defines rich constraints: `payment.agent_recurrence`, `payment.allowed_payees`, `payment.allowed_payment_instruments`, `payment.allowed_pisps`, `payment.amount_range`, `payment.budget`, `payment.reference`, and `payment.execution_date`.
4. **Four Official Extension Points (`specification.md#extension-points`):**
   - **Mandate Constraints** (custom `type`, schema, evaluation algorithm)
   - **Checkout Object** (custom merchant-signed Checkout JWT payload)
   - **Payment Instrument** (custom `type` in `PaymentInstrument`)
   - **Verifiable Digital Credential Formats (VDCs)** (alternative cryptographic wrappers beyond SD-JWT)

---

## 3. Precise Gaps for Quote-Bound On-Chain Value Conversion

AP2 v0.2 is designed for retail commerce checkouts over fiat/card/bank rails (often paired with UCP). Four concrete gaps remain when applying AP2 to two-sided points-to-stablecoin or FX conversions settled by an EVM smart contract:

1. **Single ISO-4217 Currency Amount Schema:** AP2's normative [`types/amount.json`](https://github.com/google-agentic-commerce/AP2/blob/main/code/sdk/schemas/ap2/types/amount.json) restricts every amount to an integer in minor units plus a 3-letter ISO-4217 alphabetic currency code (`amount`, `currency`). It cannot natively express a **two-sided conversion quote** (`amountIn` in non-ISO app points, `amountOut` in 18-decimal on-chain `OKRW`, rational rate `rateNumerator`/`rateDenominator`, optional non-convertible `bonusAmountOut`, and `appPoolAddress`).
2. **No On-Chain Settlement Contract Verification:** AP2 mandates are verified off-chain by Merchants, Credential Providers, and Processors. When settlement occurs on a public EVM chain, an SD-JWT (`ES256` / P-256 + base64url JSON disclosures) is expensive and non-standard to verify inside Solidity; without on-chain verification, the settlement contract must blindly trust the off-chain facilitator or relayer. This exact gap is currently under discussion in [AP2 Issue #255 (*On-chain settlement-side mandate binding for AP2*)](https://github.com/google-agentic-commerce/AP2/issues/255).
3. **Direct Owner-Key Settlement Without an External VDC Issuer:** AP2's primary User Credential model relies on an external Issuer trusted by the Verifier (via OpenID4VCI/OpenID4VP). In Web3 self-custodial wallets, the owner's EVM address *is* the directly verified authority via [EIP-712](https://eips.ethereum.org/EIPS/eip-712) (and [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271) for smart accounts), with domain separation bound to `(chainId, verifyingContract, salt = partnerIdHash)`.
4. **Atomic Single-Use Nonce & Conversion-ID Replay Refusal On-Chain:** AP2's dispute model verifies receipts off-chain (`sd_hash`), whereas an on-chain conversion pool requires deterministic `(owner, nonce)` and `conversionId` consumption inside the same EVM state transition that transfers native coin (`OkrwConversionPool.sol:settleOutboundWithOwnerApproval`).

---

## 4. Normative Concept Mapping (`mobile-web3` ↔ AP2 v0.2)

| `mobile-web3-app2app/v1` Concept | AP2 v0.2 Equivalent | Alignment & Delta |
| :--- | :--- | :--- |
| **Calling AI Agent** (`agent`, `agentIdHash`) | **Shopping Agent (SA)** (Agentic) | Direct match. Treated as untrusted / potential attacker in both specs. |
| **Owner Signer** (external wallet / CLI / iOS MW3 Wallet) | **Trusted Surface (TS)** (Non-Agentic) | Direct match. Both specs mandate that the signing UI MUST be non-agentic and render signed terms directly. |
| **Partner Value App / Coordinator** | **Merchant (M)** + **Merchant Payment Processor (MPP)** | Combined role (explicitly permitted by AP2 `specification.md`: *"a single entity [may] play multiple roles"*). |
| **`OkrwConversionPool.sol`** (On-chain settler) | **Settlement Rail / On-Chain Verifier** | Extends AP2 MPP verification directly into the EVM contract. |
| **`ProtocolQuote`** (`quoteHash = keccak256(JCS(quote))`) | **Merchant-signed Checkout Object** (`checkout_jwt` / `checkout_hash`) | Maps cleanly via AP2's **Checkout Object** extension point; adds two-sided FX fields and JCS canonical hash. |
| **`OwnerApproval`** (EIP-712 v1, 12 fields) | **Closed Checkout + Payment Mandate** (`mandate.checkout.1` + `mandate.payment.1`) | Single atomic EIP-712 envelope binds both *what* is converted (`quoteHash`, `amountIn`, `amountOut`) and *payment settlement* (`recipient`, `nonce`, `deadline`, `verifyingContract`). |
| **`DelegationMandate`** (EIP-712 v1, 10 fields) | **Open Payment Mandate** (`mandate.payment.open.1`) | `maxPerTxOkrwMinor` ↔ `payment.amount_range`; `maxWindowOkrwMinor` + `windowSeconds` ↔ `payment.budget` + `payment.agent_recurrence`; `partnerIdHash` ↔ `payment.allowed_payees`; `expiresAt` ↔ `exp`. **Key difference:** in `mobile-web3` v1, a `DelegationMandate` *further restricts* an agent and does NOT remove the requirement for per-quote `OwnerApproval` on outbound settlement. |
| **`Revocation`** (`targetKind`: mandate / approval / partner_key) + `revokeNonce(nonce)` | Mandate revocation (out-of-band / verifier-enforced) | Adds owner-executable on-chain nonce revocation (`OkrwConversionPool.revokeNonce`) that works even while the pool is paused. |
| **`ProtocolReceipt`** (Ed25519 / secp256k1 over JCS) | **Checkout Receipt** + **Payment Receipt** | Maps directly; adds `settlementTxHash` for independent on-chain verification. |

---

## 5. Proposed AP2 Extension Profile (`ap2-ext-evm-quote-approval/v1`)

Rather than forking AP2, this profile uses **three of AP2 v0.2's four normative extension points**:

### 5.1 Checkout Object Extension: `fx_quote.v1`

A partner issues a `ProtocolQuote` (canonicalized via [RFC 8785 JCS](https://www.rfc-editor.org/info/rfc8785/)) wrapped as an AP2 Checkout Object whose `checkout_hash` is defined as `quoteHash = keccak256(utf8(JCS(quote without "quoteHash")))`:

```json
{
  "type": "fx_quote.v1",
  "protocolVersion": "1.0",
  "quoteId": "quote-1",
  "quoteHash": "0x...",
  "partnerId": "demo-app",
  "direction": "outbound",
  "assetSymbol": "PTS",
  "amountIn": "100",
  "amountOut": "100000000000000000000",
  "rateNumerator": "1000000000000000000",
  "rateDenominator": "1",
  "appPoolAddress": "0x...",
  "issuedAt": 1800000000,
  "expiresAt": 1800000300
}
```

### 5.2 VDC Format Extension: `eip712-owner-approval-v1`

Using AP2's **Verifiable Digital Credential Formats** extension point (`specification.md#verifiable-digital-credential-formats-vdcs`), a directly-trusted owner key (per `agent_authorization.md` note) signs a closed mandate as an EIP-712 `OwnerApproval` envelope:

- **Domain:** `EIP712Domain(name="MobileWeb3App2App", version="1", chainId, verifyingContract, salt=keccak256(utf8(partnerId)))`
- **Struct:** `OwnerApproval(bytes32 conversionId, bytes32 quoteHash, bytes32 partnerIdHash, address owner, address agent, bytes32 agentIdHash, uint8 direction, uint256 amountIn, uint256 amountOut, address recipient, uint256 nonce, uint256 deadline)`
- **Verification:** Verifiers (off-chain MPP/Partner AND on-chain settlement contract) check `registeredOwnerAccount[partnerIdHash][owner] != 0`, canonical low-`s` / `v ∈ {27, 28}` ECDSA recovery for EOAs **or** ERC-1271 `isValidSignature(digest, signature) == 0x1626ba7e` for deployed smart-account owners (with optional off-chain ERC-6492 support via `publicClient`), `block.timestamp <= deadline`, unused `(owner, nonce)`, unused `conversionId`, and exact match with `fx_quote.v1`.
- **Dual-Credential Bridge (Optional):** When an AP2 Merchant or Credential Provider requires an SD-JWT `mandate.payment.1` for off-chain audit/dispute parity, the Trusted Surface MAY embed the EIP-712 `OwnerApproval` envelope inside the Payment Mandate's `payment_instrument` payload and bind `transaction_id` to `conversionId` and `checkout_hash` to `quoteHash`.

### 5.3 Payment Instrument Extension: `evm_native_pool_settlement`

```json
{
  "id": "eip155:31337:0x000000000000000000000000000000000000a221",
  "type": "evm_native_pool_settlement",
  "chainId": 31337,
  "verifyingContract": "0x000000000000000000000000000000000000a221",
  "owner": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "recipient": "0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266",
  "approvalScheme": "eip712-owner-approval-v1"
}
```

---

## 6. Related Work & Honest Positioning

| Project / Proposal | Link | Relationship to This Profile |
| :--- | :--- | :--- |
| **AP2 Issue #255 (RIVR `MandateEnvelope`)** | [`google-agentic-commerce/AP2#255`](https://github.com/google-agentic-commerce/AP2/issues/255) | Proposes token-level EIP-712/ERC-1271 verification of AP2 constraints (principal+agent signatures, per-tx/cumulative caps, asset allowlist, sanctions/KYA). **Complementary:** RIVR enforces standing token-transfer constraints at an ERC-20 token contract, whereas `mobile-web3` binds a single human signature to a two-sided partner FX quote (`quoteHash`, `amountIn`, `amountOut`) at a native-coin conversion pool. Both converge on RFC 8785 JCS canonical hashing and EIP-712 on-chain enforcement. |
| **AP2 Discussion #291 (ERC-8004 + ERC-8183 + x402)** | [`google-agentic-commerce/AP2` Discussion #291](https://github.com/google-agentic-commerce/AP2/discussions/291) | Explores ERC-8004 agent identity and conditional escrow with x402 settlement. `mobile-web3` already supports optional ERC-8004 draft metadata (`AgentCard` & `PartnerManifest`) and experimental x402 v2 fee headers. |
| **Safe Smart Accounts (ERC-1271)** | [`ERC-1271`](https://eips.ethereum.org/EIPS/eip-1271), [Safe Docs](https://docs.safefoundation.org/features/eip-7702/7702-safe) | **Supported (`main` @ `9111be8`):** `OkrwConversionPool.sol` delegates contract-code owners (`owner.code.length > 0`) to OpenZeppelin `SignatureChecker.isValidERC1271SignatureNow` (`0x1626ba7e`), and `@mobile-web3/protocol` verifies ERC-1271 and counterfactual ERC-6492 via `publicClient`. Counterfactual wallets must be deployed on the settlement chain before on-chain settlement. |
| **GIWA Yeonjang (EIP-7702 Policies)** | [`docs.giwa.io/.../ai-agents.md`](https://docs.giwa.io/giwa-ecosystem/giwa-yeonjang/ai-agents.md) | Enforces on-chain spending-limit policies (analogous to AP2 Open Payment Mandate / `mobile-web3` `DelegationMandate`) on GIWA OP-Stack L2 (Sepolia chain `91342`; mainnet in development). Does not provide per-quote human approval. |

---

## 7. Security Considerations

1. **Trusted Surface Integrity:** Consistent with AP2 `specification.md`, the Owner Signer MUST be non-agentic and MUST display the decoded `fx_quote.v1` terms (`amountIn`, `amountOut`, `rate`, `recipient`, `expiresAt`) directly from the canonicalized payload, never from Shopping Agent text.
2. **Domain & Partner Isolation:** Including `partnerIdHash` as the EIP-712 `salt` prevents a signature created for Partner A from replaying against Partner B even if both share a chain and contract deployment pattern.
3. **Coordinator & Registrar Trust Boundary:** `OkrwConversionPool.sol` enforces an on-chain partner owner registry (`registeredOwnerAccount[partnerIdHash][owner]`, managed solely by `issuer` or `partnerRegistrars[partnerIdHash]`), rejecting unregistered owners with `OwnerNotRegistered` so a compromised coordinator cannot substitute arbitrary attacker EOAs. Remaining boundary: the pool still relies on off-chain verification for partner point balances and `quoteHash` correspondence; deployments MUST isolate the issuer/registrar keys from the hot coordinator key, and isolate the coordinator key from the Shopping Agent.
4. **Selective Disclosure Trade-off:** Unlike SD-JWTs, raw EIP-712 approvals submitted on-chain expose `owner`, `recipient`, `partnerIdHash`, and `amountOut` in calldata/events. Deployments requiring privacy MUST avoid placing PII (`userId`, email, legal name) in any on-chain field, keeping PII strictly off-chain per `docs/spec/v1/SPEC.md` §13.3.

---

## 8. Recommended Submission Venue

Per `google-agentic-commerce/AP2` `CONTRIBUTING.md` and [Issue #255](https://github.com/google-agentic-commerce/AP2/issues/255):
- **Normative Core Extension:** Submit to the **FIDO Alliance Payments Technical Working Group (TWG)** (for the `fx_quote.v1` Checkout Object and `evm_native_pool_settlement` Payment Instrument) and coordinate with the **FIDO Agentic Authentication TWG** (for the `eip712-owner-approval-v1` directly-trusted-key VDC format).
- **SDK / Sample Alignment:** Open an informational issue or sample PR in [`google-agentic-commerce/AP2`](https://github.com/google-agentic-commerce/AP2/issues) referencing `#255`.

---

## 9. References

- AP2 v0.2 Core Specification: <https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/specification.md>
- AP2 Agent Authorization Framework: <https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/agent_authorization.md>
- AP2 Checkout Mandate: <https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/checkout_mandate.md>
- AP2 Payment Mandate: <https://github.com/google-agentic-commerce/AP2/blob/main/docs/ap2/payment_mandate.md>
- AP2 Amount Schema (`types/amount.json`): <https://github.com/google-agentic-commerce/AP2/blob/main/code/sdk/schemas/ap2/types/amount.json>
- AP2 Issue #255 (On-chain mandate binding): <https://github.com/google-agentic-commerce/AP2/issues/255>
- AP2 Discussion #291 (ERC-8004 + ERC-8183 + x402): <https://github.com/google-agentic-commerce/AP2/discussions/291>
- RFC 9901 (SD-JWT): <https://datatracker.ietf.org/doc/rfc9901/>
- OpenID4VP 1.0: <https://openid.net/specs/openid4vp-1_0.html>
- EIP-712: <https://eips.ethereum.org/EIPS/eip-712>
- ERC-1271: <https://eips.ethereum.org/EIPS/eip-1271>
- RFC 8785 (JCS): <https://www.rfc-editor.org/info/rfc8785/>
- Mobile-Web3 Spec v1 & Contract: <https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/docs/spec/v1/SPEC.md>, <https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/contracts/src/OkrwConversionPool.sol>

## Companion Documents

- [A2A extension: owner-approved value transfer](./a2a-owner-approved-value-transfer.md)
- [MCP extension draft: out-of-band signed owner approval](./mcp-oob-signed-owner-approval.md)
- [Conformance test profile](./conformance-test-profile.md)
