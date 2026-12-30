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
- Set `trustedApprovalAuthorityPublicKeyPem`, `handlers.verifyApproval`, or both. With neither, `convert` is refused. An approval signed by the calling agent or by the server is always refused.
- Provide `handlers.quote` and `handlers.convert`. The defaults use a 1:1 rate and return a simulated result without moving anything.
- Pass the approval to `ConversionCoordinator` in `handlers.convert`, or consume it in `handlers.verifyApproval`. The public-key check alone verifies the issuer, signature and expiry, not the quote binding or single use.

`maxOkrwPerWindow` defaults to three times `maxOkrwPerConversion` per minute for each sender. Limits, tasks and nonces are kept in memory.

## License

[Apache-2.0](../../LICENSE)
