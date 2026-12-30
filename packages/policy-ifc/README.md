# @mobile-web3/policy-ifc

Decides what a model may see and what an agent may do. It has three parts: a context filter that runs before any prompt is built, one-time owner approvals, and a policy engine that refuses anything it cannot verify.

## Key exports

| Export | Purpose |
| :--- | :--- |
| `filterContextForModel` | Replaces sensitive context items with `[REDACTED:<sensitivity>]` and returns an audit log. Allows only `public` and `internal` by default |
| `ApprovalAuthority` | Issues and verifies Ed25519 approvals bound to an action, recipient and payload hash |
| `PolicyEngine` | Applies spending limits and consumes approvals through `evaluateActionPolicy` |
| `APPROVAL_REQUIRED_ACTIONS` | `payment`, `send`, `delete` |
| `AUTO_ALLOWED_ACTIONS` | `read`, `navigate`, `input` |

## Usage

```ts
import { ApprovalAuthority, PolicyEngine, filterContextForModel } from "@mobile-web3/policy-ifc";

const { allowedItems } = filterContextForModel([
  { id: "1", source: "app", sensitivity: "public", content: "Store hours" },
  { id: "2", source: "wallet", sensitivity: "credentials", content: "do not share" },
]);
// allowedItems contains only item 1.

const owner = new ApprovalAuthority();
const policy = new PolicyEngine({ authority: owner, spendingLimits: { maxPerTxOkrwMinor: 1_000n } });
const request = { actionType: "payment" as const, recipient: "shop", payload: { order: 7 }, amountOkrwMinor: 500n };

policy.evaluateActionPolicy(request).decision; // "require-owner-approval"

const approvalToken = owner.issueOneTimeApproval({ ...request, scope: "order", ttlSeconds: 60 });
policy.evaluateActionPolicy({ ...request, approvalToken }).decision; // "allow"
policy.evaluateActionPolicy({ ...request, approvalToken }).decision; // "deny": already used
```

## Limits

- `ApprovalAuthority` generates its own key pair and holds both halves. If you share one instance with `PolicyEngine`, the policy process can also sign. To keep signing on a separate owner device, supply a `PolicyEvaluator` to the coordinator that verifies with only the owner's public key.
- Used approvals and spending totals are kept in memory and reset on restart.
- `filterContextForModel` trusts the sensitivity label on each item. It does not detect sensitive text by itself.

## License

[Apache-2.0](../../LICENSE)
