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
| Current default pool | [0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF) |
| Superseded pre-fix pool | [0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd) |
| Previous pool | [0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF) |
| Retired pool | [0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732) |

## Which results apply to which pool?

The current `OkrwConversionPool` was deployed from `e7e1287` (PR #17) and source-verified. It requires on-chain owner registration for each partner and supports ERC-1271 smart-wallet approvals. It keys inbound escrow by payer and conversion ID. The [deployment record](https://github.com/Kairose-master/mobile-web3/blob/main/docs/deployments/maroo-testnet.md) covers registered-owner settlement, replay and unregistered-owner rejection, inbound deposit authorization, release and refund, and a separate iOS LLM-agent settlement and replay rejection.

The superseded pre-fix pool had an owner registry and ERC-1271 support but keyed inbound escrow by conversion ID alone. The older pool accepted EOA approvals only and had no owner registry. Its December 30 and 31 script runs are separate from the later deployments. In the December 31 re-run, an owner-approved settlement succeeded in block 74632 ([`0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b`](https://explorer-testnet.maroo.io/tx/0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b)), and submitting the same approval again was reverted in block 74634 ([`0x6e44c68e9a6abd060dfec968296f23bc6276f6b6d96c137ed23f4b41e6d7085c`](https://explorer-testnet.maroo.io/tx/0x6e44c68e9a6abd060dfec968296f23bc6276f6b6d96c137ed23f4b41e6d7085c)). The script did not run the iOS apps. The retired pool has an unsigned `settle` entry point: do not use or fund it. The recorded iOS app-to-app settlement, level 1 conformance run, and MeshKit runs used the retired pool, not the current one.

## Read-only network check

From the repository root after installing dependencies:

```bash
npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts
```

This queries the network without keys and sends no transactions. It is not a test of the deployed pool's settlement path. Earlier read-only results from chain `450815` do not apply to `4100101`.

## Keep read-only and signing workflows separate

Testnet transaction scripts load keys from `~/.mobile-web3/maroo-testnet.env`, outside the repository. Never commit or share it. Deployment and settlement commands can spend testnet funds. The testnet partner server supports outbound only and no reversals.

`pnpm demo:ios` always uses local Anvil. The LLM agent server defaults to Maroo testnet; use `--network anvil` to select local Anvil. Signing for Maroo requires an MW3 Wallet build configured with `MW3_WALLET_NETWORK=maroo`; see the [iOS testnet instructions](https://github.com/Kairose-master/mobile-web3/blob/main/examples/ios/README.md#run-on-maroo-testnet).
