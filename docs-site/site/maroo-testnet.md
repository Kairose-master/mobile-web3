# Maroo testnet

::: warning Testnet only
These are the settings recorded after the 2026-12-30 reset, not a live status check. Another reset could erase the deployment. This independent, unaudited prototype is not affiliated with Maroo. Do not use real funds.
:::

| Field | Recorded value |
| --- | --- |
| EVM chain ID | `4100101` (`0x3e9005`) |
| Cosmos chain ID | `maroo-testnet-2` |
| RPC | <https://rpc-testnet.maroo.io> |
| Explorer | <https://explorer-testnet.maroo.io> |
| Faucet | <https://faucet.maroo.io> (wallet connection and reCAPTCHA) |
| Native coin | tOKRW, 18 decimals, not ERC-20 |
| Current default pool | [0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF) |
| Retired pool | [0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732) |

## Which results apply to which pool?

The current `OkrwConversionPool` was deployed and source-verified on December 30, 2026. The [deployment record](https://github.com/Kairose-master/mobile-web3/blob/main/docs/deployments/maroo-testnet.md) reports one owner-approved settlement and one replay reverted with `NonceAlreadyUsed`. The old pool has an unsigned `settle` entry point. It remains on-chain but is retired from this repository: do not use or fund it. The recorded iOS app-to-app settlement, level 1 conformance run, and MeshKit runs used the **old** pool, not the current one.

## Read-only network check

From the repository root after installing dependencies:

```bash
npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts
```

This queries the network without keys and sends no transactions. It is not a test of the deployed pool's settlement path. Earlier read-only results from chain `450815` do not apply to `4100101`.

## Keep read-only and signing workflows separate

Testnet transaction scripts load keys from `~/.mobile-web3/maroo-testnet.env`, outside the repository. Never commit or share it. Deployment and settlement commands can spend testnet funds. The testnet partner server supports outbound only and no reversals.

`pnpm demo:ios` always uses local Anvil. The LLM agent server defaults to Maroo testnet; use `--network anvil` to select local Anvil. Signing for Maroo requires an MW3 Wallet build configured with `MW3_WALLET_NETWORK=maroo`; see the [iOS testnet instructions](https://github.com/Kairose-master/mobile-web3/blob/main/examples/ios/README.md#run-on-maroo-testnet).
