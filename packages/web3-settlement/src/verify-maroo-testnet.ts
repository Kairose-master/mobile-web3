/**
 * Read-only Maroo testnet check. No keys, no transactions.
 *   MAROO_RPC_URL=... [MAROO_CHAIN_ID=...] node dist/verify-maroo-testnet.js
 * chainId is discovered from RPC when MAROO_CHAIN_ID is unset (testnet resets change it).
 */
import { createPublicClient, http } from "viem";
import { createLocalSimMarooConfig, IAGENT_PRECOMPILE_DEFAULT, IOKRW_PRECOMPILE_DEFAULT, type MarooSettlementConfig } from "./config.js";
import { MarooViemAdapter } from "./maroo-viem-adapter.js";
import { MAROO_TESTNET } from "./networks.js";

export async function verifyMarooTestnet(env: Record<string, string | undefined> = process.env) {
  const rpcUrl = env.MAROO_RPC_URL?.trim() || MAROO_TESTNET.rpcUrl;
  const chainId = env.MAROO_CHAIN_ID ? Number(env.MAROO_CHAIN_ID) : await createPublicClient({ transport: http(rpcUrl) }).getChainId();
  const pick = (k: string) => (env[k]?.trim() ? (env[k]!.trim() as `0x${string}`) : undefined);
  const base = createLocalSimMarooConfig();
  const cfg: MarooSettlementConfig = {
    ...base, networkName: "maroo-testnet", chainId, rpcUrl,
    okrwAddress: pick("MAROO_OKRW_ADDRESS") ?? IOKRW_PRECOMPILE_DEFAULT,
    pclAddress: pick("MAROO_PCL_ADDRESS") ?? MAROO_TESTNET.precompiles.pcl,
    agentPrecompileAddress: pick("MAROO_AGENT_PRECOMPILE_ADDRESS") ?? IAGENT_PRECOMPILE_DEFAULT,
    identityRegistryAddress: pick("MAROO_IDENTITY_REGISTRY_ADDRESS") ?? base.identityRegistryAddress,
    reputationRegistryAddress: pick("MAROO_REPUTATION_REGISTRY_ADDRESS") ?? base.reputationRegistryAddress,
    nativeSymbol: env.MAROO_NATIVE_SYMBOL?.trim() || "tOKRW",
  };
  return new MarooViemAdapter(cfg).verifyTestnetReadOnly();
}

const isMain = typeof process !== "undefined" && process.argv[1] && import.meta.url.endsWith(process.argv[1].split("/").pop()!);
if (isMain) {
  verifyMarooTestnet()
    .then((r) => console.log(JSON.stringify(r, (_k, v) => (typeof v === "bigint" ? v.toString() : v), 2)))
    .catch((e) => { console.error("verify failed:", (e as Error).message); process.exit(1); });
}
