# @mobile-web3/protocol

Reference implementation of the Mobile-Web3 App2App Protocol v1 (`mobile-web3-app2app/v1`). It gives partner apps and agents the shared types, JSON Schemas, signatures and rules for converting app points to OKRW and back. It makes no network calls and stores nothing on disk.

## Key exports

| Export | Purpose |
| :--- | :--- |
| `validateQuote`, `validateConversionRequest`, `validateReceipt` and six more | JSON Schema (Draft 2020-12) validation for each wire object |
| `buildApp2AppDomain`, `partnerIdHash`, `agentIdHash`, `hashQuote` | Per-partner signing domain and hashes |
| `signOwnerApproval`, `verifyOwnerApproval` | Owner approval of one conversion |
| `signDelegationMandate`, `verifyDelegationMandate` | Limited authority for an agent |
| `signRevocation`, `verifyRevocation` | Revocation of a mandate, approval or partner key |
| `MandateTracker` | Mandate limits, directions, expiry and revocation |
| `isValidTransition`, `assertValidTransition`, `isTerminalState` | Conversion lifecycle |
| `signWebhook`, `verifyWebhook` | `X-MW3-Signature` HMAC with replay tolerance |
| `createProtocolError`, `ProtocolException` | RFC 9457 errors with `MW3_*` codes |

## Usage

```ts
import { buildApp2AppDomain, signOwnerApproval, verifyOwnerApproval } from "@mobile-web3/protocol";

const partner = { chainId: 31337, verifyingContract, partnerId: "starlight-quest" };

const approval = await signOwnerApproval({
  privateKey: ownerKey,
  domain: buildApp2AppDomain(partner),
  message, // OwnerApprovalMessage
});

const result = await verifyOwnerApproval(approval, partner);
if (!result.valid) console.error(result.code, result.error);
```

Pass the raw request body to `verifyWebhook`, before parsing it:

```ts
const result = verifyWebhook({ secret, rawBody, signatureHeader });
```

Amounts and nonces are base-10 strings on the wire. Timestamps are Unix seconds.

## What your app must still do

- Match the approval message to the conversion request and the stored quote. A valid signature only proves what the owner signed.
- Store used nonces and revoked approvals, and reject reuse.
- Deduplicate webhooks by `X-MW3-Event-Id`.
- Verify a mandate or revocation signature before giving it to `MandateTracker`, which does not check signatures.
- Persist mandate spending if you run more than one process or need it to survive restarts. `MandateTracker` is in memory, and a recorded spend is not returned if settlement later fails.

## Behavior to know

- `quoteHash` is the keccak256 of the quote's RFC 8785 canonical JSON, without the `quoteHash` member itself.
- `verifyOwnerApproval` and the owner approval schema accept only `eip712`. Ed25519 remains available for partner receipt signatures with manifest-listed keys, not owner approvals.
- Signatures are checked by key recovery, so smart contract wallets (ERC-1271) are not supported.
- An expired mandate returns `MW3_APPROVAL_EXPIRED`. A direction or agent outside the mandate returns `MW3_OWNER_APPROVAL_REQUIRED`.
- `SETTLED` is a terminal state, but it can still move to `REVERSAL_PENDING`.

## Standards

[EIP-712](https://eips.ethereum.org/EIPS/eip-712), [RFC 8785](https://www.rfc-editor.org/info/rfc8785/), [RFC 9457](https://www.rfc-editor.org/info/rfc9457/) and [OpenAPI 3.1.0](https://spec.openapis.org/oas/v3.1.0.html). The manifest can also carry optional metadata for [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004), which is a draft standard.

Built on [viem](https://github.com/wevm/viem), [Ajv](https://github.com/ajv-validator/ajv) and [ajv-formats](https://github.com/ajv-validator/ajv-formats), all under the MIT license.

## Development

```bash
pnpm --filter @mobile-web3/protocol build
pnpm --filter @mobile-web3/protocol test
```

The schemas in `src/schema-definitions.ts` are copies of `docs/spec/v1/schemas`. The tests fail if the two differ.
