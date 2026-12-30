# iOS owner-approval demo

Two native SwiftUI apps show that an agent can request a conversion, but only the owner's wallet can approve it. The first request is rejected. The second is approved, signed in the wallet and settled on a local Anvil chain, and reusing its signature is refused with `NonceAlreadyUsed`.

> **Local demo only.** It runs on the iOS Simulator with local Anvil, a demo key and no real funds. The "AI agent" is a scripted button, not an LLM.

## Contents

| Path | Purpose |
| --- | --- |
| [`AppA/`](./AppA/) | **MW3 Partner**: requests the conversion and submits the owner's signed approval |
| [`AppB/`](./AppB/) | **MW3 Wallet**: shows the quote, then signs or rejects it |
| [`server/`](./server/) | Starts Anvil, deploys and funds `OkrwConversionPool`, and connects the apps to the [reference partner server](../partner-server/) |
| [`integration/`](./integration/README.md) | Build scripts, end-to-end UI test, recording and troubleshooting |

## Run it

You need:

- macOS on Apple silicon, with Xcode and an iOS 17 or later simulator
- Node.js 22.13 or later and pnpm 10 or later
- [Foundry](https://getfoundry.sh/) (`anvil` and `forge`)

From the repository root, build the packages, then create and boot a simulator:

```bash
pnpm install
pnpm build
xcrun simctl create "mobile-web3 Demo" "iPhone 17 Pro"   # first time only
xcrun simctl boot "mobile-web3 Demo"
# Open the simulator window: Xcode 27 uses Device Hub
open -a /Applications/Xcode.app/Contents/Applications/DeviceHub.app
# Older Xcode uses Simulator.app instead: open -a Simulator
```

Build and install both apps, then start the server and leave it running:

```bash
examples/ios/integration/build-all.sh
pnpm exec tsx examples/ios/server/run.ts
```

When the server prints "ready", open **MW3 Wallet** first so it can register its address, then open **MW3 Partner**. To run the flow automatically or record it, follow the [integration guide](./integration/README.md).

### What the build scripts do

- `integration/build-all.sh` finds the simulator and passes its UDID to both app builds, so it **also installs the apps**. The simulator must be booted.
- To build without installing, run `AppA/build.sh` and `AppB/build.sh` with no argument. Pass a UDID to install as well.
- Apps are written to `/tmp/mobile-web3-ios-build/`, outside the repository, with ad-hoc signatures.
- `AppB/build.sh` generates `signer.js` inside the app bundle and rewrites the tracked `AppB/THIRD_PARTY_LICENSES.txt`. Commit that file if a dependency update changes it.

## How it works

1. MW3 Partner requests a quote for 20,000 points to 1,000 OKRW and opens MW3 Wallet with it.
2. The wallet checks that the displayed quote matches the data to be signed.
3. If the owner taps **Reject**, nothing is signed and balances do not change.
4. If the owner taps **Approve and sign**, the wallet creates an EIP-712 signature and returns it to MW3 Partner.
5. MW3 Partner submits the approval. The server settles it through `settleOutboundWithOwnerApproval`.
6. **Try replay** sends the same signed approval to the contract again, which refuses it.

### Links between the apps

| Direction | URL |
| --- | --- |
| Partner to wallet | `mw3-wallet://approve?payload=<quote>` |
| Wallet to partner | `mw3-partner://callback?payload=<decision>` |

Payloads are JSON encoded as unpadded base64url. `mw3-wallet://setup` and `mw3-partner://home` open the apps without a request.

### Demo server API

Both apps use `http://127.0.0.1:8788`. Errors return a non-2xx status with `error` and `message`.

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

The wallet signs with [viem](https://github.com/wevm/viem) 2.58.15, which uses `@noble/curves` 1.9.1 and `@noble/hashes` 1.8.0. All three are MIT licensed. They are bundled into `signer.js` and run in Apple's JavaScriptCore inside the wallet. The [license texts](./AppB/THIRD_PARTY_LICENSES.txt) are included in the app.

The wallet generates its own demo key on first launch and keeps it in its Keychain. It sends only its address and signatures. The server separately uses Anvil's published test keys to deploy the contract and submit transactions.

## Limitations

- **Simulator only.** The build scripts do not support physical iPhones.
- **Demo key handling.** Signing needs only a tap, with no Face ID or passcode, and the key is loaded into app memory. Do not use this wallet for real assets.
- **Custom URL schemes do not prove which app sent a request.** Another app could claim the same scheme.
- **One direction.** The demo converts points to OKRW only.
- **Temporary state.** Points and the Anvil chain reset when the server restarts. The wallet key remains on the simulator.
- **Fictional partner and no external audit.** See the [project limitations](../../README.md#honest-limitations).

## Other tests

- `AppA/test.sh` tests the partner app's logic on macOS, without a simulator.
- `AppB/test/run.sh <UDID>` compares wallet signatures with viem and the protocol package. It needs a booted simulator and an existing `AppB` build.
- `pnpm exec tsx examples/ios/server/test.ts` tests a running server. It replaces the registered owner and spends 20,000 points, so restart the server before using the apps again.
