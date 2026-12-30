# @mobile-web3/web3-settlement

Moves OKRW. Use it for either of these:

- **x402 v2 native payments.** Charge for an HTTP resource in an EVM chain's native coin, using the `exact` scheme with the `transaction-proof` transfer method. This works on its own, without the App2App packages.
- **App2App settlement.** Pay out and collect OKRW through the `OkrwConversionPool` contract or a local simulator.

On Maroo, OKRW is the native coin with 18 decimals, not an ERC-20 token. Balances come from `eth_getBalance` and transfers use native value.

## Key exports

| Export | Purpose |
| :--- | :--- |
| `createX402NodeMiddleware`, `nativePaymentRequirements` | Return HTTP 402 and serve the resource once payment settles |
| `X402NativeFacilitator` | Verifies the transfer and signature, then records the payment so it cannot be reused |
| `createX402NativeClient`, `fetchWithX402Native` | Pay a 402 response from a viem wallet |
| `SqliteConsumptionStore` | Default record of used payments. Survives restarts on one host |
| `OkrwConversionPoolClient` | viem client for the pool contract |
| `MarooViemAdapter`, `loadMarooConfigFromEnv` | Maroo reads and native transfers, configured from `MAROO_*` variables |
| `MAROO_TESTNET` | Chain ID, RPC, explorer, faucet and precompile addresses of Maroo testnet |
| `MarooLocalSimulatorAdapter` | In-memory settlement for tests and demos |

## Usage: charge for a resource

```ts
import { createServer } from "node:http";
import { createPublicClient, http } from "viem";
import { X402NativeFacilitator, createX402NodeMiddleware, nativePaymentRequirements } from "@mobile-web3/web3-settlement";

const publicClient = createPublicClient({ transport: http(process.env.RPC_URL) });
const paid = createX402NodeMiddleware({
  facilitator: new X402NativeFacilitator({ publicClient }),
  requirements: nativePaymentRequirements({
    chainId: await publicClient.getChainId(),
    payTo: process.env.PAY_TO as `0x${string}`,
    amount: 10n ** 15n, // 0.001 of the native coin
  }),
});

createServer(paid((_req, res) => { res.end("paid content"); })).listen(3000);
```

`publicClient` can point at any EVM chain. The facilitator reports `settlement_pending` until the transfer has enough confirmations; set `minConfirmations` to match the chain's finality.

Use a `payTo` address that receives payments only through this method. Used payments are stored in `~/.mobile-web3/x402-consumption.sqlite` unless you pass `storePath` or set `X402_CONSUMPTION_DB`. The store uses `node:sqlite`, which needs Node.js 22.5 or later.

## What has been tested

- The x402 flow and the pool contract run against Anvil, a local EVM.
- The pool contract is [deployed and source-verified on Maroo testnet](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF). The repository's testnet scripts settled an owner-approved outbound conversion there and confirmed that its replay is refused; see the [deployment record](../../docs/deployments/maroo-testnet.md). The x402 flow has not run there.
- The testnet was reset on 2026-12-30. `MAROO_TESTNET` holds the new values (chain ID 4100101). Another reset can change them and would erase the deployment, so check the official Maroo documentation.

## Limits

- x402 supports direct native transfers with signature binding only: no ERC-20, no `/supported` endpoint, no request-hash calculation and no store shared across hosts. See the [architecture guide](../../docs/architecture.md#5-x402-v2-native-payments).
- The pool pays out only against an owner's EIP-712 approval. Pass `getOwnerApproval` to `toOkrwPoolSettler()`; it receives the conversion ID derived from the idempotency key, the recipient, and the payout in wei. Return the owner's signed approval for that conversion and the actual chain and pool address. The coordinator's v1 approval uses a quote-derived conversion ID and is not forwarded to the pool. Without a pool approval, a new outbound payment fails with `OWNER_APPROVAL_REQUIRED`; there is no unsigned fallback.
- `OkrwConversionPoolClient.toOkrwPoolSettler()` needs a wrapper before production use. Its `getOutboundSettlementStatus` returns `{ isSettled, recipient, amount }`, while the coordinator expects `{ status, txHash }`. Without the wrapper, a failed outbound settlement stays pending instead of being resolved.

This is an independent project, not affiliated with or endorsed by Maroo.

## License

[Apache-2.0](../../LICENSE)
