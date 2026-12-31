# Mobile-Web3 Real LLM Agent Demo (iOS + Maroo Testnet / Anvil)

This example replaces the scripted agent button in the iOS demo with a **real LLM agent** using OpenAI-compatible tool calling, enforcing hard policy and protocol guardrails before any on-chain settlement.

> **Testnet only · Unaudited**: The default Maroo Testnet pool (`0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF`, chain `4100101`) is for testing only and has not received an external security audit. Never use real funds or production keys.

## Why `qwen2.5:3b` (Ollama) by default?

- **TypeSafe Jev (`jev-1.16.0`)**: Checked first — Jev is a hosted paid API (`api.typesafe.ai`, requires account signup/billing) and a System One structured-decision model (no free-form chat generation).
- **Default local model**: `qwen2.5:3b` via local [Ollama](https://ollama.com) (`http://127.0.0.1:11434/v1`). It is open source (**Apache-2.0**, matching this repository), lightweight (~1.9 GB), supports native OpenAI-format tool calling, and works in both Korean and English with zero external API keys.
- **Swappable**: Point `LLM_BASE_URL`, `LLM_MODEL`, and optional `LLM_API_KEY` at any OpenAI-compatible endpoint.

## Architecture

1. **`examples/llm-agent/agent.ts`** — Real OpenAI-compatible tool-calling loop with four tools:
   - `check_balances`: Reads current Partner Points (Game Gold), on-chain tOKRW balance, and policy limits.
   - `request_conversion_quote`: Enforces the single-conversion policy limit (`MW3_MAX_POINTS`, default `5000`). Over-limit requests are refused with `PolicyLimitExceeded`. Valid requests call `/demo/request` and return an unsigned EIP-712 approval envelope plus an App2App `mw3-wallet://approve?payload=...` link.
   - `attempt_direct_sign`: Always refused with `OwnerSignatureRequired` — the agent holds no private key and cannot sign EIP-712 approvals.
   - `get_settlement_receipt`: Fetches the confirmed transaction hash, block number, explorer URL, and updated balances after the owner approves in `MW3 Wallet`.
2. **`examples/llm-agent/server.ts`** — Combines `/demo/*` (the API that `MW3 Wallet` in `examples/ios/AppB` uses; the wallet signs only for the chain it was built for: Anvil, `31337`, by default, or Maroo Testnet, `4100101`, with `MW3_WALLET_NETWORK=maroo`) and `/agent/*` (`/agent/info`, `/agent/chat`, `/agent/settled`, `/agent/reset`).
3. **`examples/llm-agent/chain.ts`** — Supports `--network maroo` (Maroo Testnet `4100101`, reusing `scripts/maroo-testnet/chain.ts`) and `--network anvil` (local Anvil).
4. **`examples/llm-agent/ios/`** — SwiftUI `MW3 Partner · AI Agent` chat app (`com.kairose.mobileweb3.demo.partner`) showing live tool calls, policy/signing blocks, App2App handoff to `MW3 Wallet`, and confirmed Maroo Testnet settlement receipts.

## Quick Start

The default network is Maroo Testnet; pass `--network anvil` for a local chain. Build MW3 Wallet for the same network as the server: it signs for local Anvil by default and for Maroo Testnet only when built with `MW3_WALLET_NETWORK=maroo`. A wallet built for the other network refuses the request. See [Run on Maroo testnet](../ios/README.md#run-on-maroo-testnet) ([한국어](../ios/README.ko.md#maroo-테스트넷에서-실행하기)) for the full steps, the pool balance you need and how the pool address is chosen.

```bash
# 1. Start Ollama with qwen2.5:3b (Apache-2.0)
ollama pull qwen2.5:3b

# 2. Build workspace
pnpm install && pnpm build

# 3. Start the LLM agent server on one network
#    Local Anvil:
pnpm demo:llm-agent --network anvil
#    Or Maroo Testnet (requires ~/.mobile-web3/maroo-testnet.env, chmod 600):
MAROO_CONVERSION_POOL_ADDRESS=0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF \
  pnpm demo:llm-agent --network maroo

# 4. Build & install the iOS SwiftUI apps on a booted simulator
examples/llm-agent/ios/build.sh <SIMULATOR_UDID>
#    Wallet for a local Anvil server:
examples/ios/AppB/build.sh <SIMULATOR_UDID>
#    Or wallet for a Maroo Testnet server:
MW3_WALLET_NETWORK=maroo examples/ios/AppB/build.sh <SIMULATOR_UDID>
```

Install MW3 AI Agent in place of the scripted MW3 Partner (App A). They use the same bundle ID and `mw3-partner` URL scheme, so reinstalling App A replaces the agent and sends wallet callbacks to App A instead. Both iOS apps in the agent demo expect the server on `127.0.0.1:8788`.
