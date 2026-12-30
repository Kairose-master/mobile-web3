/**
 * From the repository root:  pnpm exec tsx examples/ios/server/run.ts
 *
 * Starts Anvil, deploys and funds the pool, and serves both iOS apps on
 * http://127.0.0.1:8788. Local demo only: public test keys and no real funds.
 */
import type { ChildProcess } from "node:child_process";
import { startChain } from "./chain.js";
import { createGlue, type Glue } from "./glue.js";

const HOST = "127.0.0.1";
const port = Number(process.env.GLUE_PORT ?? 8788);

let anvil: ChildProcess | undefined;
let glue: Glue | undefined;

process.on("exit", () => anvil?.kill("SIGTERM"));

let stopping = false;
function stop(code: number): void {
  if (stopping) return;
  stopping = true;
  glue?.close();
  console.log("[demo] stopped");
  process.exit(code);
}
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => stop(0));

try {
  const chain = await startChain((child) => {
    anvil = child;
  });
  anvil?.once("exit", () => {
    if (stopping) return;
    console.error("[chain] anvil stopped unexpectedly");
    stop(1);
  });
  glue = await createGlue(chain, { meshkit: process.env.MW3_MESHKIT === "1" });
  const { server, partnerUrl } = glue;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, HOST, resolve);
  });
  console.log(`[demo] partner server ${partnerUrl}`);
  console.log(`[demo] ready at http://${HOST}:${port} (Ctrl+C to stop)`);
} catch (error) {
  console.error(`[demo] startup failed: ${error instanceof Error ? error.message : String(error)}`);
  stop(1);
}
