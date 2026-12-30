# @mobile-web3/app2app

The core of the SDK. It defines the interface a partner app implements and the coordinator that converts in-app points to OKRW and back. An agent can request a conversion; the coordinator runs it only if the policy evaluator accepts the owner's approval of that exact quote.

## Key exports

| Export | Purpose |
| :--- | :--- |
| `PartnerValueApp` | Interface for a points app: quote, hold, commit, release, credit |
| `ConversionCoordinator` | Runs conversions with approval, idempotency, refunds and reconciliation |
| `OkrwPoolSettler` | Interface for whatever moves the OKRW |
| `ReceiptIssuer`, `verifyReceipt` | Signed Ed25519 receipts |
| `validateConversionTerms` | Rejects invalid rates and round trips that would create value |
| `InMemoryValueApp`, `createStarlightQuestApp`, `createHanbyeolCardApp` | Fictional sample apps |
| `App2AppRouter`, `ManifestRegistry` | General structured app calls outside value conversion |

## Usage

```ts
import { ConversionCoordinator, ReceiptIssuer, createHanbyeolCardApp } from "@mobile-web3/app2app";
import { ApprovalAuthority, PolicyEngine } from "@mobile-web3/policy-ifc";
import { LocalOkrwSimulatorSettler } from "@mobile-web3/mcp-server"; // Local simulation

const owner = new ApprovalAuthority();
const policy = new PolicyEngine({ authority: owner });
const settler = new LocalOkrwSimulatorSettler();
settler.fundPool(1_000n * 10n ** 18n);

const coordinator = new ConversionCoordinator({
  receiptIssuer: new ReceiptIssuer(),
  policyEvaluator: { evaluate: (request) => policy.evaluateActionPolicy(request) },
  settler,
});
const app = createHanbyeolCardApp();
coordinator.registerApp(app);

const recipient = `0x${"a1".repeat(20)}` as const;
const quote = await app.getQuote({ userId: "user-demo", amountIn: 100n });
const payload = coordinator.buildConsentPayload(quote, recipient);

// This step belongs to the owner, not the agent.
const approvalToken = owner.issueOneTimeApproval({
  actionType: "payment", recipient, payload, scope: "app2app.convert", ttlSeconds: 60,
});

const result = await coordinator.convert({
  appId: quote.appId, quoteId: quote.quoteId, recipient,
  callerAgentId: "agent.assistant", idempotencyKey: "order-1", approvalToken,
});
```

To connect your own app, follow the [custom partner app example](../../examples/custom-partner-app/README.md).

## Limits

- `ValueAppManifest.fictional` is fixed to `true`, and `registerApp` rejects anything else. This version supports fictional sample apps only.
- The coordinator keeps its idempotency and pending-reconciliation records in memory.
- `App2AppRouter` falls back to `DefaultFailClosedEvaluator`, which does not verify approval signatures. Pass a full policy evaluator for real use.

## License

[Apache-2.0](../../LICENSE)
