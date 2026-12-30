import { createPublicClient, createWalletClient, defineChain, http, parseAbi, type Account, type Chain } from "viem";
import { marooPublicActions, marooWalletActions, policy, resolveIdentityRegistry, resolveReputationRegistry } from "@maroo-chain/viem";
import type { PclSpendingPolicy } from "@mobile-web3/shared";
import { OKRW_DECIMALS, validateMarooConfig, type MarooSettlementConfig } from "./config.js";

type Addr = `0x${string}`;

/** Builds a viem Chain purely from runtime config (no hardcoded chain id / RPC). Native coin = OKRW, 18 decimals. */
export function marooChainFromConfig(config: MarooSettlementConfig): Chain {
  return defineChain({
    id: config.chainId,
    name: config.networkName,
    nativeCurrency: { name: "Testnet OKRW", symbol: config.nativeSymbol ?? "tOKRW", decimals: OKRW_DECIMALS },
    rpcUrls: { default: { http: [config.rpcUrl] } },
    testnet: true,
  });
}

/** Builds a PCL periodic volume policy for OKRW using the configured IOkrw precompile address as the asset key. */
export function buildOkrwSpendingPolicy(config: MarooSettlementConfig, p: PclSpendingPolicy) {
  return policy.and(
    policy.volume({ limits: [{ token: config.okrwAddress, maxLimit: p.maxPerTxOkrwMinor }] }),
    policy.periodicVolume({ limits: [{ token: config.okrwAddress, maxAmount: p.maxPerPeriodOkrwMinor, resetPeriodSeconds: BigInt(p.periodSeconds) }] }),
  );
}

export interface RegistryCheck { address: Addr | null; source: "iagent" | "config" | "none"; hasCode: boolean; error?: string }
export interface TestnetReadOnlyReport {
  rpcUrl: string;
  configuredChainId: number;
  chainId: number;
  chainIdMatches: boolean;
  blockNumber: bigint;
  probeAddress: Addr;
  probeBalanceWei: bigint;
  identityRegistry: RegistryCheck;
  reputationRegistry: RegistryCheck;
}

const IAGENT_ABI = parseAbi(["function getParams() view returns ((address identityRegistry, address reputationRegistry))"]);
const DEAD: Addr = "0x000000000000000000000000000000000000dEaD";

export class MarooViemAdapter {
  readonly mode = "maroo-viem-rpc" as const;
  readonly config: MarooSettlementConfig;
  readonly chain: Chain;
  readonly publicClient;
  readonly walletClient;

  constructor(config: MarooSettlementConfig, account?: Account) {
    this.config = validateMarooConfig(config);
    this.chain = marooChainFromConfig(this.config);
    this.publicClient = createPublicClient({ chain: this.chain, transport: http(this.config.rpcUrl) }).extend(marooPublicActions());
    this.walletClient = account
      ? createWalletClient({ account, chain: this.chain, transport: http(this.config.rpcUrl) }).extend(marooWalletActions())
      : undefined;
  }

  /** Native OKRW balance in wei (eth_getBalance). OKRW is not an ERC-20 on Maroo. */
  async getOkrwBalance(address: Addr): Promise<bigint> {
    return this.publicClient.getBalance({ address });
  }

  /** Sends native OKRW (value transfer). */
  async transferOkrw(to: Addr, amountWei: bigint): Promise<{ txHash: Addr }> {
    if (!this.walletClient) throw new Error("MarooViemAdapter: no account configured");
    if (amountWei <= 0n) throw new Error("amount must be positive");
    const txHash = await this.walletClient.sendTransaction({ to, value: amountWei, chain: this.chain, account: this.walletClient.account! });
    return { txHash };
  }

  buildSpendingPolicy(p: PclSpendingPolicy) { return buildOkrwSpendingPolicy(this.config, p); }

  /**
   * Strictly read-only RPC sanity check: chainId, blockNumber, native balance of a burn address and
   * ERC-8004 registry discovery (IAgent precompile via @maroo-chain/viem, falling back to configured addresses) + getCode.
   * Never signs, never sends transactions, never uses keys.
   */
  async verifyTestnetReadOnly(opts: { probeAddress?: Addr } = {}): Promise<TestnetReadOnlyReport> {
    const pc = this.publicClient;
    const probeAddress = opts.probeAddress ?? DEAD;
    const [chainId, blockNumber, probeBalanceWei] = await Promise.all([
      pc.getChainId(), pc.getBlockNumber(), pc.getBalance({ address: probeAddress }),
    ]);
    const check = async (resolve: () => Promise<Addr>, configured: Addr | undefined): Promise<RegistryCheck> => {
      let address: Addr | null = null; let source: RegistryCheck["source"] = "none"; let error: string | undefined;
      try { address = await resolve(); source = "iagent"; }
      catch (e) { error = (e as Error).message.split("\n")[0]; if (configured) { address = configured; source = "config"; } }
      let hasCode = false;
      if (address) {
        try { const code = await pc.getCode({ address }); hasCode = !!code && code !== "0x"; }
        catch (e) { error = (e as Error).message.split("\n")[0]; }
      }
      return { address, source, hasCode, ...(error ? { error } : {}) };
    };
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const client = pc as any;
    // @maroo-chain/viem 0.9 calls the IAgent address from before the 2026-12-30 reset, so a configured address is read directly.
    const agent = this.config.agentPrecompileAddress;
    const readRegistry = async (key: "identityRegistry" | "reputationRegistry"): Promise<Addr> => {
      const address = (await pc.readContract({ address: agent!, abi: IAGENT_ABI, functionName: "getParams" }))[key];
      if (BigInt(address) === 0n) throw new Error(`IAgent reports no ${key}`);
      return address;
    };
    const [identityRegistry, reputationRegistry] = await Promise.all([
      check(() => (agent ? readRegistry("identityRegistry") : resolveIdentityRegistry(client)), this.config.identityRegistryAddress),
      check(() => (agent ? readRegistry("reputationRegistry") : resolveReputationRegistry(client)), this.config.reputationRegistryAddress),
    ]);
    return {
      rpcUrl: this.config.rpcUrl, configuredChainId: this.config.chainId, chainId, chainIdMatches: chainId === this.config.chainId,
      blockNumber, probeAddress, probeBalanceWei, identityRegistry, reputationRegistry,
    };
  }
}
