# Security model

::: warning Pending security update — not implemented
An on-chain owner registry and ERC-1271 smart-wallet signature verification for owner approvals are pending. The current outbound contract has neither. It verifies v1 EIP-712 approvals signed by externally owned accounts (EOAs).
:::

## What the pool verifies today

`OkrwConversionPool` only accepts an outbound settlement call from the configured coordinator. It checks that the EIP-712 signer is the owner named in the approval, and refuses a used owner nonce or conversion ID. Signed terms cannot be changed after approval. The domain binds the approval to the chain and contract, and partner-specific data binds it to the partner. The partner checks the stored quote and request before settlement.

The pool **does not know which owner belongs to a partner's user**. It trusts the coordinator to submit only the right owner's approval. A compromised coordinator therefore threatens pool liquidity even if the original owner's key stays safe. Never make the coordinator key available to the agent.

## Separate the signer

- Give the agent the finished approval, not the key or a general signing tool. Keep the signer outside the agent's shell and file access.
- Build the review screen from the data actually signed. A request alone does not authorize payment, but a user can still be tricked into approving a harmful quote.
- Treat a timeout as unknown until reconciled. Store nonces, idempotency and ledger updates durably and atomically in a real deployment; a process-local lock is not enough across replicas.
- Use partner-specific pseudonyms, keep the user-to-wallet mapping off-chain, and disclose which approval data will become public when settling on-chain.

Inbound approvals are verified off-chain; the on-chain deposit is the owner's on-chain act. The separate x402 demo does not use this owner approval flow. Ed25519 transport and receipt signatures do not authorize value movement.

This prototype has not been externally audited. Conformance is not an audit. Use neither mainnet nor real funds. Read the [v1 threat model](https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SECURITY.md), [contract source at the documented baseline](https://github.com/Kairose-master/mobile-web3/blob/c5d25942294464d09c961c654df33ae2b5e9fdcc/contracts/src/OkrwConversionPool.sol) and [vulnerability reporting policy](https://github.com/Kairose-master/mobile-web3/blob/main/SECURITY.md).
