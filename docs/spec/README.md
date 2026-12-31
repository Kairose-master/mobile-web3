# App2App Protocol Specifications

Specifications for the Mobile-Web3 App2App Protocol, which lets AI agents request conversions between app points and OKRW while only the owner can approve them.

**Current version:** `mobile-web3-app2app/v1`, `protocolVersion` `1.0`

> **Prototype, not production-ready.** Settlement has run only on local Anvil, an in-memory Maroo simulator and [Maroo testnet](../deployments/maroo-testnet.md). Nothing here has been externally audited. Do not use it with real funds.

## Documents

| Document | Contents | Status |
| :--- | :--- | :--- |
| [SPEC.md](./v1/SPEC.md) | Full protocol specification | Normative |
| [openapi.yaml](./v1/openapi.yaml) | Partner HTTP API, OpenAPI 3.1.0 | Normative |
| [schemas/](./v1/schemas/) | JSON Schemas, listed below | Normative |
| [SPEC.ko.md](./v1/SPEC.ko.md) | Korean summary and integrator guide | Informative |
| [SECURITY.md](./v1/SECURITY.md) | Threat model and privacy considerations | Informative |
| [COMPLIANCE.md](./v1/COMPLIANCE.md) | Technical hooks to review with legal counsel. Not legal advice | Informative |
| [extensions/](./extensions/README.md) | Proposed A2A, AP2 and MCP extensions and the conformance test profile | Discussion drafts |

If a translation or summary differs from SPEC.md, SPEC.md applies.

### Schemas

| Schema | Used for |
| :--- | :--- |
| [`partner-manifest.schema.json`](./v1/schemas/partner-manifest.schema.json) | Partner identity, keys and capabilities |
| [`quote.schema.json`](./v1/schemas/quote.schema.json) | Time-limited quote |
| [`conversion-request.schema.json`](./v1/schemas/conversion-request.schema.json) | Request with an embedded approval |
| [`owner-approval.schema.json`](./v1/schemas/owner-approval.schema.json) | Owner's signature for one conversion |
| [`delegation-mandate.schema.json`](./v1/schemas/delegation-mandate.schema.json) | Owner-signed limits on an agent |
| [`revocation.schema.json`](./v1/schemas/revocation.schema.json) | Revocation of a mandate, approval or partner key |
| [`receipt.schema.json`](./v1/schemas/receipt.schema.json) | Partner-signed conversion record |
| [`webhook-event.schema.json`](./v1/schemas/webhook-event.schema.json) | Webhook body |
| [`error.schema.json`](./v1/schemas/error.schema.json) | RFC 9457 error |

## Where to start

- **Partner developers:** read [sections 3 to 6](./v1/SPEC.md#3-partner-registration-manifest-and-keys), then run the [example partner server](../../examples/partner-server/README.md).
- **Agent developers:** read the [transport bindings](./v1/SPEC.md#10-transport-bindings) and [errors](./v1/SPEC.md#12-errors).
- **Security reviewers:** read the [threat model](./v1/SECURITY.md) and its list of known gaps.

## Conformance levels

| Level | Name | Adds | Automated checks |
| :--- | :--- | :--- | :--- |
| 1 | Core Partner API | Manifest, balances, quotes, owner-approved conversions, receipts, errors | Yes |
| 2 | Mandates, Webhooks and Audit | Mandates, revocation, cancel and reverse, webhooks, audit log | Partial |
| 3 | On-chain and Agent Transports | Contract verification of EIP-712 approvals, plus MCP or A2A | No |

From `packages/conformance`, after building the workspace:

```bash
pnpm conformance <url>
```

See [section 14](./v1/SPEC.md#14-conformance) for the full matrix and what the suite does not test. Passing is not a security audit or certification.

## Implementation maturity

| Component | What works today | What is missing |
| :--- | :--- | :--- |
| Protocol library | Schemas, EIP-712 signing and verification, mandate limits, webhook HMAC | Persistent storage, smart contract wallets |
| Reference partner server | All v1 endpoints, in memory | Caller authentication by default, webhook retries, audit log, durable state |
| `OkrwConversionPool` contract | Verifies outbound owner approvals on local Anvil and [Maroo testnet](../deployments/maroo-testnet.md) | External audit, mainnet deployment, on-chain mandates, owner-signed inbound |
| MCP server and A2A agent | v1 EIP-712 owner approvals; A2A uses Ed25519 for transport only | Full `MW3_*` error mapping and partner HTTP conformance |
| x402 v2 payments | Local native-coin demo | Full x402 coverage, multi-host operation |
| ERC-8004 metadata | Optional fields | Nothing planned as a requirement. The standard is a [draft](https://eips.ethereum.org/EIPS/eip-8004) |

## Versioning

The specification uses semantic versioning. `protocolVersion` carries `MAJOR.MINOR`. Patch releases are editorial and do not change it.

| Change | Release | Examples |
| :--- | :--- | :--- |
| Editorial | Patch | Clarifications, corrected examples |
| Additive, non-breaking | 1.x | New optional field, endpoint, capability or webhook event |
| Breaking | v2 | Changed signed types, new required field, removed state, changed error status, weaker security rule |

### Compatibility rules for 1.x

- The EIP-712 domain, the three signed types, the meaning of each state and the status and `retryable` value of each error code do not change. EIP-712 domain version `"1"` covers all of 1.x.
- Version 1.0 schemas reject unknown fields and fix `protocolVersion` to `"1.0"`. A new field therefore needs a new minor version with its own schemas. **It must never be sent to a 1.0 peer.**
- A 1.x server must keep accepting 1.0 requests and must answer them with valid 1.0 messages. A client must not assume a newer version unless the partner has declared support for it.
- New webhook event types and error codes are sent only to peers that support the version that added them.
- Published schemas are not changed in a way that alters which messages are valid.

### Breaking changes and deprecation

- v2 will use a new protocol ID, a new `/v2` path, a new `docs/spec/v2` directory and a new EIP-712 domain version, so that v1 signatures cannot be used in v2.
- Deprecated features stay available for the rest of 1.x.
- A security fix may require stricter validation in 1.x. This will be called out in the changelog.

These rules start with the first tagged release of the specification. Until then, 1.0 can still change in response to review.

## Feedback

Report specification errors as a repository issue. Report vulnerabilities privately, as described in the [security policy](../../SECURITY.md).
