# @mobile-web3/a2a

Lets one agent ask another for a quote or conversion over the A2A protocol. It uses the official `@a2a-js/sdk` for transport and adds signed requests, replay protection, spending limits and owner approval checks.

## Key exports

| Export | Purpose |
| :--- | :--- |
| `A2AConversionServer` | HTTP JSON-RPC agent with quote and convert skills |
| `A2AConversionClient` | Discovers the agent card, then calls `quote`, `convert`, `getTask` and `cancelTask` |
| `generateAgentKeyPair`, `signEnvelope`, `verifyEnvelopeSignature` | Ed25519 request signing |
| `ReplayGuard` | Rejects old timestamps and repeated nonces |
| `buildConversionAgentCard` | Builds the public agent card |
| `SKILL_QUOTE`, `SKILL_CONVERT` | `app2app.quote`, `app2app.convert` |

## Usage

```ts
import { A2AConversionClient, A2AConversionServer, generateAgentKeyPair } from "@mobile-web3/a2a";

const keyPair = generateAgentKeyPair();
const server = new A2AConversionServer({
  agentId: "agent.conversion",
  maxOkrwPerConversion: "1000",
  trustedSenders: { "agent.personal": keyPair.publicKeyPem },
});
const baseUrl = await server.listen(); // 127.0.0.1 on a free port

const client = new A2AConversionClient({ agentId: "agent.personal", keyPair, baseUrl });
const response = await client.quote("agent.conversion", { appId: "app.hanbyeol.card", amount: "100" });
if (response.ok) console.log(response.task.result);

await server.close();
```

## Before you enable conversions

- Set `trustedSenders`. Without it, any agent with a valid signature is accepted.
- Set both `trustedOwnerAddress` (the owner's EVM address) and `handlers.verifyApproval(token, input, senderAgentId)`. Quotes do not require either. Send the protocol v1 EIP-712 owner envelope as `input.approvalToken`; Ed25519 remains transport-only.
- For a deployed integration, set `approvalDeployment: { chainId, verifyingContract }`. The default is for off-chain simulation only (chain `31337`, contract `0x000000000000000000000000000000000000a221`). A2A derives the domain salt from `input.appId` and checks the signature, pinned owner, expiry and authenticated sender before invoking the hook.
- The hook must bind the approval to the stored quote and actual conversion (including recipient, direction and amounts). Return `true` only if the request matches. With `ConversionCoordinator`, verify without consuming its nonce in this hook and pass the same approval through to the coordinator in `handlers.convert`, where it can consume the nonce independently. A standalone deployment may consume in the hook instead.
- Provide `handlers.quote` and `handlers.convert`. The defaults use a 1:1 rate and return a simulated result without moving anything.

`maxOkrwPerWindow` defaults to three times `maxOkrwPerConversion` per minute for each sender. Limits, tasks and replay state are local to the server instance. Use deployment-level nonce consumption for replay protection across instances and restarts.

## License

[Apache-2.0](../../LICENSE)
