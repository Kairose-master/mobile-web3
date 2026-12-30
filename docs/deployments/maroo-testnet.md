# Maroo testnet deployment record

> **Status: Maroo testnet only, unaudited, independent prototype, not affiliated with Maroo.**
>
> **Deployment: pending.** `OkrwConversionPool` has not been deployed to Maroo testnet. Every `TBD_*` value below is a placeholder, not a result.

The deployer account needs tOKRW for gas. The faucet requires a person to connect a wallet and complete a reCAPTCHA, so funding is a manual step that has not been done yet.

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

## Keys

The scripts belong in `scripts/maroo-testnet/` (deploy, end-to-end run, partner server). They load keys from `~/.mobile-web3/maroo-testnet.env`, a file outside the repository. Never commit that file or paste a private key into this record. Use keys created only for this testnet.

## Deployment

**Status: pending**

| Field | Value |
| :--- | :--- |
| Contract | [`OkrwConversionPool`](../../contracts/src/OkrwConversionPool.sol) |
| Contract address | `TBD_CONTRACT_ADDRESS` |
| Contract explorer link | `TBD_CONTRACT_EXPLORER_URL` |
| Deployment transaction | `TBD_DEPLOY_TX_HASH` |
| Deployment explorer link | `TBD_DEPLOY_TX_EXPLORER_URL` |
| Block and date | `TBD_DEPLOY_BLOCK`, `TBD_DEPLOY_DATE` |
| Source commit | `TBD_COMMIT` |
| Deployer address | `TBD_DEPLOYER_ADDRESS` |
| Issuer address | `TBD_ISSUER_ADDRESS` |
| Coordinator address | `TBD_COORDINATOR_ADDRESS` |
| `maxPerTx` | `TBD_MAX_PER_TX` |
| Pool funding transaction | `TBD_FUND_TX_HASH` |
| Explorer source verification | `TBD_SOURCE_VERIFICATION` |

## End-to-end run

**Status: pending.** The expected results below describe what the run must show. None has been observed on Maroo testnet.

| Step | Expected result | Recorded evidence |
| :--- | :--- | :--- |
| 1. Quote | The partner server returns a quote for an outbound conversion | `TBD_QUOTE_HASH` |
| 2. Owner EIP-712 signature | The owner signs an `OwnerApproval` for that quote, bound to chain ID `4100101` and the contract address | `TBD_OWNER_ADDRESS`, `TBD_APPROVAL_DIGEST` |
| 3. `settleOutboundWithOwnerApproval` | The coordinator submits the approval, the recipient receives tOKRW, and `OwnerApprovalSettled` is emitted | `TBD_SETTLE_TX_HASH`, `TBD_SETTLE_TX_EXPLORER_URL` |
| 4. Replay refused | Submitting the same approval again reverts with `NonceAlreadyUsed` | `TBD_REPLAY_RESULT` |

For step 4, record whether the refusal came from a simulated call or a mined, reverted transaction. A simulated call has no transaction hash.

## Conformance run

**Status: pending.** This run checks a partner server configured for Maroo testnet:

```bash
pnpm conformance <url>
```

| Field | Value |
| :--- | :--- |
| Date | `TBD_CONFORMANCE_DATE` |
| Source commit | `TBD_CONFORMANCE_COMMIT` |
| Passed, failed, skipped | `TBD_CONFORMANCE_RESULT` |
| Skipped checks and reasons | `TBD_CONFORMANCE_SKIPS` |

Passing the conformance suite is not a security audit.

## Completing this record

Replace a placeholder only with a value observed on chain ID `4100101`, and link each transaction to the explorer. Change a section's status only when all of its evidence is present. Record failed steps too.
