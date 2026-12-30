# Maroo testnet deployment record

> **Status: Maroo testnet only, unaudited, independent prototype, not affiliated with Maroo.**
>
> **Deployment: complete.** `OkrwConversionPool` was deployed on 2026-12-30 at [`0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732), and its source is verified on the explorer. A future testnet reset would erase this deployment.

The end-to-end run and the level 1 conformance run below both settled on this contract. The maintainer also confirmed a [settlement between two iOS apps](#ios-app-to-app-settlement) on it.

`pnpm demo:ios` always uses local Anvil and has no network option. `pnpm demo:llm-agent`, the server for the LLM agent iOS app, uses Maroo testnet by default. See [Run on Maroo testnet](../../examples/ios/README.md#run-on-maroo-testnet).

> **The deployed contract is older than the current source.** It was built from commit `542511d` and still has `settle(bytes32,address,uint256)`, which lets the coordinator pay without an owner signature. The current source removes that function. The settlements recorded below used `settleOutboundWithOwnerApproval`, whose interface has not changed.

## Network

Values after the testnet reset of 2026-12-30.

| Field | Value |
| :--- | :--- |
| EVM chain ID | `4100101` (`0x3e9005`) |
| Cosmos chain ID | `maroo-testnet-2` |
| RPC | <https://rpc-testnet.maroo.io> |
| Explorer | <https://explorer-testnet.maroo.io> |
| Faucet | <https://faucet.maroo.io>: connect a wallet, complete Google reCAPTCHA, receive 5,000 tOKRW per request |
| Native coin | tOKRW, 18 decimals, not an ERC-20 token |
| `IOkrw` precompile | `0x0410000000000000000000000000000000001000` |
| `IAgent` precompile | `0x0410000000000000000000000000000000004000` |

Sources: [Maroo testnet access](https://docs.maroo.io/en/resources/network/testnet-access) and [Maroo deployed contracts](https://docs.maroo.io/en/resources/contracts/deployed-contracts). On 2026-12-30, `eth_chainId` on the public RPC returned `0x3e9005`, and the [Maroo REST node info](https://api-testnet.maroo.io/cosmos/base/tendermint/v1beta1/node_info) reported `maroo-testnet-2`.

### Values that no longer apply

| Field | Before the reset | Now |
| :--- | :--- | :--- |
| EVM chain ID | `450815` | `4100101` |
| `IOkrw` precompile | `0x1000000000000000000000000000000000000001` | `0x0410000000000000000000000000000000001000` |
| `IAgent` precompile | `0x100000000000000000000000000000000000000A` | `0x0410000000000000000000000000000000004000` |

## Scripts and keys

The scripts are in `scripts/maroo-testnet/`:

```bash
pnpm build
pnpm maroo:deploy --dry-run    # check the chain and estimate costs; sends nothing
pnpm maroo:deploy --verify     # deploy, fund and verify the source
pnpm maroo:e2e                 # end-to-end run
pnpm maroo:partner --conformance --level 1
```

Every command except `pnpm build` and the dry run can send testnet transactions. Rerunning the deploy command completes missing steps and does not deploy again unless `--new` is set. The deployer account needs tOKRW for gas; the faucet requires a person to connect a wallet and complete a reCAPTCHA.

The scripts load keys from `~/.mobile-web3/maroo-testnet.env`, a file outside the repository. Never commit that file or paste a private key into this record. Use keys created only for this testnet.

## Deployment

**Status: complete.** Deployed with `forge` through `pnpm maroo:deploy`.

| Field | Value |
| :--- | :--- |
| Contract | [`OkrwConversionPool`](../../contracts/src/OkrwConversionPool.sol) |
| Contract address | [`0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732) |
| Deployment transaction | [`0x2ed063819aff3c0dd11685bbcb2ab2b8c52b714dcd26d4adfd16114a22e1db53`](https://explorer-testnet.maroo.io/tx/0x2ed063819aff3c0dd11685bbcb2ab2b8c52b714dcd26d4adfd16114a22e1db53) |
| Block and time | `16479`, 2026-12-30 19:41:04 KST |
| Source commit | `542511d1bdcd1cc94830f3a3ae2eaf1cbef49707` |
| Deployer and issuer (same address) | [`0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb`](https://explorer-testnet.maroo.io/address/0xfc1BB6F2B89EBDE013507c2f0C9c0465c67D1Deb) |
| Coordinator | [`0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90`](https://explorer-testnet.maroo.io/address/0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90) |
| `maxPerTx` | 100 tOKRW |
| Pool funding | 20 tOKRW, block `16482`: [`0x87653c9064ddd43887dbc884fcad049064aef22cc1092a8350b27b7faeecdd56`](https://explorer-testnet.maroo.io/tx/0x87653c9064ddd43887dbc884fcad049064aef22cc1092a8350b27b7faeecdd56) |
| Coordinator gas funding | 40 tOKRW, block `16484`: [`0x9ffc978d4eebdfd763a878857dcccd3cd3e7a91c78cd7176fe4cd00905d6a232`](https://explorer-testnet.maroo.io/tx/0x9ffc978d4eebdfd763a878857dcccd3cd3e7a91c78cd7176fe4cd00905d6a232) |
| Explorer source verification | Fully verified (`is_verified` and `is_fully_verified` are `true`), Solidity v0.8.24, 2026-12-30 19:41:18 KST |

RPC receipts confirm that every transaction in this record succeeded, except the replay in the end-to-end run, which was mined and reverted as intended.

## End-to-end run

**Status: passed.** Run on 2026-12-30 with `pnpm maroo:e2e` from the same commit, `542511d`. The owner is [`0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA`](https://explorer-testnet.maroo.io/address/0x798bF906504Bb04a887af83D6a58Ac9A59FB4DDA).

| Step | Result | Evidence |
| :--- | :--- | :--- |
| 1. Rejection | The owner did not sign. Submitting the request without an approval was refused with HTTP 400 `MW3_INVALID_SCHEMA`. Balances did not change and there was no settlement transaction | Conversion `0x5015db636f7299f91a484d546ae369ea31dd6d6631d1dbfc68efea5f03ffe0f1`, quote hash `0x6fa19c5bcd69428da2cfdeb00bc28c4b3f3db344cec0c7989737f1a40b98e0ac` |
| 2. Quote | The partner server returned a quote for an outbound conversion of 200 points to 2 tOKRW | Quote hash `0x92f4974a5dd00c9b444bd2a01f064146d8aac145d5d98e7c45874896f6e258d3` |
| 3. Owner EIP-712 signature | The owner signed an `OwnerApproval` for that quote, bound to chain ID `4100101` and the contract address | Conversion `0x5fbdabdf295707fecb1b717f25d9a65b79b9c880e478f85d5bc8104565b665b3`, approval digest `0x100d26255af6dc009b2fde19e40d65e4af84de16bd8f595d1aa962fc2f2e11d3` |
| 4. `settleOutboundWithOwnerApproval` | The coordinator submitted the approval, the owner received 2 tOKRW, and `OwnerApprovalSettled` was emitted | Block `16497`: [`0xdf6fcbaec7117c513756cbdafca1351d3353d9c80e4c111f9c8746e85ea21726`](https://explorer-testnet.maroo.io/tx/0xdf6fcbaec7117c513756cbdafca1351d3353d9c80e4c111f9c8746e85ea21726) |
| 5. Replay refused | The same approval was submitted again. The transaction was mined and reverted, and no tOKRW left the pool | Block `16500`: [`0x858a040f3c30f07e04488c5ca7126ac2f19c35c1653b10f36340a3aab96db697`](https://explorer-testnet.maroo.io/tx/0x858a040f3c30f07e04488c5ca7126ac2f19c35c1653b10f36340a3aab96db697) |

The replay's revert reason, `NonceAlreadyUsed`, was read by repeating the call with `eth_call`. The receipt itself shows only that the transaction reverted.

| Balance | Before | After settlement | After replay |
| :--- | :--- | :--- | :--- |
| Owner | 0 tOKRW | 2 tOKRW | 2 tOKRW |
| Pool | 20 tOKRW | 18 tOKRW | 18 tOKRW |
| Coordinator (pays gas) | 40 tOKRW | 37.838641 tOKRW | 36.487795 tOKRW |
| Owner points | 1000000 | 999800 | 999800 |

## iOS app-to-app settlement

**Status: confirmed by the maintainer.** On 2026-12-30 a conversion between two iOS apps settled on this contract. The apps' part is the maintainer's report; the transaction data below was read from the explorer and the public RPC.

| Field | Value |
| :--- | :--- |
| Transaction | [`0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d) |
| Block and time | `22394`, 2026-12-30 21:20:54 KST |
| Function and result | `settleOutboundWithOwnerApproval`, succeeded, emitted `Settled` and `OwnerApprovalSettled` |
| Conversion | 40 points to 2 tOKRW, `0xacf116ddcd5d25e200578c9c03266f83d89433079c52d798795be4ba1b378134` |
| Owner and recipient | [`0xf69b1c44da63d05DDA2896CDF32291f42Cc6f5Fe`](https://explorer-testnet.maroo.io/address/0xf69b1c44da63d05DDA2896CDF32291f42Cc6f5Fe) |
| Submitted by | The coordinator, `0x05bE162ADfd58AA120A8ec525807a2a340e3Cb90` |

The transaction does not show which app or wallet build produced the signature. The MW3 Wallet source in this repository signs only for chain `31337`, so [repeating this run needs a wallet build that accepts chain `4100101`](../../examples/ios/README.md#run-on-maroo-testnet).

## Conformance run

**Status: level 1 passed.** This run checked a partner server that settles on Maroo testnet, chain ID `4100101`:

```bash
pnpm maroo:partner --conformance --level 1
```

| Field | Value |
| :--- | :--- |
| Date | 2026-12-30 |
| Source commit | `542511d` |
| Partner ID | `maroo-testnet-partner` |
| Result | 19 passed, 0 failed, 7 skipped |

All 7 skipped checks are level 2, which was not selected:

- `mandate.within-limit`
- `mandate.invalid-signature`
- `mandate.over-limit`
- `mandate.revoked`
- `webhook.signed`
- `state.cancel-after-settled`
- `state.reverse`

The testnet partner server does not support inbound conversions or reversals.

The run settled 4 conversions on chain:

| Block | Transaction |
| :--- | :--- |
| `16510` | [`0x7c3214b54595cebef143b0c6213a9f9070878a2dce5c82451b0b8ac0d3ef9e45`](https://explorer-testnet.maroo.io/tx/0x7c3214b54595cebef143b0c6213a9f9070878a2dce5c82451b0b8ac0d3ef9e45) |
| `16514` | [`0xc58303eb7c8822705389c53f59374bc3c0459cc6e532eedb9a6c29e80720d94b`](https://explorer-testnet.maroo.io/tx/0xc58303eb7c8822705389c53f59374bc3c0459cc6e532eedb9a6c29e80720d94b) |
| `16517` | [`0xbf09603593448559cf85464c1aa146ccd47be3900254051924546bb3a0bf7db8`](https://explorer-testnet.maroo.io/tx/0xbf09603593448559cf85464c1aa146ccd47be3900254051924546bb3a0bf7db8) |
| `16519` | [`0xdb9923866fcd7e3b18e25c06501618937937bc83855a0f204a1433d36252183d`](https://explorer-testnet.maroo.io/tx/0xdb9923866fcd7e3b18e25c06501618937937bc83855a0f204a1433d36252183d) |

The conformance test user is linked to a public Anvil test key and received a small amount of testnet-only tOKRW. Anyone can spend it, so never send anything of value to that address.

Passing the conformance suite is not a security audit.

### Separate local check

`pnpm conformance --self-test` runs the suite against its built-in simulated reference server. It does not use Maroo testnet. The result was 26 passed, 0 failed, 0 skipped, which covers levels 1 and 2 locally only.
