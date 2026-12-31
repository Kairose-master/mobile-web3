# Security model

## What the pool verifies today

`OkrwConversionPool` only accepts an outbound settlement call from the configured coordinator. It verifies the EIP-712 approval against the named owner's address: EOA signatures use ECDSA, and smart-wallet signatures are checked via OpenZeppelin `SignatureChecker` using ERC-1271. It rejects expired approvals, used owner nonces and duplicate conversion IDs. The signature covers the settlement terms, and its domain binds the approval to the chain, pool and partner.

The issuer assigns a registrar per partner with `setPartnerRegistrar`. The issuer or that partner's registrar can add one wallet with `registerOwner`, add several with `registerOwners`, or remove one with `revokeOwner`. `isRegisteredOwner` reports membership. `settleOutboundWithOwnerApproval` reverts with `OwnerNotRegistered` if the owner is not registered for that partner.

## What the pool cannot verify

Registration binds a wallet to a partner and an account ID hash, but does not prove which partner user controls the wallet or whether a quote matches the partner's records. Those mappings, quote checks and point balances remain off-chain. Settlement still depends on coordinator availability and key security, and on the issuer and registrars maintaining correct registrations. Never give the coordinator key to the agent.

## Separate the signer

- Give the agent the finished approval, not the key or a general signing tool. Keep the signer outside the agent's shell and file access.
- Build the review screen from the data actually signed. A request alone does not authorize payment, but a user can still be tricked into approving a harmful quote.
- Treat a timeout as unknown until reconciled. Store nonces, idempotency and ledger updates durably and atomically in a real deployment; a process-local lock is not enough across replicas.
- Use partner-specific pseudonyms, keep the user-to-wallet mapping off-chain, and disclose which approval data will become public when settling on-chain.

Inbound approvals are verified off-chain; the on-chain deposit is the owner's on-chain act. The separate x402 demo does not use this owner approval flow. Ed25519 transport and receipt signatures do not authorize value movement.

This prototype has not been externally audited. Conformance is not an audit. Use neither mainnet nor real funds. Read the [v1 threat model](https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SECURITY.md), [hardened contract source](https://github.com/Kairose-master/mobile-web3/blob/dbb2db8c6ab0ae0c32f3f602a11c862f8ab1f04f/contracts/src/OkrwConversionPool.sol) and [vulnerability reporting policy](https://github.com/Kairose-master/mobile-web3/blob/main/SECURITY.md).
