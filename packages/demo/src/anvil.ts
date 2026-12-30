/** Local Anvil helpers shared by the x402 demo and the web server. Local dev chain only. */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { createPublicClient, defineChain, http, type Chain, type HttpTransport, type PublicClient } from "viem";

export const ANVIL_CHAIN_ID = 31337;

export const ANVIL_INSTALL_HELP = [
  "Anvil was not found (looked for ~/.foundry/bin/anvil and `anvil` on PATH).",
  "",
  "Install Foundry, then run this demo again:",
  "  curl -L https://foundry.paradigm.xyz | bash",
  "  foundryup",
  "",
  "Or point the demo at an Anvil that is already running:",
  "  ANVIL_RPC_URL=http://127.0.0.1:8545 pnpm --filter @mobile-web3/demo demo:x402-anvil",
  "",
  "The main demo needs no Foundry: pnpm demo",
].join("\n");

export class AnvilNotFoundError extends Error {
  constructor() { super(ANVIL_INSTALL_HELP); this.name = "AnvilNotFoundError"; }
}

/** First Anvil binary that actually runs, or undefined. */
export function findAnvil(): string | undefined {
  return [join(homedir(), ".foundry", "bin", "anvil"), "anvil"]
    .find((bin) => spawnSync(bin, ["--version"], { stdio: "ignore" }).status === 0);
}

const anvilChain = (rpcUrl: string): Chain => defineChain({
  id: ANVIL_CHAIN_ID, name: "anvil",
  nativeCurrency: { name: "Local OKRW", symbol: "OKRW", decimals: 18 },
  rpcUrls: { default: { http: [rpcUrl] } },
});

/**
 * Connects to an RPC and insists on chain id 31337. The demos use public dev keys and a burn address,
 * so they must never be pointed at a chain where the native coin could have value.
 */
export async function connectAnvil(rpcUrl: string): Promise<{ chain: Chain; publicClient: PublicClient<HttpTransport, Chain> }> {
  const chain = anvilChain(rpcUrl);
  const publicClient = createPublicClient({ chain, transport: http(rpcUrl, { retryCount: 0, timeout: 5_000 }), pollingInterval: 100 });
  let id: number;
  try { id = await publicClient.getChainId(); } catch { throw new Error(`Cannot reach the Anvil RPC at ${rpcUrl}. Is Anvil running?`); }
  if (id !== ANVIL_CHAIN_ID) throw new Error(`Refusing RPC with chain id ${id}: this demo only runs on a local Anvil chain (${ANVIL_CHAIN_ID}).`);
  return { chain, publicClient };
}

const freePort = () => new Promise<number>((resolve, reject) => {
  const s = createServer();
  s.on("error", reject);
  s.listen(0, "127.0.0.1", () => { const { port } = s.address() as { port: number }; s.close(() => resolve(port)); });
});

export interface AnvilHandle { rpcUrl: string; stop(): Promise<void> }

async function stopChild(child: ChildProcess): Promise<void> {
  if (child.exitCode !== null || child.signalCode !== null || child.pid === undefined) return;
  await new Promise<void>((resolve) => {
    const force = setTimeout(() => child.kill("SIGKILL"), 2_000);
    child.once("exit", () => { clearTimeout(force); resolve(); });
    child.kill("SIGTERM");
  });
}

/** Spawns Anvil on a free localhost port and waits until it answers. Throws AnvilNotFoundError if it is missing. */
export async function startAnvil(): Promise<AnvilHandle> {
  const bin = findAnvil();
  if (!bin) throw new AnvilNotFoundError();
  const port = await freePort();
  const rpcUrl = `http://127.0.0.1:${port}`;
  const child = spawn(bin, ["--host", "127.0.0.1", "--port", String(port), "--chain-id", String(ANVIL_CHAIN_ID), "--silent"], { stdio: "ignore" });
  let spawnError: Error | undefined;
  child.once("error", (e) => { spawnError = e; });
  // Last resort if the process exits without reaching stop().
  const killOnExit = () => { child.kill("SIGKILL"); };
  process.once("exit", killOnExit);
  const stop = async () => { await stopChild(child); process.off("exit", killOnExit); };
  for (let i = 0; i < 100; i++) {
    if (spawnError || child.exitCode !== null || child.signalCode !== null) break;
    try { await connectAnvil(rpcUrl); return { rpcUrl, stop }; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  await stop();
  throw new Error(`Anvil did not start${spawnError ? `: ${spawnError.message}` : ""}`);
}
