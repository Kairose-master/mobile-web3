# MCP setup and owner approval

`@mobile-web3/mcp-server` lets an AI agent quote and request conversions between in-app points and a KRW stablecoin (OKRW). The agent can only request. A conversion runs only with a single-use approval signed by the owner's private key, and the MCP server never receives that key.

> The bundled server is a **local simulation**: fictional apps, in-memory balances, no real funds. Use `user-demo` as the user ID; it is the only one with a starting balance.

## How it fits together

| Component | Holds | Can do |
|---|---|---|
| Agent / MCP host | Nothing secret | Request quotes, submit approvals |
| `mobile-web3-mcp` | Owner **public** key | Verify approvals, enforce limits, convert |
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

Run this yourself, in your own terminal:

```bash
mobile-web3-owner-signer keygen --out ~/.mobile-web3/owner.pem
```

The private key is saved with `0600` permissions, and an existing file is never overwritten. The last line printed is the public key as single-line base64. Print it again at any time with:

```bash
mobile-web3-owner-signer pubkey --key ~/.mobile-web3/owner.pem
```

Add `--format pem` to either command for PEM output.

### Step 2: Start the server with only the public key

Put the public key in your [host configuration](#host-configuration) in place of `OWNER_PUBLIC_KEY`. The host starts the server for you. To check the setup by hand:

```bash
mobile-web3-mcp --owner-public-key "$(mobile-web3-owner-signer pubkey --key ~/.mobile-web3/owner.pem)"
```

It should report on stderr that it is running, without a warning about an ephemeral key. Press Ctrl-C to stop it.

### Step 3: Quote, sign, submit

1. **The agent requests a quote.** For example, ask it:

   > Get an outbound quote for 1000 GOLD from `app.starlight.quest` for user `user-demo`, recipient `0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1`. Show me the full JSON result.

2. **You sign it.** Save the JSON as `quote.json` and run:

   ```bash
   mobile-web3-owner-signer sign --key ~/.mobile-web3/owner.pem --quote quote.json
   ```

   You can also pass the JSON itself to `--quote`, or omit `--quote` and pipe or paste it on stdin. On macOS, `pbpaste | mobile-web3-owner-signer sign --key ~/.mobile-web3/owner.pem | pbcopy` signs the clipboard contents.

   The summary goes to stderr and the signed approval to stdout:

   ```text
   Owner approval request
     Direction:   outbound (in-app points -> OKRW)
     App:         app.starlight.quest
     You give:    1000 GOLD
     You receive: 10 OKRW
     Recipient:   0xa1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1
     Quote:       q-...
     Expires:     ... (in 280s)
   ```

   The signer does not ask for confirmation. **Read the summary before you hand the approval over**; if anything is wrong, discard the output and nothing happens.

3. **The agent submits it.** Paste the signed JSON back and ask the agent to call `request_outbound_conversion` (or `request_inbound_conversion`) with that object as `approvalToken`, and the same quote ID and recipient (or payer).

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
        "--owner-public-key",
        "OWNER_PUBLIC_KEY"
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
  --owner-public-key "OWNER_PUBLIC_KEY"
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
        "MOBILE_WEB3_OWNER_PUBLIC_KEY": "OWNER_PUBLIC_KEY",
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
        "MOBILE_WEB3_OWNER_PUBLIC_KEY": "OWNER_PUBLIC_KEY"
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
    "MOBILE_WEB3_OWNER_PUBLIC_KEY": "OWNER_PUBLIC_KEY"
  }
}
```

stdout carries only MCP messages; logs and warnings go to stderr.

## Options

| Flag | Environment variable | Value |
|---|---|---|
| `--owner-public-key` | `MOBILE_WEB3_OWNER_PUBLIC_KEY` | Ed25519 public key, SPKI PEM or base64 SPKI |
| `--owner-public-key-file` | `MOBILE_WEB3_OWNER_PUBLIC_KEY_FILE` | Path to a file containing that key |
| `--quote-ttl-sec` | `MOBILE_WEB3_QUOTE_TTL_SEC` | Quote lifetime, 1 to 3600 seconds (default 300) |

Flags take precedence over environment variables. Set the key or the key file, not both. Use absolute paths, because hosts may start the server in any directory. The server exits with an error if a key is invalid or is a private key.

Without an owner key the server still starts, with a warning. Quotes work, but no one can sign for its ephemeral key, so every conversion is refused.

## Security

An approval is bound to the exact quote, amounts, recipient and expiry, and works once. The server compares it with its own copy of the quote, so an altered quote produces an unusable approval. Per-transaction and rolling 24-hour limits apply even to approved conversions.

### Protecting the private key

The separation holds only if the agent cannot read the key file or run the signer with it. `0600` keeps out other OS users, **not an agent running shell commands as you**. If your agent has shell or file access, keep the key and signer under a different OS account or on another machine, and move only the quote and approval JSON between them. Never put the private key in an MCP config, a repository or a chat.

### Known limits

- Balances, quotes, used approvals and the spending window live in memory. Restarting the server resets them. Old approvals remain unusable because their quotes no longer exist.
- There is no key revocation list. To replace a key, generate a new one, update the config and restart the server.

## Troubleshooting

| Error | Meaning |
|---|---|
| `REQUIRE_OWNER_APPROVAL` | No `approvalToken` was submitted. Sign the quote and retry. |
| `DENY_APPROVAL_UNTRUSTED_ISSUER` | Signed with a key other than the configured one. Compare it with the `pubkey` output. |
| `DENY_APPROVAL_BAD_SIGNATURE` | The approval JSON was changed or truncated. |
| `DENY_APPROVAL_PAYLOAD_MISMATCH`, `DENY_APPROVAL_RECIPIENT_MISMATCH` | The approval belongs to a different quote or recipient. |
| `DENY_APPROVAL_REPLAYED`, `QUOTE_ALREADY_USED` | Already used. Request a new quote. |
| `QUOTE_EXPIRED`, `DENY_APPROVAL_EXPIRED` | Too late. Request a new quote or raise the TTL. |
| `DENY_APPROVAL_NOT_YET_VALID` | The signer's clock is ahead of the server's. Synchronize both. |
| `DENY_PER_TX_LIMIT`, `DENY_PER_PERIOD_LIMIT` | Over a spending limit; approval does not override it. |
