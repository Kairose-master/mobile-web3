#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { MCP_CLI_USAGE, resolveMcpCliConfig } from "./config.js";
import { createLocalSimulationRuntime } from "./runtime.js";
import { createMobileWeb3McpServer } from "./server.js";

/**
 * Stdio entrypoint for MCP hosts (Claude Desktop, Cursor, ...). Local simulation only: fictional apps, no real funds.
 * This process only holds the owner's address; approvals are signed out of band with mobile-web3-owner-signer.
 * stdout carries the MCP protocol, so all diagnostics go to stderr.
 */
async function main(): Promise<void> {
  const cfg = resolveMcpCliConfig(process.argv.slice(2), process.env);
  if (cfg.help) { process.stderr.write(MCP_CLI_USAGE); return; }
  if (!cfg.ownerAddress) {
    process.stderr.write(
      "WARNING: no owner address configured. Quotes work, but every conversion will be refused.\n" +
      "         Run `mobile-web3-owner-signer keygen --out <keyfile>` and pass the printed address with --owner-address.\n");
  }
  const rt = createLocalSimulationRuntime({ ownerAddress: cfg.ownerAddress, quoteTtlSec: cfg.quoteTtlSec });
  const server = createMobileWeb3McpServer({ coordinator: rt.coordinator, apps: rt.apps });
  await server.connect(new StdioServerTransport());
  process.stderr.write(`mobile-web3 MCP server running on stdio (local simulation, fictional apps; quote TTL ${cfg.quoteTtlSec}s)\n`);
}

main().catch((e) => { process.stderr.write(`fatal: ${(e as Error).message ?? e}\n`); process.exit(1); });
