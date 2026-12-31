# Mobile-Web3 App2App Protocol v1

| | |
| :--- | :--- |
| Protocol ID | `mobile-web3-app2app/v1` |
| `protocolVersion` | `1.0` |
| Document status | Normative specification for a prototype-stage protocol. Not production-audited |
| Machine-readable parts | [JSON Schemas](./schemas/), [OpenAPI 3.1.0](./openapi.yaml) |
| Companion documents | [Security](./SECURITY.md), [Compliance hooks](./COMPLIANCE.md), [Korean guide](./SPEC.ko.md) |

This protocol lets an AI agent request a conversion between a partner app's points and OKRW, a KRW-denominated coin, while only the owner of the value can approve it.

> **Maturity warning.** Settlement has been exercised only on local chains (Anvil), an in-memory Maroo simulator and [Maroo testnet](../../deployments/maroo-testnet.md). The x402 payment binding is a demo. Neither the protocol nor its contracts have had an external audit. Do not use them with real funds.

## Contents

1. [Scope and Non-Goals](#1-scope-and-non-goals)
2. [Roles and Trust Boundaries](#2-roles-and-trust-boundaries)
3. [Partner Registration, Manifest and Keys](#3-partner-registration-manifest-and-keys)
4. [Canonical Messages and Hashing](#4-canonical-messages-and-hashing)
5. [EIP-712 Typed Data and Domain Separation](#5-eip-712-typed-data-and-domain-separation)
6. [Replay Protection, Expiry and Idempotency](#6-replay-protection-expiry-and-idempotency)
7. [Spending Limits and Delegation Mandates](#7-spending-limits-and-delegation-mandates)
8. [Agent Identity](#8-agent-identity)
9. [Conversion Lifecycle](#9-conversion-lifecycle)
10. [Transport Bindings](#10-transport-bindings)
11. [Webhooks and Delivery Security](#11-webhooks-and-delivery-security)
12. [Errors](#12-errors)
13. [Audit Logs and Signed Receipts](#13-audit-logs-and-signed-receipts)
14. [Conformance](#14-conformance)
15. [References](#15-references)

## 1. Scope and Non-Goals

### 1.1 Requirements language

The key words "MUST", "MUST NOT", "REQUIRED", "SHALL", "SHALL NOT", "SHOULD", "SHOULD NOT", "RECOMMENDED", "NOT RECOMMENDED", "MAY", and "OPTIONAL" in this document are to be interpreted as described in BCP 14 [[RFC 2119](https://www.rfc-editor.org/info/rfc2119/)] [[RFC 8174](https://www.rfc-editor.org/info/rfc8174/)] when, and only when, they appear in all capitals, as shown here.

Text marked "informative", examples and notes are not normative. The JSON Schemas define message shape and this document defines meaning. A disagreement between them is a specification defect and SHOULD be reported; until it is fixed, a receiver MUST reject a message that fails either one.

### 1.2 In scope

- Quoting and converting app points to OKRW (`outbound`) and OKRW to app points (`inbound`).
- Owner approval of one exact conversion, and mandates that further limit an agent.
- Revocation, conversion states, signed receipts, webhooks and errors.
- Bindings to HTTP, MCP, A2A and, experimentally, x402 v2.

### 1.3 Non-goals

- Issuing, backing or redeeming OKRW, or guaranteeing its value.
- Identity verification, sanctions screening, tax or accounting.
- Authentication of HTTP callers. Section 10.1.2 requires deployments to provide it but v1 does not standardize a mechanism.
- Discovery of partners, or a global partner registry.
- Wallet key recovery and on-chain validation of counterfactual ERC-6492 signatures.
- Legal or regulatory compliance. See [COMPLIANCE.md](./COMPLIANCE.md).

### 1.4 Implementation status

This section is informative and describes this repository at the time of writing.

| Area | Status |
| :--- | :--- |
| Schemas, EIP-712 signing, mandates, webhook HMAC | Reference library in `packages/protocol`. State is in memory |
| Partner HTTP API | Reference server in `packages/conformance`. Not deployable as is |
| On-chain settlement | The `OkrwConversionPool` implementation verifies `OwnerApproval` for outbound conversions from registered EOAs and deployed ERC-1271 wallets. Mandates, `Revocation` messages and owner-signed inbound conversions are not verified on-chain |
| MCP and A2A packages | Use the v1 EIP-712 owner approval envelope; do not claim partner HTTP conformance |
| x402 v2 | Local native-coin demo, separate from owner approval |
| ERC-8004 | Optional metadata only. The standard is a draft |

## 2. Roles and Trust Boundaries

| Role | Responsibility | MUST NOT be trusted to |
| :--- | :--- | :--- |
| **Partner App / Issuer** | Holds point balances, quotes rates, enforces approvals and limits, signs receipts | Decide what the owner approved |
| **Owner** | The person whose value moves. The only party that can authorize it | Follow technical detail that the signer does not show |
| **AI Agent** | Requests quotes and submits conversions | Approve, sign for the owner, or raise its own limits |
| **Owner Signer** | Shows the exact terms and signs with the owner's key | Sign without the owner's confirmation |
| **Settlement / Chain** | Moves OKRW and records the result | Know off-chain balances |
| **Relayer / Coordinator** | Carries messages, sequences holds and settlement | Change amounts, recipients or deadlines |

```text
   untrusted                      |  owner-controlled
                                  |
  +----------+   quote, terms     |   +--------------+  reviews  +-------+
  | AI Agent |--------------------|-->| Owner Signer |<--------->| Owner |
  +----------+<-------------------|---+--------------+           +-------+
       |        signed approval   |     (owner key never leaves)
-------|--------------------------+-----------------------------------------
       v  request + approval
  +-------------------+   settle / escrow   +--------------------+
  | Partner / Issuer  |<------------------->| Settlement / Chain |
  | (via Coordinator) |                     | (re-verifies at L3)|
  +-------------------+                     +--------------------+
```

The following invariants apply to every binding:

1. **Request is not permission.** Possession of a quote, mandate, session, API credential or payment proof MUST NOT be treated as owner approval.
2. **Key separation.** The owner's private key MUST NOT be sent to, stored by, or readable by the agent, partner, coordinator or any transport server.
3. **Verification at the point of value.** The component that holds or moves value MUST verify the approval itself, or receive it from a component in the same trust domain that did.
4. **Fail closed.** If a verifier cannot establish that a check passed, it MUST reject the request.

One operator MAY fill several roles. It MUST NOT combine the AI Agent and Owner Signer roles.

## 3. Partner Registration, Manifest and Keys

### 3.1 Registration

Registration is an out-of-band agreement. Before exchanging value, both parties MUST establish the `partnerId`, HTTPS base URL, `chainId`, `verifyingContract`, caller authentication method and initial signing keys. If webhooks are used, they MUST also establish the receiver URL and shared secret.

- `partnerId` is opaque and case-sensitive, 1 to 256 characters. It SHOULD use only lowercase ASCII letters, digits and hyphens.
- A `partnerId` MUST NOT be reassigned to another entity, because it determines the signing domain.
- `partnerIdHash` is `keccak256(utf8(partnerId))`. No trimming, case folding or Unicode normalization is applied.
- The partner MUST establish which owner address belongs to each `userId` through an authenticated process. It MUST NOT learn this link from a conversion request.

For outbound settlement, `OkrwConversionPool` maintains a partner-scoped registry: `(partnerIdHash, owner) -> accountIdHash`. A nonzero `bytes32` `accountIdHash` marks a registered owner. The issuer alone can assign a partner registrar with `setPartnerRegistrar`. The issuer or that partner's registrar can call `registerOwner`, `registerOwners` or `revokeOwner`; `isRegisteredOwner` reports whether the binding exists. `settleOutboundWithOwnerApproval` always checks the binding for the partner and owner named in the approval and reverts with `OwnerNotRegistered` if it is absent or revoked.

The registry does not replace the partner's off-chain account and ledger checks. The pool does not check point balances or validate `quoteHash` against the partner's records. The issuer and registrar keys MUST be kept separate from the coordinator key.

### 3.2 Capability manifest

`GET /v1/manifest` returns a [PartnerManifest](./schemas/partner-manifest.schema.json).

- `partnerIdHash` MUST equal the hash defined above.
- `chainId` and `verifyingContract` MUST be the values used in the EIP-712 domain.
- `okrwDecimals` MUST be `18`.
- `conformanceLevel` MUST NOT exceed the level the deployment actually meets.
- Clients MUST ignore capability strings they do not recognize.
- A client MUST pin the `partnerId`, `chainId` and `verifyingContract` agreed at registration, and MUST stop if the manifest differs.

The following capability names are defined. Partners MAY add others and SHOULD prefix them with a domain they control.

| Capability | Meaning |
| :--- | :--- |
| `convert.outbound`, `convert.inbound` | Supported directions |
| `mandates`, `revocations`, `reversals` | Supported operations |

### 3.3 Signing keys

`keys` is a JWKS-like set. It is not a JWK Set as such. Each entry has a `kid` that is unique within the manifest.

| `algorithm` | `publicKey` encoding | Signature |
| :--- | :--- | :--- |
| `Ed25519` | Raw 32-byte key, `0x` hex (64 digits) | 64 bytes |
| `secp256k1` | SEC1 compressed 33-byte key, `0x` hex (66 digits) | 65 bytes, `r \|\| s \|\| v` |

| `status` | New signatures | Verification |
| :--- | :--- | :--- |
| `active` | Allowed | Accept within the validity period |
| `rotating` | Not used by default | Accept within the validity period. The key is either a pre-published successor or a predecessor in its grace period |
| `revoked` | Forbidden | Reject, subject to section 3.5 |

The validity period runs from `validFrom` to `validUntil`, inclusive. A missing `validUntil` means no planned end. A manifest MUST contain at least one `active` key. A `kid` MUST NOT be reused for different key material.

Receipt keys, on-chain coordinator keys, webhook secrets and API credentials MUST be separate.

### 3.4 Planned rotation

1. Publish the new key as `rotating` for at least the longest manifest cache lifetime.
2. Change the new key to `active` and the old key to `rotating`, and set `validUntil` on the old key.
3. Start signing with the new key. Keep the old key verifiable for a grace period, which SHOULD be at least 24 hours.
4. After the grace period, keep the old entry with its past `validUntil` for as long as receipts signed by it are retained. Verifiers accept it only for receipts whose `updatedAt` is within the validity period.

A Level 2 partner SHOULD send a `key.rotated` webhook at step 2. That event is a hint to refetch the manifest. A receiver MUST NOT accept key material from the event itself. Clients SHOULD cache the manifest for no more than 300 seconds and MUST refetch it once when they meet an unknown `kid`.

### 3.5 Compromise and revocation

On suspected compromise the partner MUST set the key to `revoked` immediately, without a grace period, and MUST activate a replacement before signing again. It MUST keep the revoked entry listed for the receipt retention period.

A verifier MUST reject any newly presented receipt signed by a revoked key. A receipt that was verified and recorded before revocation MAY be relied on only if independent evidence, such as an audit log checkpoint, shows it existed before the compromise. `updatedAt` alone is not such evidence, because the attacker can choose it.

The partner revokes its own keys by updating the manifest. A deployment MAY also accept a `Revocation` with `targetKind = 2`. In that case:

- `targetId` MUST be `keccak256(utf8(kid))`.
- `owner` MUST be the partner's administrative address agreed at registration. An ordinary owner has no authority over partner keys.
- A server that does not support this, or receives it from any other address, MUST return `MW3_UNAUTHORIZED_PARTNER`.

## 4. Canonical Messages and Hashing

### 4.1 Message formats

| Message | Schema |
| :--- | :--- |
| PartnerManifest | [`partner-manifest.schema.json`](./schemas/partner-manifest.schema.json) |
| Quote | [`quote.schema.json`](./schemas/quote.schema.json) |
| ConversionRequest | [`conversion-request.schema.json`](./schemas/conversion-request.schema.json) |
| OwnerApproval | [`owner-approval.schema.json`](./schemas/owner-approval.schema.json) |
| DelegationMandate | [`delegation-mandate.schema.json`](./schemas/delegation-mandate.schema.json) |
| Revocation | [`revocation.schema.json`](./schemas/revocation.schema.json) |
| Receipt | [`receipt.schema.json`](./schemas/receipt.schema.json) |
| WebhookEvent | [`webhook-event.schema.json`](./schemas/webhook-event.schema.json) |
| Error | [`error.schema.json`](./schemas/error.schema.json) |

Receivers MUST validate each message against its schema before acting on it. Objects are closed: except in the webhook `data` member, unknown members MUST be rejected with `MW3_INVALID_SCHEMA`.

### 4.2 Data types

- Amounts and nonces are unsigned base-10 integers in JSON strings, with a value below 2^256. Senders MUST NOT add leading zeros. Receivers MUST compare nonces by numeric value.
- Amounts are in minor units. OKRW has 18 decimals. Point decimals are given by `assetDecimals`.
- Timestamps are JSON integers in Unix seconds, not milliseconds. `windowSeconds` is also a JSON integer.
- `bytes32` values, addresses, public keys and signatures are `0x`-prefixed hex. Receivers MUST compare hex case-insensitively.
- `conversionId` and `mandateId` are chosen by the client and SHOULD be 32 random bytes.
- JSON MUST be UTF-8 without duplicate member names.

### 4.3 Canonical form

Hashes and signatures over JSON use the JSON Canonicalization Scheme (JCS), [RFC 8785](https://www.rfc-editor.org/info/rfc8785/). Implementations MUST canonicalize the received values without changing them, including the letter case of hex strings. Absent optional members are omitted. They MUST NOT be sent as `null`.

### 4.4 Quote hash

```text
quoteHash = keccak256(utf8(JCS(quote without the "quoteHash" member)))
```

The hash covers `userId`, the rate, `bonusAmountOut` and `expiresAt`. An approval therefore binds those values even though they are not separate fields of `OwnerApproval`.

The Owner Signer MUST recompute `quoteHash` from the full quote before signing. The partner MUST compare it with the quote it stored, not with a copy supplied by the client.

### 4.5 Quote rules

- `amountOut` MUST NOT exceed `floor(amountIn × rateNumerator / rateDenominator)`. Rounding MUST NOT create value.
- `bonusAmountOut`, if present, is additional to `amountOut`. A bonus MUST be shown separately and MUST NOT be convertible back to OKRW.
- A quote is single-use. Once a conversion has been created from it, another conversion using it MUST be rejected with `MW3_INVALID_STATE_TRANSITION`.

### 4.6 Hash example

This example is informative. The canonical quote is one line, without a trailing newline:

```json
{"amountIn":"1000","amountOut":"100000000000000000000","appPoolAddress":"0x5fbdb2315678afecb367f032d93f642f64180aa3","assetSymbol":"STAR","direction":"outbound","expiresAt":1800000300,"issuedAt":1800000000,"partnerId":"starlight-quest","protocolVersion":"1.0","quoteId":"quote_example_1","rateDenominator":"10","rateNumerator":"1000000000000000000","userId":"user-demo"}
```

```text
quoteHash = 0xaec91896d3ec5898a1967be58990ee7c4fa088733e4695598a4927ef87093477
```

## 5. EIP-712 Typed Data and Domain Separation

### 5.1 Domain

All three signed types use this [EIP-712](https://eips.ethereum.org/EIPS/eip-712) domain:

```text
{
  name: "MobileWeb3App2App",
  version: "1",
  chainId: <uint256>,
  verifyingContract: <address>,
  salt: keccak256(utf8(partnerId))   // bytes32
}
```

```text
EIP712Domain(string name,string version,uint256 chainId,address verifyingContract,bytes32 salt)
typehash 0xd87cd6ef79d4e2b95e15ce8abf732db51ec771f1ca2edccf22a46c729ac56472
```

All five fields are REQUIRED, in this order. A verifier MUST build the expected domain from its own configuration and compare every field. It MUST NOT verify against a domain only because the message contains it. Any difference is `MW3_DOMAIN_MISMATCH`.

Deployments that settle only off-chain still need a non-zero `verifyingContract`. They MUST use an address they control, and it MUST NOT be shared with an unrelated deployment.

### 5.2 OwnerApproval

```text
OwnerApproval(bytes32 conversionId,bytes32 quoteHash,bytes32 partnerIdHash,address owner,address agent,bytes32 agentIdHash,uint8 direction,uint256 amountIn,uint256 amountOut,address recipient,uint256 nonce,uint256 deadline)
typehash 0x57c0cb60cd92bcf029d57a06accca5ab3a9eccfe06eb0bbd61944c76bf13496b
```

| Field | Meaning |
| :--- | :--- |
| `conversionId` | Identifier of the one conversion being approved |
| `quoteHash` | Section 4.4 |
| `partnerIdHash` | MUST equal `domain.salt` |
| `owner` | Address that signs. MUST be the address linked to the quote's `userId` |
| `agent` | The agent's address, or the zero address if it has none. Informational unless the deployment authenticates it |
| `agentIdHash` | `keccak256(utf8(agentId))` |
| `direction` | `0` = outbound (app points to OKRW), `1` = inbound (OKRW to app points) |
| `amountIn`, `amountOut` | Exact amounts from the quote |
| `recipient` | Outbound: the address that receives OKRW. Inbound: the address that receives the owner's OKRW, which SHOULD be the quote's `appPoolAddress` |
| `nonce` | Section 6.1 |
| `deadline` | Last valid time in Unix seconds, inclusive |

For inbound conversions, points are credited to the quote's `userId`. `recipient` MUST NOT be used to choose who receives points or a refund.

### 5.3 DelegationMandate

```text
DelegationMandate(bytes32 mandateId,bytes32 partnerIdHash,address owner,bytes32 agentIdHash,uint256 maxPerTxOkrwMinor,uint256 maxWindowOkrwMinor,uint256 windowSeconds,uint8 allowedDirections,uint256 nonce,uint256 expiresAt)
typehash 0x931fd8972187e71cd6f76d750d0075e3a47869e50ed78141ddd57cb6f5ac58a9
```

`allowedDirections` is a bitmask: `1` = outbound, `2` = inbound, `3` = both. Other values MUST be rejected. Section 7 defines the remaining fields.

### 5.4 Revocation

```text
Revocation(bytes32 targetId,uint8 targetKind,address owner,uint256 nonce,uint256 revokedAt)
typehash 0xcadd422c2631b5c32e46af5eb346e88cd449cd3591e98f8b49109697fe476927
```

| `targetKind` | Target | `targetId` | Authorized signer |
| :--- | :--- | :--- | :--- |
| `0` | Mandate | `mandateId` | The mandate's `owner` |
| `1` | Approval | The approval's `conversionId` | The approval's `owner` |
| `2` | Partner key | `keccak256(utf8(kid))` | The partner's administrative address (section 3.5) |

A revocation does not expire. It takes effect when the server accepts it. `revokedAt` records the signer's stated time and MUST NOT be used to backdate or delay the effect. `reason` is not signed and MUST be treated as untrusted text.

### 5.5 Signature schemes

**`eip712`.** `OwnerApproval`, `DelegationMandate` and `Revocation` use the digest `keccak256(0x1901 || domainSeparator || hashStruct(message))`. In these JSON envelopes, `signature` MUST be a nonempty byte sequence encoded as `0x`-prefixed hex, with a maximum string length of 4096 characters including the prefix.

**Externally owned accounts (EOAs).** The signature MUST be exactly 65 bytes, `r || s || v`. Verifiers MUST:

- reject `s` greater than `0x7FFFFFFFFFFFFFFFFFFFFFFFFFFFFFFF5D576E7357A4501DDFE92F46681B20A0`;
- reject `v` other than `27` or `28`;
- reject a failed recovery or the zero address;
- require the recovered address to equal `message.owner`.

**Smart contract wallets.** For a deployed ERC-1271 wallet, the verifier calls `isValidSignature(bytes32,bytes)` on the owner contract with the same EIP-712 digest and the wallet's variable-length signature. The call MUST succeed and return the magic value `0x1626ba7e`. The EOA byte-length, low-`s` and `v` rules do not apply to the wallet's signature bytes. The same domain, nonce, replay and expiry rules apply regardless of wallet type, including the rule that a `Revocation` does not expire.

Off-chain, `@mobile-web3/protocol` supports ERC-1271 and counterfactual ERC-6492 verification through a `publicClient` supplied to `verifyOwnerApproval`, `verifyDelegationMandate` or `verifyRevocation`. `OkrwConversionPool` checks for deployed code at the owner address and supports ERC-1271, not ERC-6492 wrappers. To settle on-chain, first deploy the counterfactual wallet on the settlement chain, then submit a signature the deployed wallet accepts via ERC-1271.

Verifiers MUST reject Ed25519 owner approvals. Ed25519 can still authenticate partner receipts with manifest-listed keys or protect A2A/MeshKit transport; neither use authorizes a conversion. v1 webhooks use HMAC-SHA256.

### 5.6 What the Owner Signer shows

Before each signature, the Owner Signer MUST show the partner, direction, exact input and output amounts with asset symbols, recipient, agent and expiry. It MUST derive them from the data being signed, not from agent-written text, and MUST require a deliberate confirmation. It SHOULD warn when the recipient is new or is not an address of the owner.

### 5.7 Signature example

This example is informative. It uses the quote in section 4.6, chain ID `31337`, and the publicly known Anvil account #0. Never use that key for anything of value.

```text
domain.salt      0x00d8c3793a978389250b3c9314b550615fcbe4b57c43e5cae7e9ad2620abffd0
domainSeparator  0x9617e6405b609c93e6bd9aecdab835338943ee25ca98c5005183dafc38f4385f

conversionId     0x1111111111111111111111111111111111111111111111111111111111111111
quoteHash        0xaec91896d3ec5898a1967be58990ee7c4fa088733e4695598a4927ef87093477
partnerIdHash    (same as domain.salt)
owner            0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266
agent            0x70997970c51812dc3a010c7d01b50e0d17dc79c8
agentIdHash      0x2ae74e753a04270cf1464fa48426b2c3c29b2bdd1e506380587b8ac34f787e8a   ("agent.example")
direction        0
amountIn         1000
amountOut        100000000000000000000
recipient        0xf39fd6e51aad88f6f4ce6ab8827279cfffb92266
nonce            1
deadline         1800000300

digest           0x6757f160c7b5b4176c837de898c1506f2461cb9257ecf18602f6b16daa510d09
signature        0xe73826af4187ba369b0e9553e155126abcb1f96b4e72d2505bde6637a2f71d19569a98d4a8cdb22056ce0b68825aecf08437fc67618f5a939ec2af184fc7835b1b
```

## 6. Replay Protection, Expiry and Idempotency

### 6.1 Nonces

Nonces are unordered `uint256` values. A signer MAY use a counter or random values, and a verifier MUST NOT require them to increase or be contiguous.

- A verifier MUST track used nonces at least per domain, primary type and `owner`.
- A contract MAY use one nonce space per `owner` across all partners, as `OkrwConversionPool` does. Signers SHOULD therefore never reuse a nonce for the same `chainId` and `verifyingContract`. Random 256-bit nonces are RECOMMENDED.
- A request rejected before a conversion exists MUST NOT consume its nonce. Creating the conversion MUST consume it atomically, and it stays consumed whatever the outcome.
- Reuse MUST be rejected with `MW3_NONCE_REPLAY`.
- Registering an identical mandate or revocation again is not a replay. It MUST succeed without a second effect. Using the nonce for different content MUST be rejected.
- Used approval nonces MUST be kept at least until the approval's `deadline` has passed, plus the allowed clock skew. They SHOULD be kept permanently.

### 6.2 Expiry

- Quotes SHOULD be valid for 300 seconds and MUST NOT be valid for more than 3600 seconds.
- `deadline` SHOULD NOT be later than the quote's `expiresAt`.
- A value is valid when `now <= expiry`. An expired quote returns `MW3_QUOTE_EXPIRED`. An expired approval or mandate returns `MW3_APPROVAL_EXPIRED`.
- The partner MUST check quote and approval expiry when it creates the conversion. It MUST check the approval `deadline` again immediately before the hold or escrow.
- Verifiers MUST NOT extend expiry to allow for clock skew. They SHOULD synchronize clocks to within a few seconds.
- After a hold or escrow, expiry alone MUST NOT abort the conversion. It continues to a defined outcome in section 9.

### 6.3 Idempotency keys

`POST /v1/conversions` requires an `Idempotency-Key` header of 1 to 255 characters. Clients SHOULD use a random UUID and MUST NOT put personal data in it.

| Situation | Required behavior |
| :--- | :--- |
| New key | Process the request |
| Same key, same body | Return the original result with no second effect, even if the quote has since expired |
| Same key, different body | `MW3_IDEMPOTENCY_CONFLICT` |
| Same key, original still running | Wait for the original result. Never start a second execution |
| Request rejected before a conversion existed | The key MAY be reused, because nothing changed |
| Conversion created, then settlement failed | The failure is the final result for that key |

- Bodies are compared by their canonical form (section 4.3).
- Keys MUST be scoped to the authenticated caller.
- Results MUST be kept until both the quote and approval have expired, and SHOULD be kept for at least 24 hours.
- The key is not a substitute for the approval nonce. Both checks are REQUIRED.

### 6.4 Processing order

For `POST /v1/conversions`, a partner MUST complete all of these checks. It SHOULD run them in this order so that errors are predictable:

1. Caller authentication, header and schema validation.
2. Idempotency lookup.
3. `partnerId` is this partner.
4. The quote exists and has not expired.
5. The approval's domain, deadline and signature.
6. The approval matches the request, and the request matches the stored quote. A mismatch is `MW3_INVALID_SCHEMA`.
7. The approval's `owner` is linked to `userId`. Otherwise `MW3_OWNER_APPROVAL_REQUIRED`.
8. Sufficient available balance, for outbound conversions.
9. The nonce, quote and `conversionId` are unused, and the approval has not been revoked.
10. Mandate checks, if `mandateId` is present (section 7).
11. Create the conversion, consume the nonce and quote, and record the mandate spend.

Steps 9 to 11 MUST be one atomic operation. The comparison in step 6 MUST cover `conversionId`, `quoteHash`, `agentId` (by hash), `direction`, `userId`, `amountIn`, `amountOut` and `recipient`.

## 7. Spending Limits and Delegation Mandates

### 7.1 What a mandate does

A mandate is an owner-signed ceiling on what one agent can convert at one partner.

**In version 1.0 a mandate does not replace owner approval.** Every `ConversionRequest` MUST contain a valid `OwnerApproval`, with or without a `mandateId`. When `mandateId` is present, both MUST pass. Unattended conversion under a mandate alone is not part of v1.0.

### 7.2 Limits

| Field | Rule | Error |
| :--- | :--- | :--- |
| `partnerIdHash` | MUST match this partner | `MW3_DOMAIN_MISMATCH` |
| `owner` | MUST equal the approval's `owner` | `MW3_OWNER_APPROVAL_REQUIRED` |
| `agentIdHash` | MUST match the requesting agent | `MW3_OWNER_APPROVAL_REQUIRED` |
| `expiresAt` | Inclusive last valid time | `MW3_APPROVAL_EXPIRED` |
| `allowedDirections` | The bit for the direction MUST be set | `MW3_OWNER_APPROVAL_REQUIRED` |
| `maxPerTxOkrwMinor` | The OKRW amount MUST NOT exceed it | `MW3_LIMIT_EXCEEDED` |
| `maxWindowOkrwMinor` | The window total plus this amount MUST NOT exceed it | `MW3_LIMIT_EXCEEDED` |

The OKRW amount is `amountOut` for outbound conversions and `amountIn` for inbound conversions. Both directions count toward the same window total.

The window slides. At time `now` it contains every spend recorded at time `t` where `t > now - windowSeconds`. It MUST NOT be implemented as a fixed calendar period.

The check and the recording of the spend MUST be atomic across all processes. A spend whose conversion later fails MAY continue to count, which is the conservative choice. If a partner returns it to the window, it MUST do so only after the conversion reaches `CANCELED`, `EXPIRED`, `RELEASED` or `REFUNDED`. A reversal MUST NOT restore the window.

An unknown `mandateId` returns `MW3_NOT_FOUND`. A `mandateId` MUST NOT be registered again with different terms.

### 7.3 Revocation precedence

- Once a revocation is accepted, every later check against the target MUST fail. A revoked mandate returns `MW3_MANDATE_REVOKED`. A revoked approval returns `MW3_OWNER_APPROVAL_REQUIRED`.
- The partner MUST check revocation again immediately before the hold or escrow. If the approval or the cited mandate was revoked, it MUST move the conversion to `CANCELED`.
- A revoked `mandateId` MUST NOT be registered again.
- An owner MAY revoke an approval before it is submitted. The server MUST remember this.
- Revoking an approval after the hold or escrow MUST return `MW3_INVALID_STATE_TRANSITION`. The remedy at that point is a refund or reversal.
- Revocation at the partner does not stop a contract from accepting an approval that has already leaked. For Level 3, the owner SHOULD also invalidate the nonce on-chain, for example with `revokeNonce`.

### 7.4 Owner always wins

When instructions conflict, the most restrictive owner instruction applies:

1. An owner's revocation or cancellation overrides any mandate, approval, agent request or retry, until value is held or escrowed.
2. A partner or agent MAY impose stricter limits. It MUST NOT loosen a limit set by the owner.
3. Neither an agent nor a partner can create, renew or widen a mandate.
4. If several mandates could apply, only the one cited by `mandateId` is used. Limits MUST NOT be added together.

Partners SHOULD also give owners an authenticated way to stop all agent activity at once, and SHOULD apply their own per-user and global limits.

## 8. Agent Identity

`agentId` is an opaque identifier. By itself it proves nothing. A partner that relies on agent identity MUST authenticate the caller and check that it is entitled to use that `agentId`.

**ERC-8004 is optional.** This paragraph and the table are informative. [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) is an Ethereum **draft** standard and can change incompatibly. No conformance level requires it.

| Field | Location | Format |
| :--- | :--- | :--- |
| `erc8004AgentRegistry.agentRegistry` | PartnerManifest | `eip155:{chainId}:{identityRegistry}` |
| `erc8004AgentRegistry.agentId` | PartnerManifest | Token ID as a base-10 string |
| `erc8004AgentId` | ConversionRequest | String |

Implementations that use this metadata MUST NOT let registration, reputation or validation data replace owner approval or widen a limit. The `erc8004AgentId` member is not covered by `OwnerApproval`, so it MUST NOT be presented as owner-approved.

## 9. Conversion Lifecycle

### 9.1 States

- **Non-terminal:** `QUOTED`, `REQUESTED`, `AWAITING_OWNER_APPROVAL`, `APPROVED`, `HELD`, `ESCROWED`, `SETTLING`, `REVERSAL_PENDING`
- **Terminal:** `SETTLED`, `EXPIRED`, `REJECTED`, `CANCELED`, `RELEASED`, `REFUNDED`, `REVERSED`

`SETTLED` is terminal for settlement. The only transition out of it is an explicit reversal.

```text
QUOTED ------------------------------------------------> EXPIRED
  |
  v
REQUESTED ---------------------> REJECTED | EXPIRED | CANCELED
  |      \
  |       v
  |   AWAITING_OWNER_APPROVAL -> REJECTED | EXPIRED | CANCELED
  |       |
  v       v
  APPROVED ----------------------------------> CANCELED | EXPIRED
  |                       |
  | outbound              | inbound
  v                       v
 HELD ----> RELEASED    ESCROWED ----> REFUNDED
  |                       |
  +-------> SETTLING <----+
              |
              +--> RELEASED   (outbound settlement failed)
              +--> REFUNDED   (inbound settlement failed)
              v
           SETTLED --> REVERSAL_PENDING --> REVERSED
```

### 9.2 Transitions

Only these transitions are allowed. Any other attempt MUST return `MW3_INVALID_STATE_TRANSITION` and change nothing.

| From | To | Trigger |
| :--- | :--- | :--- |
| `QUOTED` | `REQUESTED` | A valid conversion request is accepted |
| `QUOTED` | `EXPIRED` | The quote expires |
| `REQUESTED` | `AWAITING_OWNER_APPROVAL` | The binding or partner policy needs an owner step that is still outstanding |
| `REQUESTED` | `APPROVED` | The approval in the request is verified |
| `REQUESTED` | `REJECTED`, `EXPIRED`, `CANCELED` | Partner policy refuses, time runs out, or a cancellation |
| `AWAITING_OWNER_APPROVAL` | `APPROVED` | The owner completes the approval |
| `AWAITING_OWNER_APPROVAL` | `REJECTED`, `EXPIRED`, `CANCELED` | The owner declines, time runs out, or a cancellation |
| `APPROVED` | `HELD` | Outbound: points are reserved |
| `APPROVED` | `ESCROWED` | Inbound: OKRW is received into escrow |
| `APPROVED` | `CANCELED` | Cancellation, revocation, or the hold or deposit definitively failed |
| `APPROVED` | `EXPIRED` | The approval deadline passed before the hold or escrow |
| `HELD` | `SETTLING` | OKRW payout begins |
| `HELD` | `RELEASED` | Abandoned before payout, points returned |
| `ESCROWED` | `SETTLING` | Point credit begins |
| `ESCROWED` | `REFUNDED` | Abandoned before credit, OKRW returned |
| `SETTLING` | `SETTLED` | Both sides are confirmed |
| `SETTLING` | `RELEASED` | Outbound: the payout definitively failed, points returned |
| `SETTLING` | `REFUNDED` | Inbound: the credit definitively failed, OKRW returned |
| `SETTLED` | `REVERSAL_PENDING` | A reversal is accepted |
| `REVERSAL_PENDING` | `REVERSED` | The compensating movement is confirmed |

An HTTP quote is in `QUOTED` but is not yet a conversion resource. Because the HTTP request always contains an approval, most HTTP conversions go straight from `REQUESTED` to `APPROVED`. A partner that needs another owner confirmation MAY use `AWAITING_OWNER_APPROVAL`.

### 9.3 Holds and escrow

- **Outbound:** the partner MUST reserve `amountIn` atomically before any OKRW moves. Held points MUST NOT be spent, quoted or held again.
- **Inbound:** the owner's OKRW MUST be confirmed in escrow before points are credited. Escrowed OKRW MUST NOT be counted as pool liquidity.
- A release or refund MUST return the full `amountIn` to its origin: points to `userId`, or OKRW to the owner or original payer. It MUST happen at most once.
- Every hold, release, credit, payout and refund MUST be idempotent per `conversionId`.
- `RELEASED` and `REFUNDED` MUST NOT be reported until the return is complete.

### 9.4 Unknown outcomes

A timeout does not prove that settlement failed. If the outcome is unknown:

- The conversion MUST remain in `SETTLING`.
- The partner MUST NOT release, refund or send a second payout.
- The partner MUST reconcile against the chain or ledger and then move to `SETTLED`, `RELEASED` or `REFUNDED`.
- The partner SHOULD alert an operator if this takes longer than its published limit.

For on-chain settlement, `SETTLED` requires a successful transaction with the number of confirmations that the partner has chosen and documented for that chain.

### 9.5 Compensating reversal

A reversal is a new, opposite movement. It does not erase the original settlement or its evidence.

- Only `SETTLED` conversions can be reversed, and only once, for the full amount. Version 1.0 has no partial reversal.
- The partner MUST authenticate and authorize the caller. An agent MUST NOT be able to start a reversal by itself.
- A reversal needs the value to be available again. OKRW already paid to an owner can be collected only with the owner's cooperation. The partner MUST confirm availability before entering `REVERSAL_PENDING`, because the only way out of that state is `REVERSED`.
- If the reversal stalls, the conversion MUST stay in `REVERSAL_PENDING` until it is reconciled.
- `settlementTxHash` continues to identify the original settlement. The audit log records the compensating transaction.

## 10. Transport Bindings

Every binding MUST preserve the approval, replay, limit and lifecycle rules above. A transport's own success status never changes the state of a conversion.

### 10.1 HTTP API

#### 10.1.1 Endpoints

[`openapi.yaml`](./openapi.yaml) is the normative [OpenAPI 3.1.0](https://spec.openapis.org/oas/v3.1.0.html) description.

| Method and path | Success | Level | Purpose |
| :--- | :--- | :--- | :--- |
| `GET /v1/manifest` | 200 PartnerManifest | 1 | Capabilities and keys |
| `GET /v1/balances/{userId}` | 200 Balance | 1 | Available points |
| `POST /v1/quotes` | 201 Quote | 1 | Create a quote |
| `POST /v1/conversions` | 201 Receipt | 1 | Request a conversion. Requires `Idempotency-Key` |
| `GET /v1/conversions/{conversionId}` | 200 Receipt | 1 | Current state |
| `GET /v1/receipts/{receiptId}` | 200 Receipt | 1 | Signed receipt |
| `POST /v1/conversions/{conversionId}/cancel` | 200 Receipt | 2 | Cancel before hold or escrow |
| `POST /v1/conversions/{conversionId}/reverse` | 202 Receipt | 2 | Start a reversal |
| `POST /v1/mandates` | 201 DelegationMandate | 2 | Register a mandate |
| `POST /v1/revocations` | 201 Revocation | 2 | Revoke a target |

A server that does not implement a Level 2 endpoint MUST return `MW3_NOT_FOUND` for it.

`cancel` is allowed from `REQUESTED`, `AWAITING_OWNER_APPROVAL` and `APPROVED`. Repeating a completed `cancel` or `reverse` returns `MW3_INVALID_STATE_TRANSITION`, so a client that lost the first response SHOULD read the conversion.

#### 10.1.2 Transport and authentication

- Deployments beyond loopback MUST use HTTPS.
- Every endpoint except `GET /v1/manifest` MUST authenticate its caller, and MUST check that the caller may act for the `userId`, conversion or receipt. Version 1.0 does not define the mechanism. The partner MUST document it.
- Refusal returns `MW3_UNAUTHORIZED_PARTNER`. A server SHOULD return `MW3_NOT_FOUND` instead when revealing that a resource exists would leak information.
- Caller authentication does not replace the owner's signature.

#### 10.1.3 Headers and content types

| Header | Use |
| :--- | :--- |
| `Idempotency-Key` | REQUIRED on `POST /v1/conversions` |
| `Content-Type` | `application/json`, or `application/problem+json` for errors |
| `Retry-After` | SHOULD accompany `MW3_RATE_LIMITED` and `MW3_INSUFFICIENT_LIQUIDITY` |
| `PAYMENT-REQUIRED`, `PAYMENT-SIGNATURE`, `PAYMENT-RESPONSE` | Section 10.4 |

Responses with balances, quotes, conversions or receipts SHOULD use `Cache-Control: no-store`. Servers SHOULD limit body size; the reference server uses 64 KiB.

After a timeout, a client MUST retry with the same `Idempotency-Key` and body, or read the conversion by its `conversionId`. It MUST NOT request a new approval until it knows that the first conversion did not settle.

### 10.2 MCP tools

This binding applies to [MCP](https://modelcontextprotocol.io/specification/latest) servers that expose this protocol to a model.

**Public-key-only invariant.** The MCP server MUST hold no owner signing key. It MUST NOT generate, receive, store or request one, and MUST refuse to start if configured with one. It MAY hold the owner's public key or address.

**Quoting and approval are separate steps:**

1. A quote tool returns the full quote and the unsigned approval message or the information the Owner Signer needs to construct it. It MUST NOT return a usable approval.
2. The owner reviews and signs with an Owner Signer outside the MCP server and outside the agent's control.
3. A separate request tool accepts the signed approval as input, and the server or partner verifies it.

Additional requirements:

- No tool may sign, approve, or read an owner key. If no owner key or address is configured, conversion tools MUST stay disabled.
- A host's tool-use confirmation, a chat message such as "yes", or an MCP elicitation response MUST NOT be treated as owner approval. The server MUST NOT ask for a private key or seed phrase through any of them.
- Tool descriptions and results are untrusted input to the model. Security MUST NOT depend on their wording.
- Errors SHOULD be returned as tool errors whose structured content is the Error object in section 12.
- If the agent has shell or file access, the owner key MUST be kept where the agent's OS account cannot read it.

The tool names are not normative. The repository's quote tools (`get_outbound_quote`, `get_inbound_quote`) return the v1 quote and unsigned `approvalRequest` context. Its conversion tools (`request_outbound_conversion`, `request_inbound_conversion`) take the signed v1 `OwnerApproval` envelope as `approval`.

### 10.3 A2A

An agent that offers this protocol over [A2A](https://a2a-protocol.org/latest/specification/) declares it as an extension in `AgentCard.capabilities.extensions`:

```json
{
  "uri": "https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SPEC.md",
  "required": false,
  "params": {
    "protocolId": "mobile-web3-app2app/v1",
    "protocolVersion": "1.0"
  }
}
```

There are two different versions. `supportedInterfaces[].protocolVersion` is the A2A version, and `params.protocolVersion` is the version of this protocol. An implementation MUST NOT use one for the other.

The full `ConversionRequest` MUST be sent as structured data. The agent MUST NOT rebuild an approval from natural language. A2A authentication and Agent Card signatures do not replace owner approval.

| Conversion state | A2A task state |
| :--- | :--- |
| `QUOTED` | `TASK_STATE_COMPLETED` for a quote-only task, with the quote as an artifact |
| `REQUESTED` | `TASK_STATE_SUBMITTED` |
| `AWAITING_OWNER_APPROVAL` | `TASK_STATE_INPUT_REQUIRED` |
| `APPROVED`, `HELD`, `ESCROWED`, `SETTLING` | `TASK_STATE_WORKING` |
| `SETTLED` | `TASK_STATE_COMPLETED` |
| `REJECTED` | `TASK_STATE_REJECTED` |
| `CANCELED` | `TASK_STATE_CANCELED` |
| `EXPIRED`, `RELEASED`, `REFUNDED` | `TASK_STATE_FAILED`, with the receipt attached |
| `REVERSAL_PENDING` | A new task in `TASK_STATE_WORKING` |
| `REVERSED` | That new task in `TASK_STATE_COMPLETED` |

A reversal uses a new task because a terminal A2A task cannot be restarted. The receipt, not the task state, is the authoritative record.

### 10.4 x402 v2 payments (experimental)

> **Demo only.** This binding is experimental and OPTIONAL. The repository's implementation is a local native-coin demo. It does not implement the full x402 specification.

A partner MAY charge a service fee for `POST /v1/quotes` or `POST /v1/conversions` using [x402 v2](https://github.com/coinbase/x402):

1. The server answers `402` with `MW3_PAYMENT_REQUIRED` and a base64-encoded `PaymentRequired` object in the `PAYMENT-REQUIRED` header.
2. The client checks the price, asset, network and payee against its own policy.
3. The client repeats the same request with a base64-encoded `PaymentPayload` in the `PAYMENT-SIGNATURE` header.
4. The server verifies and settles the payment, and returns the result with a `PAYMENT-RESPONSE` header.

Requirements:

- A payment is a fee. It MUST NOT count as owner approval, and MUST NOT be used as the conversion's value transfer.
- An agent's payment wallet MUST be separate from the owner's approval key and SHOULD have a maximum amount and a list of allowed payees.
- A payment proof MUST be usable only once and MUST be bound to the resource.
- The retry MUST use the same `Idempotency-Key`. Payment headers are not part of the idempotency comparison.
- A server SHOULD run the checks in section 6.4 that need no payment before it charges.

## 11. Webhooks and Delivery Security

### 11.1 Events

| `eventType` | REQUIRED members of `data` |
| :--- | :--- |
| `conversion.state_changed` | `conversionId`, `receiptId`, `previousState`, `state` |
| `mandate.registered` | `mandateId` |
| `mandate.revoked` | `mandateId` |
| `key.rotated` | `kid` of the newly active key |

Consumers MUST ignore unknown members of `data`. Producers MUST NOT put secrets, signatures or directly identifying personal data in it.

### 11.2 Signature

```text
X-MW3-Signature: t=<unix-seconds>,v1=<hex-hmac-sha256(secret, "<t>.<rawBody>")>
X-MW3-Event-Id: <uuid-or-opaque-id>
X-MW3-Partner-Id: <partnerId>
```

The HMAC input is the ASCII timestamp, a full stop, and the exact body bytes. The secret MUST have at least 256 bits of entropy and MUST be unique to each producer and receiver pair.

The receiver MUST:

1. Select the secret from its own configuration. It MUST reject an unknown `X-MW3-Partner-Id`.
2. Parse the header strictly. It MUST reject a missing, repeated or unknown element.
3. Compute the HMAC over the raw bytes, before parsing JSON, and compare it in constant time.
4. Reject the request if `|now - t|` exceeds the tolerance. The default is 300 seconds. It MAY be lower and MUST NOT be higher.
5. Validate the body, and check that `eventId` and `partnerId` equal the headers. The HMAC does not cover the headers.
6. Deduplicate by `X-MW3-Event-Id` within the partner, atomically with its own side effects.

A failed signature or timestamp returns `MW3_INVALID_SIGNATURE`.

### 11.3 Delivery

- Delivery is at least once and unordered. Consumers MUST tolerate duplicates and late events.
- A `2xx` response confirms delivery. Consumers SHOULD answer within 10 seconds and process the event afterwards.
- The producer MUST retry network errors, `408`, `429` and `5xx` with exponential backoff and jitter. A RECOMMENDED schedule starts at 5 seconds, doubles up to 1 hour, and stops after 24 hours. It SHOULD honor `Retry-After`.
- Other `4xx` responses SHOULD NOT be retried automatically. They SHOULD alert an operator.
- Each attempt keeps the same event ID and body, but MUST use a new timestamp and signature.
- Consumers MUST keep event IDs for longer than the producer's retry period.
- An event is a notification, not proof of settlement. Before releasing value, a consumer MUST read the conversion or verify its receipt.

To rotate a secret, the receiver accepts both the old and new secret, the producer switches, and the receiver then removes the old one. The header carries exactly one `v1` value.

Producers MUST send only to URLs agreed at registration. They MUST NOT follow redirects, and SHOULD block private and link-local addresses.

## 12. Errors

HTTP errors use [RFC 9457](https://www.rfc-editor.org/info/rfc9457/) Problem Details with the media type `application/problem+json`:

```json
{
  "type": "https://mobile-web3.dev/spec/v1/errors/MW3_QUOTE_EXPIRED",
  "title": "Quote expired",
  "status": 410,
  "detail": "Quote has expired",
  "code": "MW3_QUOTE_EXPIRED",
  "retryable": false,
  "requestId": "0b9f6c1e-6a55-4a0e-9b0c-1b8f0a4a6a11"
}
```

`type` is an identifier and might not resolve to a page. Clients MUST act on `code`, not on `title` or `detail`. The status and `retryable` value are fixed for each code.

| Code | HTTP | Retryable | Meaning | What to do |
| :--- | :--- | :--- | :--- | :--- |
| `MW3_INVALID_SCHEMA` | 400 | No | Malformed message or header, or an approval that does not match the request or quote | Correct the request |
| `MW3_INVALID_SIGNATURE` | 401 | No | Signature is invalid, from another signer, or in an unsupported scheme | Check the signer, digest and scheme, then sign again |
| `MW3_DOMAIN_MISMATCH` | 401 | No | Wrong chain, contract, partner, name or version | Rebuild the domain from the pinned manifest values |
| `MW3_UNAUTHORIZED_PARTNER` | 403 | No | Caller or partner is not authorized | Check credentials and `partnerId` |
| `MW3_OWNER_APPROVAL_REQUIRED` | 403 | No | No applicable owner authority: wrong owner, revoked approval, or agent or direction outside the mandate | Ask the owner for a new approval or mandate |
| `MW3_MANDATE_REVOKED` | 403 | No | The mandate was revoked | Stop. Only the owner can issue a new one |
| `MW3_LIMIT_EXCEEDED` | 422 | No | Over a mandate or partner limit, or below the minimum amount | Change the amount, or wait for the window |
| `MW3_INSUFFICIENT_BALANCE` | 422 | No | Not enough available points or OKRW | Lower the amount or add balance |
| `MW3_INSUFFICIENT_LIQUIDITY` | 503 | Yes | The pool cannot cover the payout | Back off and retry |
| `MW3_QUOTE_EXPIRED` | 410 | No | The quote is no longer valid | Get a new quote and approval |
| `MW3_APPROVAL_EXPIRED` | 410 | No | The approval or mandate has expired | Ask the owner to sign again |
| `MW3_NONCE_REPLAY` | 409 | No | The nonce was already used | Read the earlier conversion. Sign with a new nonce if needed |
| `MW3_IDEMPOTENCY_CONFLICT` | 409 | No | The key was used with another body | Send the original body, or use a new key for a new request |
| `MW3_INVALID_STATE_TRANSITION` | 409 | No | Not allowed in the current state, or the quote or `conversionId` was already used | Read the current state |
| `MW3_NOT_FOUND` | 404 | No | Resource or endpoint does not exist, or is hidden from the caller | Check the identifier |
| `MW3_RATE_LIMITED` | 429 | Yes | Too many requests | Wait for `Retry-After`, then retry |
| `MW3_SETTLEMENT_FAILED` | 502 | Yes | Settlement failed, or an unexpected server error occurred | Read the conversion before retrying |
| `MW3_PAYMENT_REQUIRED` | 402 | Yes | An x402 service fee is due | Pay within policy and repeat the request |

`retryable: true` means that the same request can be repeated safely with the same `Idempotency-Key`. It does not promise a different result. In particular:

- After `MW3_SETTLEMENT_FAILED`, the client MUST treat the outcome as unknown until it reads the conversion. If the conversion is `RELEASED`, `REFUNDED` or `CANCELED`, a new attempt needs a new quote, approval and key.
- If the conversion does not exist, nothing happened and the same request can be repeated.

Version 1.0 has no separate internal-error code, so servers MUST use `MW3_SETTLEMENT_FAILED` for unexpected failures. `detail` MUST NOT contain secrets, stack traces or another user's data.

## 13. Audit Logs and Signed Receipts

### 13.1 Receipts

A receipt is the partner's signed statement about a conversion at one moment. `receiptId` stays the same for the life of a conversion, while `state`, `updatedAt` and `signature` change. The partner MUST sign each new version with an `active` key and MUST name that key in `signerKid`.

The signed bytes are:

```text
message = utf8(JCS(receipt without the "signature" member))

Ed25519:    signature = Ed25519(message)
secp256k1:  signature = ECDSA(keccak256(message)) as r || s || v
```

The signature rules for `s` and `v` in section 5.5 also apply to secp256k1 receipts.

A verifier MUST check the schema, the `partnerId`, the key status and validity period, and the signature. If versions conflict, it MUST NOT assume that the highest `updatedAt` is correct when their states are not connected by allowed transitions.

A receipt proves what the partner stated. It does not prove that OKRW moved. When `settlementTxHash` is present, a party relying on it SHOULD check the transaction on the chain.

### 13.2 Tamper-evident audit log

A Level 2 partner MUST keep an append-only log with one record for each state transition, mandate registration, revocation, key change and manual intervention. Rejected approvals SHOULD also be recorded.

The records are internal and do not have a wire schema in v1.0. Each one MUST contain at least a sequence number, time, event type, actor, target identifier, `previousHash` and `recordHash`. Records of a state change MUST also contain the hash of the new receipt.

```text
receiptHash  = keccak256(utf8(JCS(receipt including "signature")))
recordHash   = keccak256(utf8(JCS(record without "recordHash")))
previousHash = recordHash of the preceding record, or 32 zero bytes for the first
```

A hash chain shows that a record was changed only if its latest hash is also kept somewhere the writer cannot alter. The partner SHOULD therefore export signed checkpoints regularly to separate storage. It MAY publish a checkpoint hash on-chain, but MUST NOT publish personal data.

### 13.3 Evidence and retention

- For each conversion, the partner MUST keep the quote, approval, any mandate or revocation, and all receipt versions, so that an auditor can verify them again.
- The retention period depends on law and contract, and is not set here. Implementations MUST make it configurable per record type and MUST support a legal hold.
- Personal data SHOULD be stored apart from the log and referenced by a random identifier. It can then be erased without breaking the hash chain.
- Logs MUST NOT contain private keys, webhook secrets or API credentials.

## 14. Conformance

### 14.1 Levels

Each level includes the ones below it.

| Requirement | Level 1<br>Core Partner API | Level 2<br>Mandates, Webhooks, Audit | Level 3<br>On-chain and Agent Transports |
| :--- | :---: | :---: | :---: |
| Schemas, JCS and quote hash (4) | Yes | Yes | Yes |
| Manifest and signing keys (3) | Yes | Yes | Yes |
| Off-chain verification of EIP-712 `OwnerApproval` (5) | Yes | Yes | Yes |
| Nonces, expiry and idempotency (6) | Yes | Yes | Yes |
| Lifecycle, holds, release and refund (9.1 to 9.4) | Yes | Yes | Yes |
| Level 1 HTTP endpoints and errors (10.1, 12) | Yes | Yes | Yes |
| Signed receipts (13.1) | Yes | Yes | Yes |
| Mandates and revocations (7) | | Yes | Yes |
| Cancel and reverse (9.5, 10.1) | | Yes | Yes |
| Webhooks (11) | | Yes | Yes |
| Audit log (13.2, 13.3) | | Yes | Yes |
| The contract verifies `OwnerApproval`, deadline, nonce and amount before moving OKRW (5, 6) | | | Yes |
| At least one agent transport, MCP or A2A (10.2, 10.3) | | | Yes |

ERC-8004 metadata and x402 are optional at every level. A Level 3 deployment MUST state which directions its contract verifies.

A partner MAY support only one direction and still conform. It MUST list the supported direction in `capabilities` and MUST return `MW3_INVALID_SCHEMA` for the other.

### 14.2 Test suite

From `packages/conformance`, after building the workspace:

```bash
pnpm conformance <url>
pnpm conformance <url> --level 2
pnpm conformance --self-test
```

From the repository root, use `pnpm --filter @mobile-web3/conformance conformance <url>`. The test user and all options are described in the [package README](../../../packages/conformance/README.md).

> Run the suite only against a test environment. It performs real conversions for a test user and signs with publicly known keys.

The suite checks Levels 1 and 2. **There is no automated Level 3 suite.** A remote run also does not cover:

- webhooks, unless a receiver is supplied through the library API;
- inbound conversions, approval revocation, successful cancellation and quote expiry;
- the bytes covered by a receipt signature;
- the audit log, concurrency across processes, and key rotation.

A passing run is evidence, not certification, and it is not a security audit. A conformance claim MUST state the protocol version, level, suite version, date, and any skipped or untested requirement.

## 15. References

### 15.1 Normative

- RFC 2119, Key words for use in RFCs: <https://www.rfc-editor.org/info/rfc2119/>
- RFC 8174, Ambiguity of uppercase and lowercase in RFC 2119 key words: <https://www.rfc-editor.org/info/rfc8174/>
- RFC 8785, JSON Canonicalization Scheme (JCS): <https://www.rfc-editor.org/info/rfc8785/>
- RFC 9457, Problem Details for HTTP APIs: <https://www.rfc-editor.org/info/rfc9457/>
- EIP-712, Typed structured data hashing and signing: <https://eips.ethereum.org/EIPS/eip-712>
- OpenAPI Specification 3.1.0: <https://spec.openapis.org/oas/v3.1.0.html>

The following are normative only for implementations of the matching binding:

- Model Context Protocol: <https://modelcontextprotocol.io/specification/latest>
- Agent2Agent (A2A) Protocol: <https://a2a-protocol.org/latest/specification/>

The MCP and A2A links point to the latest version. Implementations MUST document the version they support.

### 15.2 Informative

- ERC-8004, Trustless Agents (**draft**, optional): <https://eips.ethereum.org/EIPS/eip-8004>
- x402 Protocol v2 (experimental binding): <https://github.com/coinbase/x402>
