# A2A binding

`@mobile-web3/a2a` lets one agent ask another for quotes and conversions via JSON-RPC using `@a2a-js/sdk`. The agent card advertises `app2app.quote` and `app2app.convert`. `A2AConversionClient` discovers the card and exposes `quote`, `convert`, `getTask`, and `cancelTask`.

## Configure the boundary

| Setting | Why it matters |
| --- | --- |
| `trustedSenders` | Pins the agents' Ed25519 public keys. Without it, any validly signed agent is accepted. `ReplayGuard` refuses old timestamps and repeated request nonces. |
| `trustedOwnerAddress` | Pins the owner's EVM address for conversions; quotes do not require it. Send v1 EIP-712 `OwnerApproval` as `input.approvalToken`. |
| `approvalDeployment` | Sets `chainId` and `verifyingContract` for the deployment. The default is an off-chain simulation domain, not an on-chain address to use. |
| `handlers.verifyApproval` | Compare the authenticated sender, stored quote, recipient, direction, and amounts. Return true only for a match. |
| `handlers.quote` / `handlers.convert` | Connect your actual partner. The defaults use a 1:1 quote and simulated results without moving value. |

When using `ConversionCoordinator`, the hook should verify without consuming the coordinator's nonce, then pass the same approval to `handlers.convert` so the coordinator can consume the nonce. For a standalone integration, nonce consumption can instead happen in the hook. The per-minute window per sender defaults to three times `maxOkrwPerConversion`. Task state, window limits and replay state are local to each instance; use deployment-level nonce consumption across restarts and replicas.

Transport signatures do not approve payments. The [package README](https://github.com/Kairose-master/mobile-web3/blob/main/packages/a2a/README.md) has the loopback client/server example and the [API reference](/api/) lists the exported types.
