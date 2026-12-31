# SEP-0000: Out-of-Band Cryptographically Signed Owner Approval for Value-Moving Tool Calls

- **Status**: Unassigned (discussion draft; no SEP number or sponsor assigned)
- **Type**: Extensions Track
- **Created**: 2026-12-31 (updated 2027-01-01 for `mobile-web3` `main` @ `9111be8`)
- **Author(s)**: Jinu Jang (`@Kairose-master`)
- **Sponsor**: None *(recommended sponsor: MCP Auth Working Group via [`modelcontextprotocol/ext-auth`](https://github.com/modelcontextprotocol/ext-auth))*
- **PR**: Not yet submitted

## Abstract

This SEP proposes an **Extensions Track** capability (`io.modelcontextprotocol/oob-signed-approval`) establishing a standard pattern for MCP tool calls that require an **out-of-band, cryptographically signed approval from a human asset owner**—bound to exact, canonicalized execution terms and verifiable both by the MCP server and by downstream on-chain settlement contracts. Under this pattern, an MCP server MUST obey a **public-key-only invariant** (holding no owner private key), separates quoting/challenge generation from value-moving execution, rejects client-side confirmation dialogs or elicitation `accept` responses as proof of consent, and verifies a single-use, domain-separated [EIP-712](https://eips.ethereum.org/EIPS/eip-712) (with optional [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271) smart-account fallback) signature over an exact canonical quote hash, recipient, amount, nonce, and expiry before executing the tool. The extension is designed to compose cleanly with the emerging Actionable Denials / Deferred Calls extension (`io.modelcontextprotocol/actionable-denials`, [`modelcontextprotocol/ext-auth#43`](https://github.com/modelcontextprotocol/ext-auth/pull/43)) and URL Mode Elicitation ([SEP-1036](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/887)).

## Motivation

When an AI model invokes MCP tools that move financial value—such as converting in-app points to an on-chain stablecoin, transferring tokens, or authorizing irreversible settlements—existing MCP mechanisms leave a critical cryptographic gap:

1. **Client confirmation dialogs are not verifiable by servers or settlement rails.** A prompt-injected model, compromised MCP client, or buggy host can invoke `tools/call` without genuine human consent; the MCP server has no cryptographic proof that the human owner saw and approved the exact parameters.
2. **Elicitation `accept` is not owner authorization.** [SEP-1036 (URL Mode Elicitation)](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/887) (Final) enables out-of-band browser interactions, and [`modelcontextprotocol/ext-auth#43`](https://github.com/modelcontextprotocol/ext-auth/pull/43) (integrating [SEP-2643](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2643) and [SEP-2848](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2848)) adds server-side deferred approval tasks. As reviewers noted on `ext-auth#43` (referencing `modelcontextprotocol#3589`), an elicitation `accept` indicates only that the client completed an interaction—it does *not* prove a specific human signed the exact arguments, nor does it produce a portable cryptographic artifact that an on-chain smart contract can independently verify.
3. **Passkey approvals do not directly verify on EVM settlement contracts.** [SEP-2672 (*Per-Call Passkey Verified Approval*)](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2672) proposes WebAuthn-based per-call binding (closed to route through a working group). WebAuthn P-256 assertions are well suited for Web2 servers, but EVM settlement pools require EIP-712 typed-data signatures (and ERC-1271 for smart accounts like Safe) so the settlement contract itself—not merely the MCP server—enforces owner consent, expiry, and replay refusal.

## Specification

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in BCP 14 ([RFC 2119](https://www.rfc-editor.org/info/rfc2119/), [RFC 8174](https://www.rfc-editor.org/info/rfc8174/)).

### 1. Public-Key-Only Server Invariant

An MCP server implementing this extension:

- **MUST NOT** generate, receive, store, or request an owner's private signing key or seed phrase through any tool, resource, prompt, configuration parameter, or elicitation mode (`form` or `url`).
- **MUST** refuse to start if configured with an owner private key.
- **MAY** pin the owner's public key or EVM address (`0x`-prefixed 20-byte hex) at configuration time. If no owner address is configured, value-moving tools **MUST** remain disabled or reject all calls.
- **MUST NOT** expose any tool that signs or self-approves a value transfer. If a tool accepts a boolean `selfApprove` flag (for negative testing or legacy compatibility), passing `selfApprove: true` **MUST** fail with error code `self-approval-forbidden`.

### 2. Capability Negotiation

Servers and clients advertise support during `initialize` under `capabilities.experimental` (or `capabilities.extensions` per MCP extension conventions):

```json
{
  "capabilities": {
    "extensions": {
      "io.modelcontextprotocol/oob-signed-approval": {
        "version": "1.0",
        "schemes": ["eip712-v1", "erc1271-v1"],
        "erc1271": true,
        "canonicalization": "rfc8785-jcs"
      }
    }
  }
}
```

- `schemes`: Non-empty array of supported signature envelope schemes. This specification defines `"eip712-v1"` (EOA secp256k1 ECDSA) and reserves `"erc1271-v1"` (smart contract wallet `isValidSignature` returning `0x1626ba7e` per [ERC-1271](https://eips.ethereum.org/EIPS/eip-1271)).
- `erc1271`: Boolean indicating whether the server and its downstream settlement verifier support ERC-1271 contract signers (e.g., Safe).

### 3. Tool Metadata Annotation

Value-moving tools declared via `tools/list` **SHOULD** include an extension metadata block under `_meta["io.modelcontextprotocol/oob-signed-approval"]`:

```json
{
  "name": "request_outbound_conversion",
  "description": "Execute an outbound conversion with a v1 EIP-712 OwnerApproval signed externally by the owner.",
  "_meta": {
    "io.modelcontextprotocol/oob-signed-approval": {
      "required": true,
      "quoteTool": "get_outbound_quote",
      "approvalParameter": "approval",
      "schemes": ["eip712-v1", "erc1271-v1"]
    }
  }
}
```

### 4. Two-Step Quote-and-Approve Protocol Flow

1. **Step 1 — Quote / Challenge (`quoteTool`):**
   - The client calls the quote tool (e.g., `get_outbound_quote`) with the requested terms.
   - The server returns `structuredContent` containing:
     - `quote`: A canonical JSON object including `quoteHash = keccak256(utf8(JCS(quote without "quoteHash")))` ([RFC 8785](https://www.rfc-editor.org/info/rfc8785/)), `amountIn`, `amountOut`, `rateNumerator`, `rateDenominator`, `partnerId`, `issuedAt`, and `expiresAt`.
     - `approvalRequest`: Unsigned signing context (`callerAgentId`, `recipient`, and `payer` if inbound).
   - The quote tool **MUST NOT** return a signed approval.

2. **Step 2 — Out-of-Band Owner Signing (External Trusted Signer):**
   - The host passes the raw JSON payload (never a model-paraphrased summary) to an external **Owner Signer** isolated from the agent's OS user, filesystem, and shell (e.g., a hardware wallet, mobile wallet app, or separate-account CLI signer such as `mobile-web3-owner-signer`).
   - The Owner Signer **MUST** recompute and verify `hashQuote(quote) == quote.quoteHash`, verify `quote.expiresAt > now`, display the decoded terms to the human owner, and—only upon explicit human confirmation—produce a signed `OwnerApproval` envelope.
   - If the client supports [SEP-1036 URL Mode Elicitation](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/887) or [`io.modelcontextprotocol/actionable-denials`](https://github.com/modelcontextprotocol/ext-auth/pull/43), the server **MAY** return an actionable denial / URL hint pointing to an out-of-band signing surface, provided that the server still verifies the resulting cryptographic signature on retry (never trusting an elicitation `accept` alone).

3. **Step 3 — Execution (`tools/call` with `approval`):**
   - The client invokes the value-moving tool with `idempotencyKey`, `quoteId`, `callerAgentId`, and the signed `approval` envelope (`protocolVersion: "1.0"`, `scheme: "eip712"`, 5-field `domain`, 12-field `message`, variable-length even-hex `signature` (`maxLength: 4096`: 65 bytes for EOAs, arbitrary length for ERC-1271 / off-chain ERC-6492 contract wallets)).
   - The server **MUST** validate:
     1. Schema strictness (`MW3_INVALID_SCHEMA`).
     2. Pinned EIP-712 domain (`name`, `version`, `chainId`, `verifyingContract`, `salt == keccak256(utf8(partnerId))`) (`MW3_DOMAIN_MISMATCH`).
     3. Quote hash & economic term equality (`quoteHash`, `amountIn`, `amountOut`, `direction`, `recipient`).
     4. Expiry (`nowSec <= deadline`) (`MW3_APPROVAL_EXPIRED`).
     5. Canonical signature verification: low-`s` (`s <= SECP256K1N_HALF`), `v ∈ {27, 28}`, `ecrecover(digest, v, r, s) == owner` matching the server's pinned owner address (`MW3_INVALID_SIGNATURE`). When `erc1271: true` and `owner.code.length > 0`, verify `IERC1271(owner).isValidSignature(digest, signature) == 0x1626ba7e`.
     6. Atomic single-use consumption of `(owner, nonce)` and `conversionId` before executing settlement (`MW3_NONCE_REPLAY`).

### 5. Structured Error Handling

When a value-moving tool is called without a valid approval, the server **MUST** return a tool error (`isError: true`) whose `structuredContent` contains a machine-readable error code:

| Error Code | Meaning | Client Action |
| :--- | :--- | :--- |
| `REQUIRE_OWNER_APPROVAL` | `approval` parameter omitted | Obtain out-of-band owner signature for the exact quote and retry |
| `self-approval-forbidden` | `selfApprove: true` supplied | Remove `selfApprove`; agents cannot approve value transfers |
| `MW3_INVALID_SCHEMA` | Malformed envelope or mismatched quote fields | Fix schema or request a fresh quote |
| `MW3_INVALID_SIGNATURE` | Forged, tampered, malleable (`s > N/2`), or wrong signer | Re-sign with the pinned owner key |
| `MW3_DOMAIN_MISMATCH` | Wrong `chainId`, `verifyingContract`, or `partnerIdHash` salt | Rebuild domain from pinned server configuration |
| `MW3_APPROVAL_EXPIRED` | `nowSec > message.deadline` | Request a new quote and fresh owner signature |
| `MW3_NONCE_REPLAY` | `(owner, nonce)` already consumed | Reconcile prior conversion; use a new nonce if needed |

## Rationale

- **Why EIP-712 instead of MCP-only OAuth or WebAuthn?** OAuth scopes and WebAuthn assertions (as in [SEP-2672](https://github.com/modelcontextprotocol/modelcontextprotocol/pull/2672)) terminate at the MCP server. Binding the approval as an EIP-712 typed-data signature allows the **downstream on-chain settlement contract** (`OkrwConversionPool.sol`) to independently verify the exact same human signature, removing the MCP server as a single point of compromise for unauthorized payouts.
- **Why compose with `ext-auth` PR #43 instead of replacing it?** [`modelcontextprotocol/ext-auth#43`](https://github.com/modelcontextprotocol/ext-auth/pull/43) standardizes the *control plane* for actionable denials and deferred task approvals, while explicitly leaving the *approval backend* pluggable. This extension standardizes the *cryptographic proof artifact* carried across that boundary when on-chain verifiability is required.
- **Why separate quote and execution tools?** Separating `get_*_quote` from `request_*_conversion` works over every MCP transport (stdio, Streamable HTTP) without holding long-lived connections open while a human inspects a quote on a mobile device.

## Backward Compatibility

This proposal is **strictly additive** and introduces **no backward incompatibilities** with MCP core revisions (`2025-11-25` or `2026-07-28`):

- Clients unaware of `io.modelcontextprotocol/oob-signed-approval` still see standard JSON Schema input definitions on `tools/list` and receive structured `isError: true` responses (`REQUIRE_OWNER_APPROVAL`) if they call a value-moving tool without an `approval` object.
- Existing MCP servers that do not move value are unaffected.

## Security Implications

1. **Prompt Injection & Display Tampering:** Tool descriptions and quote responses are untrusted input to the LLM. Security MUST NOT rely on LLM compliance. The external Owner Signer MUST parse the canonical `quote` JSON, verify `quoteHash`, and render all economic terms directly from the signed data.
2. **OS-Level Key Isolation:** If an MCP host grants the agent shell or filesystem tools, storing the owner key file under the same OS user defeats the public-key-only invariant. Deployments MUST store owner keys on a separate device (hardware wallet / mobile Secure Enclave) or an isolated OS account inaccessible to the agent.
3. **Elicitation Spoofing:** Per `docs/spec/v1/SPEC.md` §10.2 and `ext-auth#43` review discussion, neither a host's tool-confirmation modal nor a form/URL elicitation `accept` response may substitute for cryptographic signature verification.
4. **ERC-1271 / ERC-6492 Smart Account Boundaries:** As of `mobile-web3` `main` @ `9111be8`, the reference MCP server (`packages/mcp-server/src/server.ts`, `runtime.ts`) accepts variable-length hex signatures (`maxLength: 4096`) and supports ERC-1271 / counterfactual ERC-6492 verification when configured with a `publicClient` (`TypedDataVerifier`), failing closed on RPC errors. On-chain settlement (`OkrwConversionPool.sol`) verifies deployed ERC-1271 wallets via `SignatureChecker` and requires on-chain partner owner registration (`OwnerNotRegistered`), but does not unwrap counterfactual ERC-6492 signatures on-chain; counterfactual wallets must be deployed before on-chain settlement.
5. **Approval Fatigue:** A malicious or looping agent could flood the owner with quote-signing prompts. Owner Signers and servers SHOULD apply rate limits and highlight first-time recipients.

## Reference Implementation

- **Repository:** [`https://github.com/Kairose-master/mobile-web3`](https://github.com/Kairose-master/mobile-web3) (Apache-2.0, commit `9111be8`)
- **MCP Server:** [`packages/mcp-server/src/server.ts`](https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/packages/mcp-server/src/server.ts) & [`runtime.ts`](https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/packages/mcp-server/src/runtime.ts) (7 tools; enforces `self-approval-forbidden`, `REQUIRE_OWNER_APPROVAL`, variable-length hex signature schema `maxLength: 4096`, and optional `publicClient` for ERC-1271 / ERC-6492 verification)
- **Out-of-Band Owner Signer CLI:** [`packages/mcp-server/src/owner-signer.ts`](https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/packages/mcp-server/src/owner-signer.ts) (`keygen` mode `0600`, `address`, `sign` with `hashQuote` check and human-readable consent summary)
- **Tests:** `packages/mcp-server/src/__tests__/mcp-server.test.ts`, `packages/mcp-server/src/__tests__/owner-approval.test.ts`
- **On-Chain Verifier:** [`contracts/src/OkrwConversionPool.sol`](https://github.com/Kairose-master/mobile-web3/blob/9111be8689030f410bc7722f20ff033068e6f508/contracts/src/OkrwConversionPool.sol) (EOA + ERC-1271 `SignatureChecker` + partner owner registry). The current Maroo testnet pool was built from `e7e1287` and is source-verified at [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF).

---

## Additional Optional Sections

### Testing Plan

Before reaching Final status, a conformance scenario (`sep-NNNN.yaml` per [SEP Guidelines](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/main/docs/community/sep-guidelines.mdx)) will verify:
1. Server startup refusal when misconfigured with an owner private key.
2. Rejection of `tools/call` with missing `approval` (`REQUIRE_OWNER_APPROVAL`) and with `selfApprove: true` (`self-approval-forbidden`).
3. Rejection of agent-forged signature, tampered `amountOut`, wrong `chainId`/`verifyingContract`/`partnerIdHash`, expired `deadline`, and replayed `(owner, nonce)`.
4. Successful execution with a valid out-of-band EIP-712 signature and idempotent replay on identical `idempotencyKey`.

### Alternatives Considered

- **Using SEP-1036 URL Mode Elicitation alone:** Rejected because URL elicitation returns an unauthenticated client `accept` signal and does not standardize an on-chain verifiable cryptographic envelope.
- **Using WebAuthn / Passkeys only (SEP-2672):** Complementary for Web2 servers, but not natively verifiable by standard EVM EIP-712 settlement contracts without additional P-256 precompile / Account Abstraction wrapping.
- **Delegated standing spending policies only (e.g., GIWA Yeonjang EIP-7702 policies):** Useful as an additional guardrail (`DelegationMandate`), but insufficient when a human must approve an exact two-sided FX conversion rate per transaction.

### Open Questions

1. Should this capability be proposed as a standalone extension in `modelcontextprotocol/ext-auth` or as a normative cryptographic approval profile inside `io.modelcontextprotocol/actionable-denials` ([`ext-auth#43`](https://github.com/modelcontextprotocol/ext-auth/pull/43))?
2. Should `_meta` tool annotations carry the pinned EIP-712 domain (`chainId`, `verifyingContract`, `salt`) directly, or reference an external Partner Manifest URI?

## Companion Documents

- [A2A extension: owner-approved value transfer](./a2a-owner-approved-value-transfer.md)
- [AP2 compatibility note: quote-bound owner approvals](./ap2-quote-bound-owner-approval.md)
- [Conformance test profile](./conformance-test-profile.md)
