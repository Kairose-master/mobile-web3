# @mobile-web3/mcp-server

Lets an MCP host such as Claude Desktop or Cursor check balances, get quotes and request conversions. The server never holds the owner's private key and cannot approve its own requests.

## Key exports

| Export | Purpose |
| :--- | :--- |
| `createMobileWeb3McpServer` | Builds the MCP server around a coordinator and a set of apps |
| `createLocalSimulationRuntime` | Fictional apps, an in-memory ledger, a policy engine and a coordinator |
| `LocalOkrwSimulatorSettler` | In-memory `OkrwPoolSettler` |
| `MCP_TOOL_NAMES`, `APPS_RESOURCE_URI` | Tool names and the `mobile-web3://apps` resource |
| `mobile-web3-mcp` | Stdio command, built to `dist/cli.js` |

Tools: `list_apps`, `get_balance`, `get_outbound_quote`, `get_inbound_quote`, `request_outbound_conversion`, `request_inbound_conversion`, `reconcile_conversion`.

## Owner approval workflow

1. The agent calls a quote tool and receives a `consentPayload` with the exact amounts, rate, recipient and expiry.
2. The owner reviews it and signs it outside the server with an Ed25519 key.
3. The agent passes the signed `approvalToken` to a conversion tool.
4. The server checks that the token came from `trustedApprovalPublicKeyPem`, the owner's **public** key. The coordinator's policy evaluator then verifies the signature, quote, expiry and single use.

Always set `trustedApprovalPublicKeyPem`, and configure the coordinator's policy evaluator to trust the same owner. A request with `selfApprove: true` is always refused.

## Usage

```ts
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createLocalSimulationRuntime, createMobileWeb3McpServer } from "@mobile-web3/mcp-server";

const runtime = createLocalSimulationRuntime();
const server = createMobileWeb3McpServer({
  coordinator: runtime.coordinator,
  apps: runtime.apps,
  trustedApprovalPublicKeyPem: runtime.ownerAuthority.publicKeyPem,
});
await server.connect(new StdioServerTransport());
```

`runtime.ownerAuthority` can sign approvals. In the simulation it shares the process so tests can act as the owner. Never expose it to the agent.

To start the bundled command from the repository root:

```bash
pnpm build
node packages/mcp-server/dist/cli.js
```

## Limits

- **The bundled command cannot complete a conversion yet.** It creates an owner key at startup and never exports it, so nobody can sign for it. Listing apps, balances and quotes work; conversion requests are refused. It does not yet accept an external owner public key, and this package does not yet include an owner signer.
- To use an external signer today, build your own server with `createMobileWeb3McpServer` and a coordinator whose policy evaluator verifies with the owner's public key.
- The bundled runtime is a local simulation with fictional apps and no real funds. Its state is lost on restart.

## License

[Apache-2.0](../../LICENSE)
