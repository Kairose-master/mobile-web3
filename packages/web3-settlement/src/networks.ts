/**
 * Public Maroo testnet values after the 2026-12-30 reset. A later reset can change them, so check:
 *   https://docs.maroo.io/en/resources/network/testnet-access
 *   https://docs.maroo.io/en/resources/contracts/deployed-contracts
 */
export const MAROO_TESTNET = {
  name: "maroo-testnet",
  chainId: 4100101,
  cosmosChainId: "maroo-testnet-2",
  rpcUrl: "https://rpc-testnet.maroo.io",
  explorerUrl: "https://explorer-testnet.maroo.io",
  explorerApiUrl: "https://explorer-testnet.maroo.io/blockscout/api/v2",
  /** Etherscan-style endpoint for `forge verify-contract --verifier blockscout`. */
  explorerVerifierUrl: "https://explorer-testnet.maroo.io/blockscout/api/",
  faucetUrl: "https://faucet.maroo.io",
  /** The gas coin, not an ERC-20. */
  nativeCurrency: { name: "Testnet OKRW", symbol: "tOKRW", decimals: 18 },
  precompiles: {
    okrw: "0x0410000000000000000000000000000000001000",
    pcl: "0x0410000000000000000000000000000000002000",
    agent: "0x0410000000000000000000000000000000004000",
  },
} as const;

/** Names only. Keep the values in ~/.mobile-web3/maroo-testnet.env (chmod 600), never in the repository. */
export const MAROO_TESTNET_ENV = {
  rpcUrl: "MAROO_RPC_URL",
  chainId: "MAROO_CHAIN_ID",
  conversionPoolAddress: "MAROO_CONVERSION_POOL_ADDRESS",
  deployer: { address: "MAROO_DEPLOYER_ADDRESS", privateKey: "MAROO_DEPLOYER_PRIVATE_KEY" },
  owner: { address: "MAROO_OWNER_ADDRESS", privateKey: "MAROO_OWNER_PRIVATE_KEY" },
  coordinator: { address: "MAROO_COORDINATOR_ADDRESS", privateKey: "MAROO_COORDINATOR_PRIVATE_KEY" },
} as const;
