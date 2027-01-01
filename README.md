**Language:** English | [한국어](./README.ko.md) | [简体中文](./README.zh.md) | [日本語](./README.ja.md)

# mobile-web3

> **AI agents request. Only the owner approves.** An open-source App2App SDK and protocol for owner-approved value transfers, plus standalone x402 v2 native-coin payments.

`mobile-web3` is an open-source TypeScript SDK and the reference implementation of the `mobile-web3-app2app/v1` protocol. It answers one question: how can an AI agent ask for a value transfer when the transfer executes only with a one-time, quote-bound [EIP-712](./docs/spec/v1/SPEC.md#5-eip-712-typed-data-and-domain-separation) approval signed by the owner? The agent never holds the owner's key, cannot change the signed terms, and cannot reuse an approval. The same repository includes [x402 v2 native-coin payments](#x402-v2-native-coin-payments), which work on their own on any EVM chain.

**Core vs. included reference implementation**

- **Reusable core.** The request → quote → owner approval → settlement → receipt flow, the standalone [v1 specification](./docs/spec/v1/SPEC.md) ([OpenAPI](./docs/spec/v1/openapi.yaml), [JSON Schemas](./docs/spec/v1/schemas/)), the [`policy-ifc`](./packages/policy-ifc/README.md) approval and policy engine, and the transport bindings (MCP, A2A, [MeshKit](./examples/meshkit/)) do not depend on a single app. Another points program plugs in through the [`PartnerValueApp`](./packages/app2app/README.md) interface, and settlement sits behind a swappable settler interface (`OkrwPoolSettler`) with in-memory, local Anvil and Maroo testnet implementations. Discussion drafts that map the same approval pattern to A2A, AP2 and MCP are in [docs/spec/extensions](./docs/spec/extensions/README.md).
- **Included reference implementation (default profile).** The runnable code in this repository ships one end-to-end profile: **in-app points ↔ OKRW**, where OKRW is a KRW-denominated native coin on Maroo. The [`OkrwConversionPool`](./contracts/src/OkrwConversionPool.sol) contract, MCP server, A2A binding, iOS demos and tests all run on this profile. KRW/OKRW is the included reference implementation that exercises the flow end to end.
- **Current scope, stated plainly.** The v1 message format covers points ↔ OKRW only: settlement in ERC-20 tokens or other stablecoins is not implemented, and the included x402 flow is native-coin only. Other assets would be new profiles built on this pattern, not a switch in this version. See [honest limitations](#honest-limitations).

This is an independent prototype with fictional partner apps and no real funds. It is not affiliated with Maroo. See [what runs where](#what-runs-where).

[![Two iOS apps: the owner rejects one conversion, approves another, and a replay is refused](./docs/assets/demo-ios.gif)](https://github.com/Kairose-master/mobile-web3/blob/main/docs/assets/demo-ios-en.mp4)

**[▶ Watch with narration (51s)](https://github.com/Kairose-master/mobile-web3/blob/main/docs/assets/demo-ios-en.mp4)**

<sub>Two native apps on the iOS Simulator. The owner rejects the first request, then approves the second with an EIP-712 signature created in MW3 Wallet. It settles on local Anvil, and reusing the approval is refused with `NonceAlreadyUsed`. The agent is scripted, not an LLM; the key is for demo use, and no real funds are involved. [Run the iOS demo](./examples/ios/) with one command: `pnpm demo:ios`. That command always uses local Anvil; [the LLM agent version can settle on Maroo testnet](./examples/ios/README.md#run-on-maroo-testnet).</sub>

https://github.com/user-attachments/assets/67c790c2-739d-42e3-81fa-7a9a14cc2c5c

## How it works in 30 seconds

```mermaid
flowchart TD
  request["Agent requests a conversion"] --> quote["Partner returns an exact quote"]
  quote --> owner("Owner reviews the quote")
  owner -->|"Signs with EIP-712"| checks("Partner and contract checks")
  owner -->|"Rejects"| rejected["Rejected: nothing signed or paid"]
  checks -->|"All pass"| settled["Settled: pool pays the signed recipient"]
  checks -->|"Changed, reused or expired"| refused["Refused: nothing paid"]
```

### What the agent can never do

For outbound conversions (points to OKRW) settled by the [`OkrwConversionPool` implementation in this repository](./contracts/src/OkrwConversionPool.sol):

- **Settle without a valid EIP-712 approval from an owner registered for that partner.** The pool rejects unregistered owners on-chain, even if the signature is valid. It supports both 65-byte EOA signatures and ERC-1271 signatures from deployed smart wallets.
- **Change an approval the owner already signed.** The signature covers the amounts, recipient and expiry, so any change makes it invalid.
- **Reuse an approval.** Each owner nonce and each conversion ID settles at most once.
- **Get the owner's private key through the protocol.** The agent only ever receives the finished signature. Keep the key where the agent's shell and file access cannot reach it.

Only the issuer or the partner's designated registrar can register an owner for that partner. Keep their keys separate from the coordinator key, and keep the coordinator key away from the agent. The pool does not verify off-chain point balances or check `quoteHash` against the partner's ledger. ERC-6492 verification is off-chain only: deploy a counterfactual wallet on the settlement chain before submitting an ERC-1271 signature. See the [security model](./docs/spec/v1/SECURITY.md#compromised-relayer-or-coordinator).

## 60-second quickstart

Requires Node.js `>= 22.13` (for `node:sqlite`) and pnpm `>= 10`. This quickstart runs the command-line simulation and does not need Foundry.

```bash
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
pnpm install
pnpm demo:sim
```

For the web UI, run `pnpm build && pnpm demo:ui` and open <http://127.0.0.1:3402/?lang=en>.

The iOS demo shown above has a separate setup that requires an Apple silicon Mac, Xcode and Foundry. See [`examples/ios`](./examples/ios/).

## Why

- **A request is not permission.** A prompt-injected or faulty agent can ask for a conversion, but it cannot sign the owner's approval.
- **Each approval covers one exact quote.** The owner signs a v1 EIP-712 `OwnerApproval` that binds the app, amounts, rate, recipient and expiry. Changed, reused or expired approvals are refused, and spending limits still apply.
- **Users get a way out and a way in.** Points can become OKRW, a KRW stablecoin, and OKRW can become points.
- **Issuers get inflow as well as redemptions.** Inbound conversions bring OKRW into the issuer's pool. Bonus points can only be spent in the app, so they cannot be cashed out.

## App2App Protocol v1 Specification & Conformance

The App2App Protocol (`mobile-web3-app2app/v1`) defines how a partner app, an agent and an owner exchange quotes, approvals, conversions and receipts, so that other teams can implement it without this SDK.

| Resource | Contents |
| :--- | :--- |
| [Specification](./docs/spec/v1/SPEC.md) | Normative text, in English |
| [Korean summary](./docs/spec/v1/SPEC.ko.md) | Overview in Korean |
| [OpenAPI](./docs/spec/v1/openapi.yaml) and [JSON Schemas](./docs/spec/v1/schemas/) | Machine-readable HTTP API and message formats |
| [Security](./docs/spec/v1/SECURITY.md) and [compliance](./docs/spec/v1/COMPLIANCE.md) | Security model and regulatory considerations |
| [Reference partner server](./examples/partner-server/) | Example partner HTTP server |

Check a partner server, or run the suite against itself:

```bash
pnpm conformance <url>
pnpm conformance -- --self-test
```

**Current maturity: prototype, not production-ready**

- **Settlement has run on local chains and Maroo testnet only.** The current pool is [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF), deployed and source-verified on Maroo testnet. Registered-owner settlement, replay and unregistered-owner rejection, and payer-scoped inbound escrow checks ran there. A separate iOS LLM-agent demo also settled and refused a replay on this pool. The older EOA-only pool also passed a script-only re-run on 2026-12-31 (block 74632); the script did not run the iOS apps. The level 1 conformance run and the maintainer-confirmed settlement between two iOS apps ([transaction `0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d), block 22394) are historical: they used the [old contract](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732), which includes the unsigned `settle` and is retired. Neither has been repeated on the current pool. See the [deployment record](./docs/deployments/maroo-testnet.md).
- **The two iOS demos use different networks by default.** `pnpm demo:ios` always uses local Anvil. `pnpm demo:llm-agent`, the server for the LLM agent iOS app, uses Maroo testnet unless you pass `--network anvil`. On Maroo it also needs MW3 Wallet built with `MW3_WALLET_NETWORK=maroo`, a coordinator key and enough tOKRW in the pool: see [Run on Maroo testnet](./examples/ios/README.md#run-on-maroo-testnet).
- **One owner approval format.** The SDK, MCP server and A2A binding use the v1 EIP-712 `OwnerApproval` envelope and reject legacy Ed25519 owner approvals. Ed25519 is still used for partner receipt signatures and A2A/MeshKit transport, not owner approval. See the [package mapping](./docs/architecture.md#12-app2app-protocol-v1-mapping).
- **x402 v2 is a demo.** The native payment flow is separate from owner approval and does not implement the full x402 specification.
- **ERC-8004 is optional.** [ERC-8004](https://eips.ethereum.org/EIPS/eip-8004) is a draft Ethereum standard, and the protocol does not depend on it.
- **No external audit.** Neither the protocol nor the contracts have been externally audited. Do not use them on mainnet or with real funds. Passing the conformance suite is not a security audit.

## Owner-approved MCP server

`mobile-web3-mcp` lets an MCP host check balances, get quotes and request conversions. Give it the owner's **EVM address**, not a signing key. The owner signs each quote outside the server with `mobile-web3-owner-signer`:

1. The agent requests a quote.
2. The owner reads the quote summary and signs it with the private key.
3. The agent submits the signed approval, and the server verifies it before converting.

**[Set it up in Claude Desktop, Claude Code or Cursor](./docs/mcp-setup.md)**

This separation holds only if the agent cannot read the private key. If your agent has shell or file access, keep the key and signer under another OS account or on another machine. The bundled server is a local simulation with in-memory balances.

## x402 v2 native-coin payments

Charge for an HTTP resource in an EVM chain's native gas coin, using the x402 v2 `exact` scheme with the `transaction-proof` transfer method. The asset is the [ERC-7528](https://eips.ethereum.org/EIPS/eip-7528) native address.

```bash
pnpm demo:x402-anvil   # requires Foundry (Anvil)
```

The demo runs on a local chain: `402` → native transfer → `200` → the same proof is rejected as `duplicate_settlement`.

x402 payments do **not** go through owner approval. The client pays from the wallet you give it, so set `maxAmountWei` and `allowedPayTo` when an agent uses it.

### Spec compliance (transaction-proof, EVM)

This is **not** a fully spec-compliant implementation.

**Implemented**

- `signature` binding mode for top-level native transfers, with EIP-191 signatures. ERC-1271 works when the chain reader exposes `getCode` and `readContract`.
- The `/settle` checks in spec order, with the spec's error codes, a proof age limit and `settlement_pending` until enough confirmations.
- Single-use payments in an atomic SQLite store that survives restarts on one host. `InMemoryConsumptionStore` is not compliant and is for tests only.
- Client checks before paying, and retries that reuse the same payment.

**Not implemented**

- A `/supported` endpoint; only `supportedKind()` is available.
- `commitment` (undefined on EVM) and `instrument` binding modes.
- ERC-20 transfers, and native transfers made inside contracts.
- Computing `http:1` or `mcp:1` request hashes from the actual request. Servers must set them, and the client checks only a hash supplied by the caller.
- The `payment-identifier` extension.
- Excluding other payment methods that share a `payTo`. Use an address that receives only through this method.
- A consumption store shared across hosts.

The chain ID check is skipped if the reader has no `getChainId`. Conditions the method spec does not name use core x402 error codes. In `pnpm demo:ui`, the x402 endpoint has no chain connected by default, so it serves the `402` challenge and rejects every proof.

## Build your own partner app

Implement `PartnerValueApp` to connect another points program. The [custom partner app example](./examples/custom-partner-app/) has a small working app and reusable conformance checks.

This version accepts only apps marked `fictional: true`, so it cannot register a production partner.

[Use-case examples](./examples/use-cases/): eight illustrative approval scenarios, showing what v1 supports and what needs an extension.

[MeshKit example](./examples/meshkit/): signed app-to-app MCP calls and receipts in front of a partner server, using [MeshKit](https://github.com/Q00/meshkit) by Prof. 이재규 (Q00). Only the owner's signature authorizes a conversion. `--maroo` settles on the Maroo testnet, and [`examples/meshkit/ios`](./examples/meshkit/ios/) is a Swift client on MeshKit's Swift SDK.

## Packages and architecture

| Package | Purpose |
| :--- | :--- |
| [`app2app`](./packages/app2app/README.md) | Partner app interface, conversion coordinator, signed receipts |
| [`policy-ifc`](./packages/policy-ifc/README.md) | Owner approvals, spending limits, filtering of private data before it reaches a model |
| [`mcp-server`](./packages/mcp-server/README.md) | MCP server and owner signer |
| [`web3-settlement`](./packages/web3-settlement/README.md) | OKRW settlement and x402 payments |
| [`shared`](./packages/shared/README.md) | Shared types and hashing |
| [`demo`](./packages/demo/README.md) | Command-line and web demos |
| [`a2a`](./packages/a2a/README.md) | Secondary: signed agent-to-agent requests |
| [`phone-control`](./packages/phone-control/README.md) | Secondary: allowlisted screen control that refuses to move value |

The pool and escrow contract is in [`contracts/`](./contracts/). OKRW on Maroo is the native gas coin with 18 decimals, not an ERC-20 token.

Read the architecture guide in [English](./docs/architecture.md) or [Korean](./docs/architecture.ko.md).

## What runs where

| Environment | What runs |
| :--- | :--- |
| **Local simulation** | Partner apps, balances, the bundled MCP server and the command-line demo. All in memory |
| **Local Anvil** | On-chain pool settlement, escrow, the x402 end-to-end flow and the scripted [iOS demo](./examples/ios/) (`pnpm demo:ios`). Uses Anvil's public dev keys, plus a demo owner key generated in the iOS wallet |
| **Maroo testnet** | [`OkrwConversionPool`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF), deployed from `e7e1287` and source-verified, with outbound settlement, replay rejection, and inbound escrow checks. The level 1 conformance run and the settlement between two iOS apps used the old, retired contract; see the [deployment record](./docs/deployments/maroo-testnet.md). **Read-only** checks of a native balance and the ERC-8004 registries ran before the 2026-12-30 reset |
| **Phone control** | Mock driver in the demo, injected clients in driver tests. **Untested on real devices** |

### Honest limitations

- **Independent project.** This Apache-2.0 prototype is **not affiliated with, endorsed by, or sponsored by Maroo (Hashed Open Finance)**.
- **Fictional partners.** Hanbyeol Card and Starlight Quest are **fictional** (`fictional: true`). Real use needs issuer and partner contracts, liquidity arrangements and partner SDKs.
- **State is lost on restart.** Balances, quotes, approvals and coordinator state live in memory. Only the x402 store is durable, and only on one host. Production needs persistent shared storage and distributed locks.
- **Testnet only.** The Maroo deployment is on testnet chain ID `4100101`, in use since the 2026-12-30 reset, and a future reset would erase it. Earlier read-only results came from the old chain and no longer apply. The testnet partner server does not support inbound conversions or reversals. Addresses and transactions are in the [deployment record](./docs/deployments/maroo-testnet.md).
- **Regulatory review is required.** Korean rules on game-currency exchange, prepaid electronic payments and virtual-asset user protection may apply, among others.

## Development

```bash
pnpm build
pnpm test

# Contract tests, and Anvil end-to-end tests (requires Foundry)
cd contracts && forge build && cd ..
pnpm test:contracts
pnpm test

# Maroo testnet read-only check: no keys, no transactions
npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts
```

The Anvil tests are skipped if `anvil` or the compiled contracts are missing.

### Maroo testnet scripts

The testnet deployment, the end-to-end run and the partner server are in `scripts/maroo-testnet/` (`pnpm maroo:deploy`, `pnpm maroo:e2e`, `pnpm maroo:partner`). Unlike the read-only check, deployment and settlement need funded testnet keys. The scripts load keys from `~/.mobile-web3/maroo-testnet.env`, outside the repository. Never commit keys, and use ones created only for this testnet.

See the [deployment record](./docs/deployments/maroo-testnet.md) for network details, the faucet and recorded results.

<details>
<summary>Maroo environment variables</summary>

| Variable | Meaning |
| :--- | :--- |
| `MAROO_RPC_URL` | Defaults to `https://rpc-testnet.maroo.io` |
| `MAROO_CHAIN_ID` | The testnet check reads it from the RPC if unset |
| `MAROO_NETWORK_NAME`, `MAROO_NATIVE_SYMBOL` | Network name and coin symbol, such as `tOKRW` |
| `MAROO_OKRW_ADDRESS` | `IOkrw` precompile, not an ERC-20 token |
| `MAROO_AGENT_PRECOMPILE_ADDRESS` | `IAgent` precompile |
| `MAROO_IDENTITY_REGISTRY_ADDRESS`, `MAROO_REPUTATION_REGISTRY_ADDRESS` | ERC-8004 registries |
| `MAROO_PCL_ADDRESS`, `MAROO_CONVERSION_POOL_ADDRESS`, `MAROO_ESCROW_ADDRESS` | PCL, pool and escrow addresses |

</details>

## Contributing and security

- [Contributing guide](./CONTRIBUTING.md)
- [Security policy](./SECURITY.md)
- [Changelog](./CHANGELOG.md)
- [Third-party notices](./THIRD_PARTY_NOTICES.md)
- [Apache License 2.0](./LICENSE)
