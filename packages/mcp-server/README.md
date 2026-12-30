# @mobile-web3/mcp-server

Lets an MCP host such as Claude Desktop, Claude Code, or Cursor check balances, get quotes, and request conversions. The server only ever holds the owner's **public** key and cannot approve its own requests.

## Key exports & binaries

| Export / Binary | Purpose |
| :--- | :--- |
| `createMobileWeb3McpServer` | Builds the MCP server around a coordinator and a set of apps |
| `createLocalSimulationRuntime` | Fictional apps, an in-memory ledger, a policy engine, and a coordinator |
| `LocalOkrwSimulatorSettler` | In-memory `OkrwPoolSettler` |
| `MCP_TOOL_NAMES`, `APPS_RESOURCE_URI` | Tool names and the `mobile-web3://apps` resource |
| `mobile-web3-mcp` | Stdio MCP server (`dist/cli.js`), accepts `--owner-public-key[-file]` or `MOBILE_WEB3_OWNER_PUBLIC_KEY[_FILE]` |
| `mobile-web3-owner-signer` | Standalone owner-signer CLI (`dist/owner-signer-cli.js`): `keygen`, `pubkey`, `sign` |

Tools: `list_apps`, `get_balance`, `get_outbound_quote`, `get_inbound_quote`, `request_outbound_conversion`, `request_inbound_conversion`, `reconcile_conversion`.

## Owner approval workflow

1. Generate an Ed25519 owner keypair outside the MCP server:
   ```bash
   node packages/mcp-server/dist/owner-signer-cli.js keygen --out ~/.mobile-web3/owner.pem
   ```
2. Start `mobile-web3-mcp` with **only the owner's public key** (`--owner-public-key-file` or `MOBILE_WEB3_OWNER_PUBLIC_KEY_FILE`). Private keys are refused by the server.
3. The agent calls a quote tool and receives a `consentPayload` bound to the exact app, amount, rate, recipient, and expiry (default 300s, configurable via `--quote-ttl-sec` / `MOBILE_WEB3_QUOTE_TTL_SEC`).
4. The owner reviews and signs the quote with `mobile-web3-owner-signer sign --key ~/.mobile-web3/owner.pem --quote ...`.
5. The agent passes the signed `approvalToken` to the conversion tool. The server and coordinator verify the signature, quote binding, expiry, spending limits, and single-use nonce.

See [`docs/mcp-setup.md`](../../docs/mcp-setup.md) for copy-pasteable configs for Claude Desktop, Claude Code, Cursor, and generic MCP hosts.

## App2App Protocol v1

The server's `description` and `websiteUrl`, returned in `serverInfo` when a host connects, reference App2App `protocolVersion` `1.0` and its specification. This is separate from the MCP protocol version that the host negotiates. See the MCP binding section of the [v1 specification](../../docs/spec/v1/SPEC.md).

**Public-key-only invariant:** the server MUST hold only the owner's public key. It must never receive, store or generate a usable owner signing key, and it cannot approve its own requests. Signing always happens outside the server.

The current tools take an Ed25519 `approvalToken`, not the EIP-712 `OwnerApproval` defined in v1, and return their existing error codes rather than `MW3_*` codes. The metadata is a reference to the specification, not a claim of conformance.

## Limits

- Without an external owner public key, `mobile-web3-mcp` logs a warning to stderr and keeps conversions locked (listing apps, balances, and quotes still work).
- The bundled runtime is a local simulation with fictional apps and no real funds. Its state is lost on restart.

## License

[Apache-2.0](../../LICENSE)
