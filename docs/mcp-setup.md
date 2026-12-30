# MCP setup and owner approval

`@mobile-web3/mcp-server` lets an AI agent quote and request conversions between in-app points and a KRW stablecoin (OKRW). A conversion requires a single-use v1 EIP-712 `OwnerApproval` from the pinned owner address. The server never receives the signing key. Ed25519 receipt and transport signatures do not authorize conversions.

> The bundled server is a **local simulation**: fictional apps, in-memory balances, no real funds. Use `user-demo` as the user ID; it is the only one with a starting balance.

## How it fits together

| Component | Holds | Can do |
|---|---|---|
| Agent / MCP host | Nothing secret | Request quotes, submit approvals |
| `mobile-web3-mcp` | Owner's EVM address | Verify approvals, enforce limits, convert |
| `mobile-web3-owner-signer` | Owner **private** key | Sign one quote at a time, run by the owner |

## Install

The packages are not published to npm, so build from source (Node.js and pnpm required):

```bash
pnpm install
pnpm build
```

The commands below use shell functions for the two executables. Replace `/ABSOLUTE/PATH/TO/mobile-web3` here and in every config on this page:

```bash
MW3=/ABSOLUTE/PATH/TO/mobile-web3
mobile-web3-mcp() { node "$MW3/packages/mcp-server/dist/cli.js" "$@"; }
mobile-web3-owner-signer() { node "$MW3/packages/mcp-server/dist/owner-signer-cli.js" "$@"; }
```

## Owner approval workflow

### Step 1: Generate the owner key

Run this yourself, outside the agent's control, with a dedicated key for local simulation:

```bash
mobile-web3-owner-signer keygen --out ~/mw3-local-owner.key
```

The private key is saved with `0600` permissions and never printed. An existing file is never overwritten. The command prints only the EVM address to stdout. Print it again with:

```bash
mobile-web3-owner-signer address --key ~/mw3-local-owner.key
```

### Step 2: Start the server with only the owner address

Put the address in your [host configuration](#host-configuration) in place of `OWNER_ADDRESS`. The host starts the server for you. To check the setup by hand:

```bash
mobile-web3-mcp --owner-address "$(mobile-web3-owner-signer address --key ~/mw3-local-owner.key)"
```

It should report on stderr that it is running, without a warning about a missing owner address. Press Ctrl-C to stop it.

### Step 3: Quote, sign, submit

1. **The agent requests a quote.** For example, ask it:

   > Get an outbound quote for 1000 GOLD from `app.starlight.quest` for user `user-demo`, caller agent `agent.demo`, recipient `0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1`. Show me the full JSON result, including `quote` and `approvalRequest`.

2. **You sign it.** Save the JSON as `quote.json` and run:

   ```bash
   mobile-web3-owner-signer sign --key ~/mw3-local-owner.key --quote quote.json
   ```

   You can also pass the JSON itself to `--quote`, or omit `--quote` and pipe or paste it on stdin.

   The summary goes to stderr and the signed approval to stdout:

   ```text
   Owner approval request (local simulation)
     Direction:   outbound
     App:         app.starlight.quest
     User:        user-demo
     Agent:       agent.demo
     You give:    1000 GOLD
     You receive: 10 OKRW
     Recipient:   0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1
     Quote:       q-...
     Expires:     ... (in 280s)
   ```

   The signer does not ask for confirmation. **Read the summary before you hand the approval over**; if anything is wrong, discard the output and nothing happens.

3. **The agent submits it.** Pass the signed object as `approval` to `request_outbound_conversion` (or `request_inbound_conversion`), with the same `appId`, `quoteId`, `callerAgentId`, recipient (or payer), and an `idempotencyKey` for the conversion.

The approval expires with its quote, 300 seconds after the quote was issued by default. If it expires, request a new quote and sign again.

## Host configuration

### Claude Desktop

Open **Settings > Developer > Edit Config**, or edit the file directly ([MCP documentation](https://modelcontextprotocol.io/docs/develop/connect-local-servers)):

- macOS: `~/Library/Application Support/Claude/claude_desktop_config.json`
- Windows: `%APPDATA%\Claude\claude_desktop_config.json`
- Linux: `~/.config/Claude/claude_desktop_config.json`

```json
{
  "mcpServers": {
    "mobile-web3": {
      "command": "node",
      "args": [
        "/ABSOLUTE/PATH/TO/mobile-web3/packages/mcp-server/dist/cli.js",
        "--owner-address",
        "OWNER_ADDRESS"
      ]
    }
  }
}
```

Quit and restart Claude Desktop afterwards. If it cannot find `node`, use the absolute path printed by `which node` as `command`.

### Claude Code

Add it from the command line ([Claude Code documentation](https://code.claude.com/docs/en/mcp)):

```bash
claude mcp add --transport stdio mobile-web3 -- \
  node /ABSOLUTE/PATH/TO/mobile-web3/packages/mcp-server/dist/cli.js \
  --owner-address "OWNER_ADDRESS"
```

Or put this in `.mcp.json` at your project root:

```json
{
  "mcpServers": {
    "mobile-web3": {
      "type": "stdio",
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/mobile-web3/packages/mcp-server/dist/cli.js"],
      "env": {
        "MOBILE_WEB3_OWNER_ADDRESS": "OWNER_ADDRESS",
        "MOBILE_WEB3_QUOTE_TTL_SEC": "300"
      }
    }
  }
}
```

Check it with `claude mcp get mobile-web3`. Claude Code asks you to approve servers from `.mcp.json` before using them. Claude Code can also run shell commands, so read [Protecting the private key](#protecting-the-private-key).

### Cursor

Use `.cursor/mcp.json` in a project, or `~/.cursor/mcp.json` for all projects ([Cursor documentation](https://cursor.com/docs/context/mcp)):

```json
{
  "mcpServers": {
    "mobile-web3": {
      "type": "stdio",
      "command": "node",
      "args": ["/ABSOLUTE/PATH/TO/mobile-web3/packages/mcp-server/dist/cli.js"],
      "env": {
        "MOBILE_WEB3_OWNER_ADDRESS": "OWNER_ADDRESS"
      }
    }
  }
}
```

### Generic stdio host

Any host that can start a stdio MCP server needs these values. The wrapper key varies by host:

```json
{
  "command": "node",
  "args": ["/ABSOLUTE/PATH/TO/mobile-web3/packages/mcp-server/dist/cli.js"],
  "env": {
    "MOBILE_WEB3_OWNER_ADDRESS": "OWNER_ADDRESS"
  }
}
```

stdout carries only MCP messages; logs and warnings go to stderr.

## Options

| Flag | Environment variable | Value |
|---|---|---|
| `--owner-address` | `MOBILE_WEB3_OWNER_ADDRESS` | Owner's nonzero `0x`-prefixed 20-byte EVM address |
| `--owner-address-file` | `MOBILE_WEB3_OWNER_ADDRESS_FILE` | Path to a file containing that address, not a private key |
| `--quote-ttl-sec` | `MOBILE_WEB3_QUOTE_TTL_SEC` | Quote lifetime, 1 to 3600 seconds (default 300) |

Flags take precedence over environment variables. Set the address or address file, not both. Use absolute paths, because hosts may start the server in any directory. Remove legacy `MOBILE_WEB3_OWNER_PUBLIC_KEY[_FILE]` settings when migrating: the server rejects legacy configuration and approvals.

Without an owner address, the server starts with a warning and serves quotes, but refuses all conversions.

## Security

An approval is bound to the exact quote, amounts, agent ID, recipient and expiry, and works once. Inbound approvals also bind the payer. The coordinator compares the approval with its stored quote. Per-transaction and rolling 24-hour limits still apply.

### Protecting the private key

The separation holds only if the agent cannot read the key file or run the signer with it. `0600` keeps out other OS users, **not an agent running shell commands as you**. If your agent has shell or file access, keep the key and signer under a different OS account or on another machine, and move only the quote and approval JSON between them. Never put the private key in an MCP config, a repository or a chat.

### Known limits

- Balances, quotes, used approvals and the spending window live in memory. Restarting the server resets them. Old approvals remain unusable because their quotes no longer exist.
- There is no key revocation list. To replace a key, generate a new one, update the config and restart the server.

## Troubleshooting

| Error | Meaning |
|---|---|
| `REQUIRE_OWNER_APPROVAL` | No `approval` was submitted. Sign the quote and retry. |
| `DENY_APPROVAL_UNTRUSTED_ISSUER` | Signed by an address other than the configured owner. Compare it with the `address` output. |
| `DENY_APPROVAL_BAD_SIGNATURE` | The approval JSON was changed or truncated. |
| `DENY_APPROVAL_PAYLOAD_MISMATCH`, `DENY_APPROVAL_RECIPIENT_MISMATCH` | The approval belongs to a different quote or recipient. |
| `DENY_APPROVAL_REPLAYED`, `QUOTE_ALREADY_USED` | Already used. Request a new quote. |
| `QUOTE_EXPIRED`, `DENY_APPROVAL_EXPIRED` | Too late. Request a new quote or raise the TTL. |
| `DENY_APPROVAL_DOMAIN_MISMATCH` | The approval targets a different chain, verifier or partner. |
| `DENY_PER_TX_LIMIT`, `DENY_PER_PERIOD_LIMIT` | Over a spending limit; approval does not override it. |
