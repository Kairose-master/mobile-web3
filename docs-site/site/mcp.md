# MCP server

`mobile-web3-mcp` is a stdio server for local simulation. It can read balances, quote both directions and submit conversions for `user-demo`, the demo user with a starting balance. Give the server an **owner EVM address**, never an owner signing key.

## Build and configure

Install and build the repository as in the [tutorial](./tutorial.md). From the clone root, define the executable shortcuts:

```bash
MW3="$PWD"
mobile-web3-mcp() { node "$MW3/packages/mcp-server/dist/cli.js" "$@"; }
mobile-web3-owner-signer() { node "$MW3/packages/mcp-server/dist/owner-signer-cli.js" "$@"; }
```

Use this host config with the absolute path to your clone and the actual public `OWNER_ADDRESS`:

```json
{
  "mcpServers": {
    "mobile-web3": {
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/mobile-web3/packages/mcp-server/dist/cli.js"],
      "env": { "MOBILE_WEB3_OWNER_ADDRESS": "OWNER_ADDRESS" }
    }
  }
}
```

For Claude Desktop, put it in the configuration opened by **Settings → Developer → Edit Config** and restart the host. For Cursor, use `.cursor/mcp.json` (`"type": "stdio"` is supported in the repository example). For Claude Code, use `.mcp.json` or the documented `claude mcp add` command. See the [source guide](https://github.com/Kairose-master/mobile-web3/blob/main/docs/mcp-setup.md#host-configuration) for host-specific blocks.

`--owner-address` is the CLI equivalent; `--owner-address-file` takes a file containing only the address. With neither, quotes work but conversions are refused. The quote lifetime defaults to 300 seconds (`--quote-ttl-sec` or `MOBILE_WEB3_QUOTE_TTL_SEC`). Logs go to stderr and stdout is reserved for MCP messages.

## Quote, review, hand off

1. Ask for an outbound quote of 1,000 GOLD from `app.starlight.quest` for `user-demo` and agent `agent.demo`. Ask the host to return the full `quote` and `approvalRequest` JSON. Save the result as `quote.json` on the signing side.
2. Set up the [owner signer](https://github.com/Kairose-master/mobile-web3/blob/main/docs/mcp-setup.md#step-1-generate-the-owner-key) under a separate account or on another machine if the agent has shell or file access. Run `mobile-web3-owner-signer sign --key ~/mw3-local-owner.key --quote quote.json` there, using the protected demo key file configured on that side. The command prints the quote summary to stderr and the signed approval to stdout; it does **not** prompt. Discard the approval if any term is wrong.
3. Pass only the signed object as `approval` to `request_outbound_conversion` or `request_inbound_conversion`. Keep the same `appId`, `quoteId`, `callerAgentId`, and recipient or payer, and supply an `idempotencyKey`.

`REQUIRE_OWNER_APPROVAL` means no approval was supplied. `DENY_APPROVAL_UNTRUSTED_ISSUER` means the signature did not come from the configured owner. If `QUOTE_EXPIRED` or `DENY_APPROVAL_REPLAYED` occurs, get a new quote and review/sign it again. Valid approval does not override spending limits.

::: warning Local state and key separation
Balances, quotes, used approvals and spending windows reset on restart. File mode `0600` does not protect a key from an agent running as the owner. Never place a private key in MCP config, chat, or the repository.
:::

[Full setup and troubleshooting](https://github.com/Kairose-master/mobile-web3/blob/main/docs/mcp-setup.md) · [Security model](./security.md)
