**Language:** English | [한국어](./README.ko.md)

# iOS owner-approval demo

Two native SwiftUI apps show that an agent can request a conversion, but only the owner's wallet can approve it. The first request is rejected. The second is approved, signed in the wallet and settled on a local Anvil chain, and reusing its signature is refused with `NonceAlreadyUsed`.

> **`pnpm demo:ios` is local only.** It runs on the iOS Simulator with local Anvil, a demo key and no real funds, and has no network option. The "AI agent" is a scripted button, not an LLM. To settle on Maroo testnet, use the LLM agent version: see [Run on Maroo testnet](#run-on-maroo-testnet).

## Run it

You need:

- A Mac with Apple silicon
- [Xcode](https://apps.apple.com/app/xcode/id497799835), opened once, with an iOS 17 or later simulator runtime
- [Node.js](https://nodejs.org/) 22.13 or later and [pnpm](https://pnpm.io/installation) 10 or later
- [Foundry](https://getfoundry.sh/) (`anvil` and `forge`)

```bash
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
pnpm install
pnpm demo:ios
```

The command checks these requirements and tells you how to fix anything missing. It then installs dependencies if needed, builds everything, boots a simulator, starts the local chain and server, and runs the whole flow with a UI test. No Apple developer account is needed.

A successful run ends with the settlement transaction and the refused replay:

```text
==> Demo passed
Rejected:        first request; nothing was signed and no balance changed
Settled:         0x… (block 3, local Anvil)
Replay refused:  NonceAlreadyUsed (reverted transaction 0x…)
```

The exit code is 0 only if every step passed. The simulator window stays closed in this mode; open Device Hub or Simulator yourself if you want to watch.

### Play the owner yourself

```bash
pnpm demo:ios --manual
```

This opens Device Hub (Xcode 27) or Simulator (older Xcode), then **MW3 Wallet**, which registers its address, and then **MW3 Partner**. Follow the printed steps, and press Ctrl+C when you are done.

### Record a video

```bash
pnpm demo:ios --record out.mp4
pnpm demo:ios --manual --record out.mp4
```

The path is relative to the directory you run the command from. An existing file is never overwritten. An automatic recording begins with the UI test starting up, so you may want to trim the start. In manual mode, Ctrl+C finishes the video before the demo exits. If a run fails, its partial recording is kept, but it does not show a completed demo.

### Options

| Option or variable | Purpose |
| --- | --- |
| `--manual` | Use the apps yourself until Ctrl+C |
| `--record <file.mp4>` | Record the simulator screen |
| `--help` | Show usage |
| `MW3_UDID` | Use a specific simulator |
| `MW3_SIM_NAME` | Reuse the simulator with this name (default `mobile-web3 Demo`) |
| `MW3_PAUSE` | Seconds the automatic flow pauses before each tap (default `2.5`) |

### What it cleans up

On success, failure or Ctrl+C, the command stops the server, Anvil, the UI test and the recorder, and deletes its temporary build directory. It shuts down a simulator only if it booted it, and deletes one only if it created it. On a simulator that was already running, it closes the demo apps but leaves them installed. Dependencies and the usual `dist/` and `contracts/out/` build output stay in the repository, ignored by Git.

## Run on Maroo testnet

`pnpm demo:ios` and `server/run.ts` always start Anvil. The Maroo path is the [LLM agent demo](../llm-agent/README.md). Its server serves the same `/demo` API on port 8788, and its chat app replaces MW3 Partner.

> **Build the wallet for Maroo.** MW3 Wallet signs for exactly one chain, fixed when it is built. The default is local Anvil, chain `31337`. Set `MW3_WALLET_NETWORK=maroo` when you run `AppB/build.sh` to get a wallet that signs only for Maroo testnet, chain `4100101`, and says so on screen. Each build refuses requests for any other chain, and a request cannot change the setting. No source edit is needed.

You also need:

- [Ollama](https://ollama.com) with `qwen2.5:3b`, or another OpenAI-compatible endpoint
- `~/.mobile-web3/maroo-testnet.env` with mode `600`, containing `MAROO_COORDINATOR_ADDRESS` and `MAROO_COORDINATOR_PRIVATE_KEY`. The account must be the pool's coordinator and hold tOKRW for gas
- Enough tOKRW in the pool. The default pool, [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF), held 98.9 tOKRW after the recorded testnet runs. Check its balance before running the demo.

The server picks the pool in this order: `MAROO_CONVERSION_POOL_ADDRESS`, from the shell or the env file; the local record from `pnpm maroo:deploy`; then the default pool above. An older setting can still select a [superseded or retired pool](../../docs/deployments/maroo-testnet.md), so the command below sets the address explicitly.

Stop any other demo that uses port 8788, then run:

```bash
ollama pull qwen2.5:3b
pnpm install && pnpm build
MAROO_CONVERSION_POOL_ADDRESS=0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF \
  pnpm demo:llm-agent --network maroo
```

Check that the server prints `contract=0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`.

In a second terminal, choose an iOS 17 or later simulator and install both apps:

```bash
xcrun simctl list devices available
xcrun simctl boot <SIMULATOR_UDID>            # skip if it is already booted
open -a Simulator
examples/llm-agent/ios/build.sh <SIMULATOR_UDID>
MW3_WALLET_NETWORK=maroo examples/ios/AppB/build.sh <SIMULATOR_UDID>
```

The wallet build ends with `signs only for Maroo testnet, chain 4100101`, and the app's banner reads "DEMO KEY - Maroo testnet only".

| `MW3_WALLET_NETWORK` | The wallet signs only for |
| --- | --- |
| Not set, or `anvil` | Local Anvil, chain `31337` |
| `maroo` | Maroo testnet, chain `4100101` |

Any other value stops the build. Both builds use the same app ID, so installing one replaces the other. To return to Anvil, run `AppB/build.sh` again without the variable. `pnpm demo:ios` and `integration/build-all.sh` always build the Anvil wallet.

Open MW3 Wallet first so that it registers its address, then **MW3 AI Agent**. Ask for a small conversion, such as 10 points to 0.5 tOKRW, and approve it in the wallet. Every approval sends a real testnet transaction, and the pool's `maxPerTx` and available balance apply.

| Command | Default network | Other network |
| --- | --- | --- |
| `pnpm demo:ios` | Local Anvil | None |
| `pnpm demo:llm-agent` | Maroo testnet | `--network anvil` or `MW3_NETWORK=anvil` |

**Historical result, old contract.** The maintainer confirmed a settlement between two iOS apps on Maroo testnet: [`0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d), block 22394. It converted 40 points to 2 tOKRW on the [old contract](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732), which includes the unsigned `settle` and is retired. See the [deployment record](../../docs/deployments/maroo-testnet.md#ios-app-to-app-settlement-old-contract).

**Previous pool, script only.** On 2026-12-31 the script path that mirrors this flow, `pnpm maroo:e2e --points 20`, settled 20 points to 0.2 tOKRW on the [previous pool](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF): [`0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b`](https://explorer-testnet.maroo.io/tx/0x66a74487fb471975edbc554e4575010e752540c134e24b305f2a056650434a3b), block 74632. Submitting the same approval again was refused. On 2027-01-01 KST, the separate iOS LLM-agent demo ran on the current pool [`0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF`](https://explorer-testnet.maroo.io/address/0x8B3bD5Ffbd6C91a5c0B40E5C5D216239A6C44AbF): settlement [`0x225d02cb9e33ce9bfdf3d6cecea078281016306e96612ca3044b9ac7e0a9b52e`](https://explorer-testnet.maroo.io/tx/0x225d02cb9e33ce9bfdf3d6cecea078281016306e96612ca3044b9ac7e0a9b52e), block 125662, and a refused replay [`0xc3cb7908a450410a62428af1267963441d1fea3acede1afd30d94da38727e958`](https://explorer-testnet.maroo.io/tx/0xc3cb7908a450410a62428af1267963441d1fea3acede1afd30d94da38727e958), block 125683. The original two-app iOS settlement has not been repeated on the current pool. See the [run record](../../docs/deployments/maroo-testnet.md#settlement-and-replay-2026-12-31-re-run).

## Troubleshooting

- **The first boot is slow.** A new simulator can take several minutes to boot for the first time, and longer on a Mac with 8 GB of memory. The command waits up to 20 minutes and reports progress. To avoid repeating a first boot on every run, create a simulator that the demo will reuse:

  ```bash
  xcrun simctl create "mobile-web3 Demo" "iPhone 17 Pro"
  ```

- **The simulator is slow or a step times out.** Close other apps and simulators, then run the command again. The next run is usually faster.
- **"Port 8788 is already in use".** The message names the program using it. The demo never stops that program; close it yourself and try again. The port is fixed because both apps have it built in, so only one demo can run at a time on a Mac. Anvil and the partner server use free ports.
- **"No iOS 17 or later simulator runtime is installed".** Run `xcodebuild -downloadPlatform iOS`.
- **"Xcode is not ready".** Open Xcode once, then run `sudo xcode-select -s /Applications/Xcode.app/Contents/Developer`.
- **The phone is not visible in manual mode.** Select the simulator named in the terminal in Device Hub or Simulator.
- **The process was killed with `kill -9`.** Nothing can clean up in that case. Find what remains with `lsof -nP -iTCP:8788 -sTCP:LISTEN` and `pgrep -fl anvil`.

## How it works

```text
                 mw3-wallet://approve (quote)
  +-------------+ ---------------------------> +-------------+
  | MW3 Partner |                              | MW3 Wallet  |
  |   (App A)   | <--------------------------- |   (App B)   |
  +-------------+  mw3-partner://callback      +-------------+
         |         (signature or rejection)           |
         | HTTP: state, request,                      | HTTP: register
         | submit, reject, replay                     | (address only)
         v                                            v
  +----------------------------------------------------------+
  | Demo server, 127.0.0.1:8788                              |
  |   calls the reference partner server for quotes and      |
  |   conversions (HTTP, free local port)                    |
  +----------------------------------------------------------+
         | JSON-RPC: deploy, settle, replay, read balances
         v
  +----------------------------------------------------------+
  | Anvil (free local port): OkrwConversionPool contract     |
  +----------------------------------------------------------+
```

The apps exchange quotes and decisions only through URL schemes. Both also call the demo server directly, but neither app talks to Anvil.

1. MW3 Wallet creates its demo key and registers its address with the server.
2. MW3 Partner requests a quote for 20,000 points to 1,000 OKRW and opens MW3 Wallet with it.
3. The wallet checks that the displayed quote matches the data to be signed.
4. If the owner taps **Reject**, nothing is signed. MW3 Partner cancels the request and balances do not change.
5. If the owner taps **Approve and sign**, the wallet creates an EIP-712 signature and returns it to MW3 Partner.
6. MW3 Partner submits the approval. The server settles it through `settleOutboundWithOwnerApproval`.
7. **Try replay** makes the server send the same signed approval to the contract again, which refuses it.

### Links between the apps

| Direction | URL |
| --- | --- |
| Partner to wallet | `mw3-wallet://approve?payload=<quote>` |
| Wallet to partner | `mw3-partner://callback?payload=<decision>` |

Payloads are JSON encoded as unpadded base64url. `mw3-wallet://setup` and `mw3-partner://home` open the apps without a request.

### Demo server API

Errors return a non-2xx status with `error` and `message`.

| Endpoint | Purpose |
| --- | --- |
| `POST /demo/register` | Register the wallet's address |
| `GET /demo/state` | Read balances, owner, chain ID and contract address |
| `POST /demo/request` | Get a quote and its unsigned approval |
| `POST /demo/submit` | Submit the signed approval and settle |
| `POST /demo/reject` | Cancel a pending request |
| `POST /demo/replay` | Send a settled approval to the contract again |

The approval follows the protocol's [owner approval schema](../../docs/spec/v1/schemas/owner-approval.schema.json).

## Signing and keys

The apps are signed ad hoc for the simulator, without a developer team.

The wallet signs approvals with [viem](https://github.com/wevm/viem) 2.58.15, which uses `@noble/curves` 1.9.1 and `@noble/hashes` 1.8.0. All three are MIT licensed. They are bundled into `signer.js` and run in Apple's JavaScriptCore inside the wallet. The [license texts](./AppB/THIRD_PARTY_LICENSES.txt) are included in the app.

The wallet generates its own demo key on first launch and keeps it in its Keychain. It sends only its address and signatures. The server separately uses Anvil's published test keys to deploy the contract and submit transactions.

## Limitations

- **Simulator only.** The build scripts do not support physical iPhones.
- **Demo key handling.** Signing needs only a tap, with no Face ID or passcode, and the key is loaded into app memory. Do not use this wallet for real assets.
- **Custom URL schemes do not prove which app sent a request.** Another app could claim the same scheme.
- **One direction.** The demo converts points to OKRW only.
- **Temporary state.** Points and the Anvil chain reset when the server restarts. The wallet key remains on a reused simulator.
- **Fictional partner and no external audit.** See the [project limitations](../../README.md#honest-limitations).

## Contents and development

| Path | Purpose |
| --- | --- |
| [`demo.mjs`](./demo.mjs) | The `pnpm demo:ios` command, started by [`demo.sh`](./demo.sh) |
| [`AppA/`](./AppA/) | **MW3 Partner**: requests the conversion and submits the owner's signed approval |
| [`AppB/`](./AppB/) | **MW3 Wallet**: shows the quote, then signs or rejects it |
| [`server/`](./server/) | Starts Anvil, deploys and funds `OkrwConversionPool`, and connects the apps to the [reference partner server](../partner-server/) |
| [`integration/`](./integration/README.md) | UI test, and scripts for running each stage separately |

Other tests:

- `AppA/test.sh` tests the partner app's logic on macOS, without a simulator.
- `AppB/test/run.sh <UDID>` compares wallet signatures with viem and the protocol package, and checks that requests for other chains are refused. It needs a booted simulator and an existing `AppB` build. `AppB/test/run.sh --macos` runs the same checks without either. Both need `pnpm build` first, and `MW3_WALLET_NETWORK=maroo` tests the Maroo setting.
- `pnpm exec tsx examples/ios/server/test.ts` tests a running server. It replaces the registered owner and spends 20,000 points, so restart the server before using the apps again.
