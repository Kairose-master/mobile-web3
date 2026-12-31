/**
 * Chain adapter for the LLM agent demo.
 * Supports Maroo Testnet (chain 4100101, deployed OkrwConversionPool) and local Anvil.
 */
import type { ChildProcess } from "node:child_process";
import type { Address, Hex } from "viem";
import type { OwnerApprovalEnvelope } from "../../packages/protocol/dist/index.js";
import { MAROO_TESTNET } from "../../packages/web3-settlement/dist/index.js";
import {
  addressOf,
  connect as connectMaroo,
  loadEnv as loadMarooEnv,
  openPool,
  poolAddress,
  signerOf,
} from "../../scripts/maroo-testnet/chain.js";
import { startChain, type Chain, type Settled } from "../ios/server/chain.js";

export type NetworkKind = "maroo" | "anvil";

export interface AgentChain extends Chain {
  network: NetworkKind;
  networkLabel: string;
  explorerBaseUrl: string | null;
  trustedOwner?: Address;
  stop?(): void;
}

const DEFAULT_MAROO_POOL: Address = "0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF";

export async function connectAgentChain(network: NetworkKind, rpcUrl?: string): Promise<AgentChain> {
  if (network === "anvil") {
    let anvilProc: ChildProcess | undefined;
    const base = await startChain((child) => {
      anvilProc = child;
    });
    return {
      ...base,
      network: "anvil",
      networkLabel: `Local Anvil · chain ${base.chainId}`,
      explorerBaseUrl: null,
      stop() {
        anvilProc?.kill();
      },
    };
  }

  const env = loadMarooEnv();
  if (rpcUrl) env.MAROO_TESTNET_RPC_URL = rpcUrl;
  const trustedOwner = addressOf(env, "owner");
  const maroo = await connectMaroo(env);
  const coordinator = signerOf(env, "coordinator").account;
  let address: Address;
  try {
    address = poolAddress(env);
  } catch {
    address = DEFAULT_MAROO_POOL;
  }
  const pool = await openPool(maroo, address, coordinator, () => signerOf(env, "deployer").account);

  return {
    network: "maroo",
    networkLabel: `Maroo Testnet · chain ${MAROO_TESTNET.chainId}`,
    explorerBaseUrl: MAROO_TESTNET.explorerUrl,
    rpcUrl: maroo.rpcUrl,
    chainId: MAROO_TESTNET.chainId,
    contract: pool.address,
    trustedOwner,
    balanceOf: (addr: Address) => maroo.client.getBalance({ address: addr.toLowerCase() as Address }),
    registerOwner: pool.registerOwner,
    async settle(approval: OwnerApprovalEnvelope): Promise<Settled> {
      const settled = await pool.settle(approval);
      return { txHash: settled.txHash, blockNumber: settled.blockNumber };
    },
    async replay(approval: OwnerApprovalEnvelope): Promise<{ txHash: Hex; error: string | null }> {
      const result = await pool.replay(approval, 500_000n);
      return { txHash: result.receipt.transactionHash, error: result.error };
    },
  };
}
