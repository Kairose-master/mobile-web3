# Changelog

This file records notable changes to the project. The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the project intends to follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

Current state of the 0.1.0 prototype. Nothing has been published to npm. The pool contract is deployed on Maroo testnet only.

### Added

- App2App conversions in both directions between in-app points and native OKRW, with fictional partner apps and in-memory ledgers.
- One-time EIP-712 owner approvals bound to the exact quote, with per-transaction and rolling-window limits. Agents cannot approve their own requests.
- Deterministic information-flow control (IFC) policy that blocks or masks sensitive data before it reaches a model.
- Conversion coordinator with idempotency and reconciliation of unknown outcomes.
- Separate bonus balance that cannot be converted out, to prevent round-trip arbitrage.
- A2A server and client with signed messages and replay protection.
- MCP server for listing apps, checking balances, getting quotes, and requesting conversions.
- x402 v2 `exact` native payments using `transaction-proof`, with a durable SQLite store that prevents proof reuse on a single host. The README lists the parts of the spec that are not implemented.
- `OkrwConversionPool` Solidity contract with outbound settlement and inbound escrow, tested with Foundry and a local Anvil chain.
- Phone control with a default-deny allowlist and lock-screen detection that fails closed.
- CLI demo and a web demo in Korean and English.
- iOS Simulator demo in `examples/ios` with separate partner and wallet apps. It covers owner rejection, EIP-712 approval, settlement on local Anvil and replay refusal.
- GitHub Actions CI, contribution and security guides, and issue and pull request templates.
- npm package metadata and the `typecheck`, `demo:sim`, and `demo:x402-anvil` scripts.
- `MW3_WALLET_NETWORK=maroo` for `examples/ios/AppB/build.sh`, which builds an MW3 Wallet that signs only for Maroo testnet, chain 4100101. The default is still local Anvil, chain 31337, and other values are refused.
- English and Korean use-case examples in `examples/use-cases`, separating v1 samples from proposed extensions.
- Record of a second end-to-end script run on the Maroo testnet pool `0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF`, on 2026-12-31: one owner-approved settlement ([transaction](https://explorer-testnet.maroo.io/tx/0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b)) and one refused replay. The iOS apps have not been run on this pool. See the [deployment record](./docs/deployments/maroo-testnet.md#settlement-and-replay-2026-12-31-re-run).
- npm publishing guide in [`docs/releasing.md`](./docs/releasing.md), and `author`, `homepage`, `bugs` and `sideEffects` fields in the package metadata.

### Changed

- MCP and the SDK now use the v1 `OwnerApproval` envelope and reject legacy Ed25519 approvals. Configure MCP with `--owner-address` and submit the signed envelope as `approval`. Ed25519 receipt and transport signatures are unchanged.
- The default Maroo testnet pool is now `0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF`, built without the unsigned `settle`.
- Node.js 22.13 or later is now required, because the x402 store uses `node:sqlite` without a flag.

- **Breaking:** `OkrwConversionPoolClient.toOkrwPoolSettler()` needs a `getOwnerApproval` option for outbound settlement.

### Removed

- **Breaking:** the unsigned `settle(bytes32,address,uint256)` function of `OkrwConversionPool`, and `OkrwConversionPoolClient.settle`. Outbound payments go only through `settleOutboundWithOwnerApproval`. The old Maroo testnet contract, `0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732`, still has the function and is retired.

### Fixed

- **Breaking for inbound callers:** Scope pool escrows to `(payer, conversionId)` to prevent conversion ID squatting. `releaseInbound`, `refundInbound` and `getInboundEscrow` take both fields; `escrows(bytes32)` takes the composite storage key. Only the named payer or coordinator can deposit for that pair. The SDK now requires an explicit payer for inbound release and status lookup. Existing deployments retain their old ABI and storage keys.

- Foundry can now download `solc` 0.8.24 on a fresh clone. Offline mode previously prevented this.

[Unreleased]: https://github.com/Kairose-master/mobile-web3/commits/main
