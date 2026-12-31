# Third-Party Notices

This repository (`mobile-web3`) is licensed under the **Apache License 2.0** (see `LICENSE`).
It is an **independent open-source prototype** and is **not affiliated with, endorsed by, or sponsored by Maroo (Hashed Open Finance), the A2A Project, Coinbase, Mobile-Next, Anthropic/MCP, or the Foundry project**.

Commodity protocol layers are consumed as dependencies under permissive licenses rather than reimplemented. Versions below are those resolved in `pnpm-lock.yaml`.

## Direct npm Dependencies

| Component | Package | Version | License | Used by | Role |
| :--- | :--- | :--- | :--- | :--- | :--- |
| A2A JavaScript SDK | `@a2a-js/sdk` (a2aproject/a2a-js) | 1.3.0 | Apache-2.0 | `packages/a2a` | A2A types, Agent Card, JSON-RPC server transport handler and client (`SendMessage`/`GetTask`/`CancelTask` and v0.3 `message/send`/`tasks/get`/`tasks/cancel`) |
| Maroo Viem SDK | `@maroo-chain/viem` | 0.9.0 | Apache-2.0 | `packages/web3-settlement` | Maroo actions, PCL policy builder, IAgent / ERC-8004 registry discovery |
| Maroo Contracts | `@maroo-chain/contracts` | 0.2.0 | Apache-2.0 | root workspace (Foundry remapping) | Maroo precompile Solidity interfaces (reference) |
| OpenZeppelin Contracts | `@openzeppelin/contracts` | 5.6.1 | MIT | `contracts/src/OkrwConversionPool.sol` | `SignatureChecker` for ERC-1271 smart-contract wallet approvals |
| Viem | `viem` | 2.58.15 | MIT | `packages/web3-settlement` | EVM RPC client, ABI encoding, `eth_getBalance` / `getCode` |
| x402 Core | `@x402/core` (coinbase/x402) | 2.35.0 | Apache-2.0 | `packages/web3-settlement` | x402 v2 types and HTTP header codecs (`PAYMENT-REQUIRED` / `PAYMENT-SIGNATURE` / `PAYMENT-RESPONSE`) used by `x402.ts` and `x402-native.ts` |
| Mobile MCP | `@mobilenext/mobile-mcp` | 1.0.24 | Apache-2.0 | `packages/phone-control` | Optional secondary device control behind a default-deny allowlist (read/navigation only) |
| MCP TypeScript SDK | `@modelcontextprotocol/sdk` | 1.32.3 | MIT | `packages/phone-control`, `packages/mcp-server` | MCP client / stdio transport to `mobile-mcp`; MCP server, stdio transport, and `InMemoryTransport` tests in `packages/mcp-server` |
| Zod | `zod` (colinhacks/zod) | 4.6.7 | MIT | `packages/mcp-server` | Tool input schemas for the MCP server |

Development-only tooling (not redistributed): `typescript` (Apache-2.0), `tsx` (MIT), `vitest` (MIT), `@types/node` (MIT).

## Bundled in the iOS Demo Wallet

`examples/ios/AppB/build.sh` bundles these packages into `signer.js` inside the MW3 Wallet app. The generated bundle is not committed. Full license texts are in [`examples/ios/AppB/THIRD_PARTY_LICENSES.txt`](./examples/ios/AppB/THIRD_PARTY_LICENSES.txt) and are copied into the app.

| Package | Version | License | Role |
| :--- | :--- | :--- | :--- |
| `viem` | 2.58.15 | MIT | EIP-712 hashing, signing and signer recovery |
| `@noble/curves` | 1.9.1 | MIT | secp256k1 signatures, used by viem |
| `@noble/hashes` | 1.8.0 | MIT | Hash functions, used by viem |

## Python Dependencies of the MeshKit Example (not vendored)

`examples/meshkit/setup.sh` installs these into a local virtual environment. None of their code is in this repository.

| Component | Package | Version | License | Used by | Role |
| :--- | :--- | :--- | :--- | :--- | :--- |
| MeshKit Python SDK | `meshkit` ([Q00/meshkit](https://github.com/Q00/meshkit), `meshkit-py/`) | 0.1.0, commit `44a364c03c5651d260c5b11fc06ce5747d8ac252` | MIT | `examples/meshkit` | Signed app-to-app MCP requests, replay checks and target-signed receipts |
| MeshKit Swift SDK | `MeshKit` ([Q00/meshkit](https://github.com/Q00/meshkit), `meshkit-ios/`) | commit `44a364c03c5651d260c5b11fc06ce5747d8ac252` | MIT | `examples/meshkit/ios` | Signs MeshKit requests and verifies adapter receipts in Swift |
| cryptography | `cryptography` ([pyca/cryptography](https://github.com/pyca/cryptography)) | `>=42`, required by MeshKit | Apache-2.0 OR BSD-3-Clause | MeshKit | Ed25519 |

MeshKit is Copyright (c) 2026 MeshKit contributors and was created by 이재규 교수 (Q00). Its full license text is in the [upstream `LICENSE`](https://github.com/Q00/meshkit/blob/44a364c03c5651d260c5b11fc06ce5747d8ac252/LICENSE). Anyone who redistributes MeshKit must include that copyright and permission notice.

## External Tooling (not vendored)

| Tool | License | Role |
| :--- | :--- | :--- |
| Foundry (`forge`, `anvil`) | MIT OR Apache-2.0 | Compiles and tests `contracts/`; `anvil` provides the local EVM for `anvil-e2e.test.ts`, `x402-anvil-e2e.test.ts` and the iOS demo |

**forge-std is not used.** `contracts/foundry.toml` sets `libs = []`, and `contracts/test/OkrwConversionPool.t.sol` declares the minimal `Vm` cheatcode interface it needs inline. No Foundry library code is copied into this repository.

## Evaluated and Excluded

- `@agenticprimitives/a2a`: `UNLICENSED` on npm, so not used.
- `erc-8004/erc-8004-contracts`: no license file, so not copied or depended on. ERC-8004 access goes through `@maroo-chain/viem` and on-chain reads.
- Proprietary phone-automation apps: no code, branding, or assets used.

## Attributions

- `@a2a-js/sdk`, `@maroo-chain/viem`, `@maroo-chain/contracts`, `@x402/core`, and `@mobilenext/mobile-mcp` are distributed under the Apache License, Version 2.0 (https://www.apache.org/licenses/LICENSE-2.0).
- `viem`, `@modelcontextprotocol/sdk`, and `zod` (https://github.com/colinhacks/zod) are distributed under the MIT License (https://opensource.org/license/mit).
- `@openzeppelin/contracts` is distributed under the [MIT License](https://github.com/OpenZeppelin/openzeppelin-contracts/blob/v5.6.1/LICENSE), Copyright (c) 2016-2026 Zeppelin Group Ltd. The npm package does not include the `LICENSE` file; see the linked upstream license for the full text.
- `meshkit` (https://github.com/Q00/meshkit) is distributed under the MIT License, Copyright (c) 2026 MeshKit contributors.
- Foundry is dual-licensed MIT / Apache-2.0 (https://github.com/foundry-rs/foundry).
- Where included in the npm package, full license texts are in `node_modules/<package>/LICENSE`.
