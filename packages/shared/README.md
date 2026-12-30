# @mobile-web3/shared

Types and deterministic hashing used by every other package in this repository. It has no dependency on the other workspace packages.

## Key exports

| Area | Exports |
| :--- | :--- |
| Hashing | `canonicalJson`, `sha256Hex` |
| Policy and approvals | `OwnerApprovalEnvelope` (aliased as `OneTimeApprovalToken`), `PolicyEvaluationRequest`, `PolicyEvaluationResult`, `ActionCategory`, `DataSensitivity`, `ContextItem` |
| App2App | `AppCapabilityManifest`, `AppCallRequest`, `AppCallResult`, `SignedReceipt` |
| A2A | `SignedA2AEnvelope`, `AgentCard`, `A2ATask` |
| Phone control | `DeviceDriver`, `PhoneAction`, `UiNode`, `DriverStatus` |
| Settlement | `SettlementAdapter`, `MarooNetworkConfig`, `EscrowRecord`, `X402Challenge`, `X402PaymentProof` |

The two hashing functions are the only runtime exports. Everything else is a type.

## Usage

```ts
import { canonicalJson, sha256Hex } from "@mobile-web3/shared";

canonicalJson({ b: 2n, a: 1 }); // '{"a":1,"b":"2"}'

// Key order does not change the hash.
sha256Hex({ a: 1, b: 2 }) === sha256Hex({ b: 2, a: 1 }); // true
```

`canonicalJson` sorts object keys and writes `bigint` values as decimal strings, so `2n` and `"2"` hash the same. Approvals and receipts rely on it. It is not a full RFC 8785 implementation; x402 payment bindings use the separate `jcs` function in `@mobile-web3/web3-settlement`.

## License

[Apache-2.0](../../LICENSE)
