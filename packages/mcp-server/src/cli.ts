#!/usr/bin/env node
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createLocalSimulationRuntime } from "./runtime.js";
import { createMobileWeb3McpServer } from "./server.js";

/**
 * Stdio entrypoint for MCP hosts (Claude Desktop, Cursor, ...). Local simulation only: fictional apps, no real funds.
 * The server receives only the owner authority's PUBLIC key; approvals must be signed by the owner out of band.
 */
async function main(): Promise<void> {
  const rt = createLocalSimulationRuntime();
  const server = createMobileWeb3McpServer({ coordinator: rt.coordinator, apps: rt.apps, trustedApprovalPublicKeyPem: rt.ownerAuthority.publicKeyPem });
  await server.connect(new StdioServerTransport());
  process.stderr.write("mobile-web3 MCP server running on stdio (local simulation, fictional apps)\n");
}

main().catch((e) => { process.stderr.write(`fatal: ${(e as Error).stack ?? e}\n`); process.exit(1); });
