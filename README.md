**Language:** English | [한국어 (Korean)](./README.ko.md)

# mobile-web3

An Apache-2.0 open-source monorepo for consent-based App2App value conversion in both directions (native OKRW ↔ in-app points/gold). It also includes deterministic information-flow control (IFC), A2A agent delegation, an MCP server, x402 v2 native payments, and allowlisted secondary phone control.

> **Independent prototype notice**
> - This is an **independent Apache-2.0 open-source prototype**. It is **not affiliated with, endorsed by, or sponsored by Maroo (Hashed Open Finance)**.
> - The sample partner apps (Starlight Quest / 별빛 퀘스트, Hanbyeol Card / 한별 카드) are **fictional** (`fictional: true`). Production use requires issuer/partner contracts, liquidity arrangements, and regulatory review.

---

## What Runs Where

| Layer | What actually runs | Code / tests |
| :--- | :--- | :--- |
| **Local EVM (Anvil)** | `OkrwConversionPool.sol` (native OKRW, 18 decimals): outbound `settle` and inbound escrow (`depositInbound` → `releaseInbound` / `refundInbound`) as real transactions (24 Foundry tests). `ConversionCoordinator` Anvil E2E. **x402 v2 native `transaction-proof` E2E**: HTTP 402 → on-chain native transfer → verified retry → 200 with `PAYMENT-RESPONSE`. Only Anvil's public dev keys are used. | `contracts/src/OkrwConversionPool.sol`, `contracts/test/OkrwConversionPool.t.sol`, `packages/web3-settlement/src/__tests__/anvil-e2e.test.ts`, `packages/web3-settlement/src/__tests__/x402-anvil-e2e.test.ts`, `packages/demo/src/__tests__/coordinator-anvil-e2e.test.ts` |
| **Live Maroo Testnet (read-only)** | `verify-maroo-testnet.ts` reads `https://rpc-testnet.maroo.io`: native balance via `eth_getBalance`, then the `IAgent` precompile → ERC-8004 Identity/Reputation registry addresses → `getCode`. Checked at chainId `450815`, block `27073937` (before the 2026-12-30 14:00–16:00 KST reset). **No private keys, no transactions, no contracts deployed to Maroo testnet.** | `packages/web3-settlement/src/verify-maroo-testnet.ts`, `maroo-viem-adapter.ts` |
| **Simulated** | Fictional partner apps, in-memory ledgers/escrow, Maroo local simulator, mock phone driver, and the stdio MCP server's local simulation runtime. | `packages/app2app/src/sample-apps.ts`, `packages/web3-settlement/src/maroo-local-simulator.ts`, `packages/phone-control/src/mock-driver.ts`, `packages/mcp-server/src/runtime.ts` |

---

## Architecture and Security Highlights

### Native OKRW (18 decimals)
- OKRW on Maroo is the **native gas coin, not an ERC-20**. Contracts use `msg.value` / `address.balance` / `call{value:}`; off-chain code uses `eth_getBalance`.
- The `IOkrw` precompile is only for `getParams` and privileged `mint`. It is never used as a balance/transfer path or as an x402 `asset`.

### x402 v2 native payment flow
- `packages/web3-settlement/src/x402-native.ts` implements the x402 v2 `exact` scheme with `assetTransferMethod: "transaction-proof"`, `paymentFlow: "upfront"`, `bindingMode: "signature"`, and the ERC-7528 native asset address `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE` (types and header codecs from `@x402/core`).
- Facilitator (`X402NativeFacilitator`): checks the on-chain transaction and receipt (sender, recipient, amount), verifies an EIP-191 signature over a JCS-canonicalized binding (`x402:exact:transaction-proof:1`), and gives replay protection via a consumption store (in-memory by default).
- Includes a Node `http` middleware (`createX402NodeMiddleware`) and a viem client (`createX402NativeClient`, `fetchWithX402Native`) with a `maxAmountWei` cap.
- The Anvil E2E covers: 402 challenge, successful paid retry, replay rejection (same signature and same txHash), underpayment, wrong recipient, wrong/tampered signature, wrong sender, and client-side amount cap.

### MCP integration (two parts)
1. **`@mobile-web3/mcp-server`** is an MCP server built with `@modelcontextprotocol/sdk`. It exposes these tools: `list_apps`, `get_balance`, `get_outbound_quote`, `get_inbound_quote`, `request_outbound_conversion`, `request_inbound_conversion`, `reconcile_conversion`. It also exposes the resource `mobile-web3://apps`. Conversions still require owner-issued one-time Ed25519 approvals and per-tx and rolling-window limits. Self-approval is never allowed: the server only gets the owner's **public** key and never holds the owner's signing key. It is tested with a real MCP `Client` over `InMemoryTransport`.
2. **`@mobile-web3/phone-control`**: `MobileMcpDriver` (over `@mobilenext/mobile-mcp`) and `AllowlistedDeviceDriver` enforce a **default-deny allowlist** at the driver boundary. It lists the permitted apps, screens, elements and actions, and raw coordinate taps are off by default (`allowCoordinateTap: false`). Lock-screen detection fails closed: the device counts as locked unless the element list can be read, is non-empty, and has no lock-screen indicators, and probe errors also count as locked. Nothing hardcodes `screenLocked: false`. Keyword checks for value transfer and covert actions (`DENY_SCREEN_CONTROL_VALUE_TRANSFER`, etc.) are a second layer of defense.

### Other properties
- **Anti-arbitrage**: inbound bonuses go into a separate **non-convertible `bonus`** balance that is spent first in-app and can never be converted outbound. Configs whose base round-trip rate is above 1.0 are rejected. A property test runs 240 random round trips.
- **Coordinator idempotency and reconciliation**: an `idempotencyKey` executes only once, and conflicting parameters are rejected. Reusing a quote or using an expired one is blocked. Consent is bound to the exact quote. Unknown outcomes go to `pending_reconciliation` instead of a blind release/refund.
- **A2A security**: uses the real `@a2a-js/sdk` JSON-RPC transport (v1.0 and v0.3 methods), Ed25519-signed envelopes, `ReplayGuard`, task ownership checks, per-tx and window limits, and `self-approval-forbidden`.

---

## Quick Start

Requirements: **Node.js 22+**, **pnpm 10+**, **Foundry** (`forge`, `anvil`).

```bash
pnpm install

# 1) Contracts first (Anvil E2E tests use contracts/out artifacts and skip without them)
cd contracts && forge build && cd ..
pnpm test:contracts

# 2) TypeScript build and tests (Anvil E2E runs if anvil is on PATH or in ~/.foundry/bin)
pnpm build
pnpm test

# 3) CLI demo
pnpm demo

# 4) Mobile-friendly web demo UI at http://127.0.0.1:3402 (PORT to override)
pnpm demo:ui
#    Korean by default; open http://127.0.0.1:3402/?lang=en for English (KO | EN toggle in the top bar).

# 5) Maroo testnet read-only check (no keys, no transactions)
npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts
# After the reset: MAROO_RPC_URL=... MAROO_CHAIN_ID=... npx tsx packages/web3-settlement/src/verify-maroo-testnet.ts

# 6) MCP server over stdio (after pnpm build; local simulation, fictional apps)
node packages/mcp-server/dist/cli.js
```

### Environment variables (nothing hardcoded)
```bash
export MAROO_RPC_URL="https://rpc-testnet.maroo.io"   # default
export MAROO_CHAIN_ID="..."                           # fetched from RPC if unset
export MAROO_OKRW_ADDRESS="0x..."                     # IOkrw precompile (not ERC-20)
export MAROO_AGENT_PRECOMPILE_ADDRESS="0x..."
export MAROO_IDENTITY_REGISTRY_ADDRESS="0x..."
export MAROO_REPUTATION_REGISTRY_ADDRESS="0x..."
export MAROO_NATIVE_SYMBOL="tOKRW"
# Also read by config.ts
export MAROO_NETWORK_NAME="..."
export MAROO_PCL_ADDRESS="0x..."
export MAROO_CONVERSION_POOL_ADDRESS="0x..."
export MAROO_ESCROW_ADDRESS="0x..."
```

---

## Honest Limitations

- **Maroo testnet reset / no deployment**: after the 2026-12-30 reset, the new chain ID and addresses need to be set and the read-only check re-run. Nothing is deployed to Maroo testnet yet.
- **Simulated state**: partner apps are fictional, and ledgers, the coordinator state and the x402 replay/consumption store are in-memory. Production needs real partner SDKs and persistent stores with distributed locks.
- **MCP CLI needs an external signer**: the stdio server only holds the owner's public key. To complete a conversion, an owner-side signer outside the server has to sign the quote's `consentPayload`.
- **mobile-mcp on hardware**: `MobileMcpDriver` is tested with injected clients. It has not been tested on a physical device yet.
- **Regulatory review**: Korean rules on game-currency exchange, prepaid electronic payment means and virtual-asset user protection (among others) need review.

---

## Docs and License

- Architecture: [`docs/architecture.md`](./docs/architecture.md)
- Third-party notices: [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md)
- License: [Apache License 2.0](./LICENSE)
