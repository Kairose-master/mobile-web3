# @mobile-web3/mcp-server

Lets an MCP host check balances, get quotes, and request conversions. The server knows only the owner's EVM address and cannot sign its own requests.

## Key exports & binaries

| Export / Binary | Purpose |
| :--- | :--- |
| `createMobileWeb3McpServer` | Builds the MCP server around a coordinator and a set of apps |
| `createLocalSimulationRuntime` | Fictional apps, an in-memory ledger, a policy engine, and a coordinator |
| `LocalOkrwSimulatorSettler` | In-memory `OkrwPoolSettler` |
| `MCP_TOOL_NAMES`, `APPS_RESOURCE_URI` | Tool names and the `mobile-web3://apps` resource |
| `mobile-web3-mcp` | Stdio MCP server (`dist/cli.js`), accepts `--owner-address[-file]` or `MOBILE_WEB3_OWNER_ADDRESS[_FILE]` |
| `mobile-web3-owner-signer` | Standalone owner-signer CLI (`dist/owner-signer-cli.js`): `keygen`, `address`, `sign` |

Tools: `list_apps`, `get_balance`, `get_outbound_quote`, `get_inbound_quote`, `request_outbound_conversion`, `request_inbound_conversion`, `reconcile_conversion`.

## Owner approval workflow

1. Generate a dedicated local simulation key outside the MCP server:
   ```bash
   node packages/mcp-server/dist/owner-signer-cli.js keygen --out ~/mw3-local-owner.key
   ```
2. Start `mobile-web3-mcp --owner-address <printed-address>`. Do not give the server the key file.
3. The agent supplies `callerAgentId` and receives the v1 `quote` plus `approvalRequest` context (quote TTL defaults to 300 seconds).
4. The owner signs the full result with `mobile-web3-owner-signer sign --key ~/mw3-local-owner.key --quote quote.json` and reviews the summary before sharing the envelope.
5. The agent passes the signed envelope as `approval` with the same quote ID, agent ID and recipient (or payer). The coordinator verifies the signature, quote binding, deadline, nonce and spending limits.

See [`docs/mcp-setup.md`](../../docs/mcp-setup.md) for copy-pasteable configs for Claude Desktop, Claude Code, Cursor, and generic MCP hosts.

## App2App Protocol v1

The server's `description` and `websiteUrl`, returned in `serverInfo` when a host connects, reference App2App `protocolVersion` `1.0` and its specification. This is separate from the MCP protocol version that the host negotiates. See the MCP binding section of the [v1 specification](../../docs/spec/v1/SPEC.md).

**Address-only configuration:** the server never receives, stores or generates an owner signing key. Signing happens outside the server.

The tools take the v1 EIP-712 `OwnerApproval` envelope and reject legacy Ed25519 approvals. Ed25519 partner receipts or transport signatures are not owner approvals. The runtime still uses its own tool error codes and does not implement the partner HTTP API.

For the bundled simulator, the EIP-712 domain uses chain ID `31337`, verifying address `0x000000000000000000000000000000000000a221`, and the partner ID as specified in v1. The simulator's conversion ID is the Keccak-256 hash of the canonical JSON array `[direction, partnerId, quoteId, payer]`, where `payer` is a lowercase address for inbound or `null` for outbound. This is a signing namespace, not a deployed contract. `callerAgentId` is bound to the approval but is not an authenticated MCP identity.

## Limits

- Without an owner address, `mobile-web3-mcp` logs a warning to stderr and keeps conversions locked (listing apps, balances, and quotes still work).
- The bundled runtime is a local simulation with fictional apps and no real funds. Its state is lost on restart.

## License

[Apache-2.0](../../LICENSE)
