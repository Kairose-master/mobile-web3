import type { MarooNetworkConfig } from "@mobile-web3/shared";

export const TESTNET_RESET_NOTICE =
  "Maroo testnet resets 2026-12-30 14:00-16:00 KST with a NEW chain ID and NEW precompile/contract addresses. " +
  "Never hardcode them: set MAROO_CHAIN_ID, MAROO_RPC_URL, MAROO_OKRW_ADDRESS, MAROO_PCL_ADDRESS, " +
  "MAROO_IDENTITY_REGISTRY_ADDRESS, MAROO_REPUTATION_REGISTRY_ADDRESS, MAROO_CONVERSION_POOL_ADDRESS from current official docs. " +
  "This is an independent open-source testnet prototype, not affiliated with or endorsed by Maroo.";

export interface MarooSettlementConfig extends MarooNetworkConfig {
  conversionPoolAddress?: `0x${string}`;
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

export function validateMarooConfig<T extends MarooNetworkConfig & { conversionPoolAddress?: `0x${string}` }>(config: T): T {
  if (!Number.isInteger(config.chainId) || config.chainId <= 0) throw new Error(`Invalid chainId: ${config.chainId}`);
  try { new URL(config.rpcUrl); } catch { throw new Error(`Invalid rpcUrl: ${config.rpcUrl}`); }
  const fields = ["okrwAddress", "pclAddress", "identityRegistryAddress", "reputationRegistryAddress", "escrowAddress", "conversionPoolAddress"] as const;
  for (const f of fields) {
    const v = (config as Record<string, unknown>)[f];
    if (v === undefined && (f === "escrowAddress" || f === "conversionPoolAddress")) continue;
    if (typeof v !== "string" || !ADDR.test(v)) throw new Error(`Invalid address for ${f}: ${String(v)}`);
  }
  return { ...config, testnetResetNotice: config.testnetResetNotice ?? TESTNET_RESET_NOTICE };
}
