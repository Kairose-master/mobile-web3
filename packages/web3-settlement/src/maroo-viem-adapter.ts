import { createPublicClient, createWalletClient, defineChain, erc20Abi, http, type Account, type Chain } from "viem";
import { marooPublicActions, marooWalletActions, policy } from "@maroo-chain/viem";
import type { PclSpendingPolicy } from "@mobile-web3/shared";
import { validateMarooConfig, type MarooSettlementConfig } from "./config.js";

/** Builds a viem Chain purely from runtime config (no hardcoded chain id / RPC). */
export function marooChainFromConfig(config: MarooSettlementConfig): Chain {
  return defineChain({
    id: config.chainId,
    name: config.networkName,
    nativeCurrency: { name: "Maroo", symbol: "MAROO", decimals: 18 },
    rpcUrls: { default: { http: [config.rpcUrl] } },
    testnet: true,
  });
}

/** Builds a PCL periodic volume policy for OKRW using the configured token address. */
export function buildOkrwSpendingPolicy(config: MarooSettlementConfig, p: PclSpendingPolicy) {
  return policy.and(
    policy.volume({ limits: [{ token: config.okrwAddress, maxLimit: p.maxPerTxOkrwMinor }] }),
    policy.periodicVolume({ limits: [{ token: config.okrwAddress, maxAmount: p.maxPerPeriodOkrwMinor, resetPeriodSeconds: BigInt(p.periodSeconds) }] }),
  );
}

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

  async getOkrwBalance(address: `0x${string}`): Promise<bigint> {
    return this.publicClient.readContract({ address: this.config.okrwAddress, abi: erc20Abi, functionName: "balanceOf", args: [address] });
  }

  async transferOkrw(to: `0x${string}`, amountMinor: bigint): Promise<{ txHash: `0x${string}` }> {
    if (!this.walletClient) throw new Error("MarooViemAdapter: no account configured");
    const txHash = await this.walletClient.writeContract({
      address: this.config.okrwAddress, abi: erc20Abi, functionName: "transfer", args: [to, amountMinor], chain: this.chain, account: this.walletClient.account!,
    });
    return { txHash };
  }

  buildSpendingPolicy(p: PclSpendingPolicy) { return buildOkrwSpendingPolicy(this.config, p); }
}
