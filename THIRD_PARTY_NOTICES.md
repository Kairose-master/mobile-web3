# Third-Party Notices

This repository (`mobile-web3`) is licensed under the **Apache License 2.0** (see `LICENSE`).
It is an **independent open-source testnet prototype** and is **not affiliated with, endorsed by, or sponsored by Maroo (Hashed Open Finance), Google/A2A Project, Coinbase, or Mobile-Next**.

In accordance with our open-source reuse policy, commodity protocol layers are consumed as dependencies under permissive licenses (Apache-2.0 / MIT) rather than reimplemented from scratch. Every reused third-party component, its pinned version, and its license are recorded below.

## Direct Open-Source Dependencies

| Component | Package / Source | Version | License | Role in `mobile-web3` |
| :--- | :--- | :--- | :--- | :--- |
| **A2A JavaScript/TypeScript SDK** | `@a2a-js/sdk` (`a2aproject/a2a-js`) | `1.3.0` | Apache-2.0 | Official Agent2Agent (A2A) protocol types, Agent Card, and task messaging |
| **Maroo Viem SDK** | `@maroo-chain/viem` | `0.9.0` | Apache-2.0 | Maroo L1 public/wallet actions, OKRW, PCL policy builder, ERC-8004 identity & reputation ABIs |
| **Maroo Contracts** | `@maroo-chain/contracts` | `0.2.0` | Apache-2.0 | Maroo L1 precompile Solidity interfaces (OKRW, PCL, EAS, Agent, Privacy) |
| **x402 Core SDK** | `@x402/core` (`coinbase/x402`) | `2.35.0` | Apache-2.0 | HTTP 402 Payment Required protocol types and helpers |
| **Mobile MCP** | `@mobilenext/mobile-mcp` (`mobile-next/mobile-mcp`) | `1.0.24` | Apache-2.0 | Secondary Android/iOS device control via MCP (strictly read/navigation fallback; never moves value) |
| **Model Context Protocol SDK** | `@modelcontextprotocol/sdk` | `^1.x` | MIT | MCP client/stdio transport for communicating with `@mobilenext/mobile-mcp` |
| **Viem** | `viem` | `2.58.15` | MIT | EVM chain definition, ABI encoding, and RPC client |

## Evaluated & Explicitly Excluded Candidates

To maintain strict license hygiene for an Apache-2.0 public repository, the following candidates were evaluated and **excluded**:
- `@agenticprimitives/a2a`: marked `UNLICENSED` on npm — **not used**.
- `erc-8004/erc-8004-contracts`: GitHub repository has no license file (`NONE`) — **not copied or depended on**; ERC-8004 integration uses `@maroo-chain/viem` (Apache-2.0) and clean implementations from public specifications.
- Closed-source / proprietary phone automation apps (e.g., Click by MementoAI): **no code, branding, or assets used**.

## Required Attributions

- Portions of protocol integration rely on `@a2a-js/sdk`, `@x402/core`, `@mobilenext/mobile-mcp`, `@maroo-chain/viem`, and `@maroo-chain/contracts`, each distributed under the **Apache License, Version 2.0** (https://www.apache.org/licenses/LICENSE-2.0).
- `viem` and `@modelcontextprotocol/sdk` are distributed under the **MIT License**.
- Full license texts for all installed npm packages are available in their respective `node_modules/<pkg>/LICENSE` files.
