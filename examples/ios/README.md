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

> **The wallet needs a source change first.** MW3 Wallet in this repository signs only for chain `31337` and refuses a Maroo request with "This demo wallet signs only for local chain 31337." The check is `QuoteView.localChainId` in [`AppB/Sources/Protocol.swift`](./AppB/Sources/Protocol.swift), and no option or environment variable changes it. A Maroo run needs a wallet build that accepts chain `4100101`. Keep the check pinned to the chain you intend to use; do not remove it.

You also need:

- [Ollama](https://ollama.com) with `qwen2.5:3b`, or another OpenAI-compatible endpoint
- `~/.mobile-web3/maroo-testnet.env` with mode `600`, containing `MAROO_COORDINATOR_ADDRESS` and `MAROO_COORDINATOR_PRIVATE_KEY`. The account must be the pool's coordinator and hold tOKRW for gas
- To use your own pool, `MAROO_CONVERSION_POOL_ADDRESS`. Otherwise the server uses the local record from `pnpm maroo:deploy`, then the [recorded deployment](../../docs/deployments/maroo-testnet.md)

Stop any other demo that uses port 8788, then run:

```bash
ollama pull qwen2.5:3b
pnpm install && pnpm build
pnpm demo:llm-agent --network maroo
```

In a second terminal, with a simulator booted:

```bash
examples/llm-agent/ios/build.sh <SIMULATOR_UDID>
examples/ios/AppB/build.sh <SIMULATOR_UDID>   # after the wallet change above
```

Open MW3 Wallet first so that it registers its address, then **MW3 AI Agent**. Ask for a small conversion, such as 40 points to 2 tOKRW, and approve it in the wallet. Every approval sends a real testnet transaction, and the pool's `maxPerTx` and available balance apply.

| Command | Default network | Other network |
| --- | --- | --- |
| `pnpm demo:ios` | Local Anvil | None |
| `pnpm demo:llm-agent` | Maroo testnet | `--network anvil` or `MW3_NETWORK=anvil` |

The maintainer confirmed a settlement between two iOS apps on Maroo testnet: [`0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d`](https://explorer-testnet.maroo.io/tx/0x4ea2aa821d12980fc8a1da3ab7d0ba92fa8d87d053a742fb1230dfa47c44b01d), block 22394. See the [deployment record](../../docs/deployments/maroo-testnet.md#ios-app-to-app-settlement).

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
- `AppB/test/run.sh <UDID>` compares wallet signatures with viem and the protocol package. It needs a booted simulator and an existing `AppB` build.
- `pnpm exec tsx examples/ios/server/test.ts` tests a running server. It replaces the registered owner and spends 20,000 points, so restart the server before using the apps again.
