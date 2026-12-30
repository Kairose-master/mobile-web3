import type { MarooNetworkConfig } from "@mobile-web3/shared";
import { MAROO_TESTNET } from "./networks.js";

export const TESTNET_RESET_NOTICE =
  "Maroo testnet was reset on 2026-12-30 14:00-16:00 KST. The chain ID is now 4100101 and the precompile/contract addresses changed; " +
  "earlier values no longer work. MAROO_TESTNET holds the current values. Another reset can change them again: set MAROO_CHAIN_ID, MAROO_RPC_URL, MAROO_OKRW_ADDRESS, MAROO_PCL_ADDRESS, " +
  "MAROO_IDENTITY_REGISTRY_ADDRESS, MAROO_REPUTATION_REGISTRY_ADDRESS, MAROO_CONVERSION_POOL_ADDRESS (optional MAROO_AGENT_PRECOMPILE_ADDRESS, MAROO_NATIVE_SYMBOL) from current official docs. " +
  "This is an independent open-source testnet prototype, not affiliated with or endorsed by Maroo.";

/** OKRW is Maroo's NATIVE coin / gas token (tOKRW on testnet, OKRW on mainnet): 18 decimals. */
export const OKRW_DECIMALS = 18;
export const ONE_OKRW_WEI = 10n ** 18n;
/** Well-known IOkrw precompile on Maroo (getParams()/authorized mint() only). Reference only; always load from env. */
export const IOKRW_PRECOMPILE_DEFAULT = MAROO_TESTNET.precompiles.okrw;
/** Well-known IAgent precompile (getParams() -> ERC-8004 registry addresses). Reference only; always load from env. */
export const IAGENT_PRECOMPILE_DEFAULT = MAROO_TESTNET.precompiles.agent;

/**
 * Runtime Maroo settlement config. Every address / chainId / rpcUrl comes from env or caller input.
 *
 * NOTE: `okrwAddress` is the IOkrw PRECOMPILE (0x0410...1000 on Maroo testnet), NOT an ERC-20 token contract.
 * OKRW balances/transfers use native value (eth_getBalance / msg.value), never balanceOf/transfer.
 */
export interface MarooSettlementConfig extends MarooNetworkConfig {
  conversionPoolAddress?: `0x${string}`;
  /** IAgent precompile used to discover ERC-8004 registries (MAROO_AGENT_PRECOMPILE_ADDRESS). */
  agentPrecompileAddress?: `0x${string}`;
  /** Native coin symbol (MAROO_NATIVE_SYMBOL); defaults to "tOKRW" on testnet. */
  nativeSymbol?: string;
}

const ADDR = /^0x[0-9a-fA-F]{40}$/;
type Env = Record<string, string | undefined>;

function req(env: Env, key: string): string {
  const v = env[key];
  if (!v || !v.trim()) throw new Error(`Missing required env var ${key}. ${TESTNET_RESET_NOTICE}`);
  return v.trim();
}

export function loadMarooConfigFromEnv(env: Env = process.env): MarooSettlementConfig {
  const cfg: MarooSettlementConfig = {
    networkName: env.MAROO_NETWORK_NAME?.trim() || "maroo-testnet",
    chainId: Number(req(env, "MAROO_CHAIN_ID")),
    rpcUrl: req(env, "MAROO_RPC_URL"),
    okrwAddress: req(env, "MAROO_OKRW_ADDRESS") as `0x${string}`,
    pclAddress: req(env, "MAROO_PCL_ADDRESS") as `0x${string}`,
    identityRegistryAddress: req(env, "MAROO_IDENTITY_REGISTRY_ADDRESS") as `0x${string}`,
    reputationRegistryAddress: req(env, "MAROO_REPUTATION_REGISTRY_ADDRESS") as `0x${string}`,
    testnetResetNotice: TESTNET_RESET_NOTICE,
  };
  if (env.MAROO_CONVERSION_POOL_ADDRESS?.trim()) cfg.conversionPoolAddress = env.MAROO_CONVERSION_POOL_ADDRESS.trim() as `0x${string}`;
  if (env.MAROO_AGENT_PRECOMPILE_ADDRESS?.trim()) cfg.agentPrecompileAddress = env.MAROO_AGENT_PRECOMPILE_ADDRESS.trim() as `0x${string}`;
  if (env.MAROO_NATIVE_SYMBOL?.trim()) cfg.nativeSymbol = env.MAROO_NATIVE_SYMBOL.trim();
  if (env.MAROO_ESCROW_ADDRESS?.trim()) cfg.escrowAddress = env.MAROO_ESCROW_ADDRESS.trim() as `0x${string}`;
  return validateMarooConfig(cfg);
}

/** Purely local simulation config; placeholder addresses are derived, never real network addresses. */
export function createLocalSimMarooConfig(overrides: Partial<MarooSettlementConfig> = {}): MarooSettlementConfig {
  const fake = (n: number) => (`0x${n.toString(16).padStart(40, "0")}`) as `0x${string}`;
  return validateMarooConfig({
    networkName: "maroo-local-simulation",
    chainId: 31337,
    rpcUrl: "http://127.0.0.1:8545",
    okrwAddress: fake(0xa1),
    pclAddress: fake(0xa2),
    identityRegistryAddress: fake(0xa3),
    reputationRegistryAddress: fake(0xa4),
    conversionPoolAddress: fake(0xa5),
    escrowAddress: fake(0xa6),
    testnetResetNotice: TESTNET_RESET_NOTICE,
    ...overrides,
  });
}

export function validateMarooConfig<T extends MarooNetworkConfig & { conversionPoolAddress?: `0x${string}`; agentPrecompileAddress?: `0x${string}` }>(config: T): T {
  if (!Number.isInteger(config.chainId) || config.chainId <= 0) throw new Error(`Invalid chainId: ${config.chainId}`);
  try { new URL(config.rpcUrl); } catch { throw new Error(`Invalid rpcUrl: ${config.rpcUrl}`); }
  const fields = ["okrwAddress", "pclAddress", "identityRegistryAddress", "reputationRegistryAddress", "escrowAddress", "conversionPoolAddress", "agentPrecompileAddress"] as const;
  for (const f of fields) {
    const v = (config as Record<string, unknown>)[f];
    if (v === undefined && (f === "escrowAddress" || f === "conversionPoolAddress" || f === "agentPrecompileAddress")) continue;
    if (typeof v !== "string" || !ADDR.test(v)) throw new Error(`Invalid address for ${f}: ${String(v)}`);
  }
  return { ...config, testnetResetNotice: config.testnetResetNotice ?? TESTNET_RESET_NOTICE };
}
