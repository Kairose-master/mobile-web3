/**
 * CLI entry point for the Mobile-Web3 real LLM Agent server.
 * Usage:
 *   pnpm demo:llm-agent [--network maroo|anvil] [--port 8788] [--model qwen2.5:3b] [--base-url http://127.0.0.1:11434/v1]
 */
import { parseArgs } from "node:util";
import { connectAgentChain, type NetworkKind } from "./chain.js";
import { startAgentServer } from "./server.js";

const { values } = parseArgs({
  args: process.argv.slice(2).filter((arg) => arg !== "--"),
  options: {
    network: { type: "string", default: process.env.MW3_NETWORK ?? "maroo" },
    port: { type: "string", default: process.env.MW3_PORT ?? "8788" },
    model: { type: "string", default: process.env.LLM_MODEL ?? "qwen2.5:3b" },
    "base-url": { type: "string", default: process.env.LLM_BASE_URL ?? "http://127.0.0.1:11434/v1" },
    "max-points": { type: "string", default: process.env.MW3_MAX_POINTS ?? "5000" },
    "rpc-url": { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
});

if (values.help) {
  console.log(
    "Usage: pnpm demo:llm-agent [--network maroo|anvil] [--port 8788] [--model qwen2.5:3b] [--base-url http://127.0.0.1:11434/v1] [--max-points 5000]",
  );
  process.exit(0);
}

const network = values.network === "anvil" ? ("anvil" as NetworkKind) : ("maroo" as NetworkKind);
const port = Number(values.port);
const maxSingleConversionPoints = Number(values["max-points"]);

const chain = await connectAgentChain(network, values["rpc-url"]);
const handle = await startAgentServer({
  chain,
  port,
  llm: {
    baseUrl: values["base-url"],
    model: values.model,
    apiKey: process.env.LLM_API_KEY,
    maxSingleConversionPoints,
  },
});

console.log(`[llm-agent] listening on ${handle.baseUrl}`);
console.log(`[llm-agent] network=${chain.networkLabel} contract=${chain.contract}`);
console.log(`[llm-agent] model=${values.model} endpoint=${values["base-url"]} maxPoints=${maxSingleConversionPoints}`);

const stop = async () => {
  await handle.close();
  process.exit(0);
};
process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());
