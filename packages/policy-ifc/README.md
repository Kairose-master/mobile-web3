# @mobile-web3/policy-ifc

Decides what a model may see and what an agent may do. It has three parts: a context filter that runs before any prompt is built, one-time owner approvals, and a policy engine that refuses anything it cannot verify.

## Key exports

| Export | Purpose |
| :--- | :--- |
| `filterContextForModel` | Replaces sensitive context items with `[REDACTED:<sensitivity>]` and returns an audit log. Allows only `public` and `internal` by default |
| `ApprovalAuthority` | Owner-side signer for v1 EIP-712 approvals |
| `ApprovalVerifier` | Verify-only authority that pins the owner address and EIP-712 domain configuration |
| `PolicyEngine` | Applies spending limits and consumes approvals through `evaluateActionPolicy` |
| `APPROVAL_REQUIRED_ACTIONS` | `payment`, `send`, `delete` |
| `AUTO_ALLOWED_ACTIONS` | `read`, `navigate`, `input` |

## Usage

```ts
import { ApprovalAuthority, ApprovalVerifier, PolicyEngine, filterContextForModel } from "@mobile-web3/policy-ifc";

const { allowedItems } = filterContextForModel([
  { id: "1", source: "app", sensitivity: "public", content: "Store hours" },
  { id: "2", source: "wallet", sensitivity: "credentials", content: "do not share" },
]);
// allowedItems contains only item 1.

const owner = new ApprovalAuthority();
const verifier = new ApprovalVerifier({ ownerAddress: owner.ownerAddress, deployment: owner.deployment });
const policy = new PolicyEngine({ authority: verifier, spendingLimits: { maxPerTxOkrwMinor: 1_000n } });
const request = { actionType: "payment" as const, recipient: "shop", payload: { order: 7 }, amountOkrwMinor: 500n };

(await policy.evaluateActionPolicy(request)).decision; // "require-owner-approval"

const approvalToken = await owner.issueOneTimeApproval({ ...request, ttlSeconds: 60 });
(await policy.evaluateActionPolicy({ ...request, approvalToken })).decision; // "allow"
(await policy.evaluateActionPolicy({ ...request, approvalToken })).decision; // "deny": already used
```

## Limits

- Keep `ApprovalAuthority` on the owner device. Give the runtime only an `ApprovalVerifier` with the configured address and domain; a policy without a verifier cannot authorize a high-risk action.
- Conversions use the v1 quote hash. Other policy actions reuse the envelope with an IFC-specific domain salt and a hash of their action context; they are not v1 partner conversion requests.
- Used approvals and spending totals are kept in memory and reset on restart.
- `filterContextForModel` trusts the sensitivity label on each item. It does not detect sensitive text by itself.

## License

[Apache-2.0](../../LICENSE)
