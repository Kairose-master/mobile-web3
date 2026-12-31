# iOS two-app demo: build, run, and record

To run the whole demo with one command, use `pnpm demo:ios` as described in the [iOS demo README](../README.md). This guide is for running each stage separately, for example while changing the apps or the UI test.

This directory drives two real iOS Simulator apps through the owner-approval flow:

- **MW3 Partner** (App A) requests a conversion and submits the owner's signature.
- **MW3 Wallet** (App B) shows the exact quote and signs only after the owner approves.

The apps switch through the `mw3-wallet` and `mw3-partner` URL schemes. A local demo server runs the reference partner server and settles on a local Anvil chain. These scripts have no Maroo option, and `build-all.sh` ignores `MW3_WALLET_NETWORK`; see [Run on Maroo testnet](../README.md#run-on-maroo-testnet).

> Local testing only. There are no real funds, the wallet key is a demo key, and the "AI agent" is a scripted action rather than a live model. The UI test plays the owner by tapping the wallet's buttons.

## Requirements

- macOS on Apple silicon, with Xcode and an iOS 17+ simulator (written with Xcode 27.3 and iOS 27.3)
- Node.js, pnpm, and Foundry (`anvil`, `forge`) on `PATH`
- Repository dependencies installed and packages built with `pnpm install && pnpm build`

The scripts look for a simulator named `mobile-web3 Demo`. To use another one, pass its UDID as the first argument or set `MW3_SIM_NAME`.

```bash
xcrun simctl create "mobile-web3 Demo" "iPhone 17 Pro"   # first time only
xcrun simctl boot "mobile-web3 Demo"
# Open the simulator window: Xcode 27 uses Device Hub
open -a /Applications/Xcode.app/Contents/Applications/DeviceHub.app
# Older Xcode uses Simulator.app instead: open -a Simulator
```

## Run

Run all commands from the repository root.

1. With the simulator booted, build and install the apps, then build the UI test runner:

   ```bash
   examples/ios/integration/build-all.sh
   examples/ios/integration/build-ui-tests.sh
   ```

   `build-all.sh` passes the simulator's UDID to each app's `build.sh`, which installs the app after building it. To build without installing, run `AppA/build.sh` and `AppB/build.sh` with no argument.

   Unless `MW3_BUILD_ROOT` is set, `AppB/build.sh` also rewrites the tracked `AppB/THIRD_PARTY_LICENSES.txt`. Commit that file if a dependency update changes it.

2. Start the demo server in a second terminal and leave it running:

   ```bash
   pnpm exec tsx examples/ios/server/run.ts
   ```

3. Run the flow, or record it:

   ```bash
   examples/ios/integration/run-ui.sh    # reinstall both apps and run the UI test
   examples/ios/integration/record.sh    # do the same while recording the simulator
   ```

Restart the server before each recording to begin with 200,000 points. The test compares changes in balances, so repeated runs do not need a restart to pass.

## What the test does

1. Opens MW3 Wallet, which creates and registers its demo address, then MW3 Partner.
2. Requests 20,000 points to 1,000 OKRW and sends the quote to the wallet.
3. Taps **Reject**, and checks that both balances are unchanged.
4. Requests again and taps **Approve and sign**.
5. Checks that MW3 Partner shows "Settled on-chain", with points down 20,000 and OKRW up 1,000.
6. Taps **Try replay**, and checks that the contract refused it and both balances are unchanged.

The test reads balances directly from `GET /demo/state`, separately from what the apps display. If iOS asks to open the other app, the test taps **Open** (English or Korean). It never uninstalls an app.

## Output

Everything is written under `$TMPDIR/mobile-web3-ios-build/integration/`, or `$MW3_BUILD_ROOT/integration/` if you set it:

| Path | Contents |
| --- | --- |
| `results/*.xcresult` | Test result with a screenshot of each stage; open it in Xcode |
| `recordings/<time>/demo.mov` | Unedited recording, including app installation |
| `recordings/<time>/steps.txt` | Approximate video time of each step |
| `recordings/<time>/ui.log` | Test log, including the transaction hash and refusal shown by the app |

`record.sh` exits with an error if the test fails. Do not present that recording as a completed demo.

The recording includes the test runner's startup time. To trim it, use a start time and length based on `steps.txt`:

```bash
avconvert --source demo.mov --output demo-trimmed.mov \
  --preset PresetHighestQuality --start 12 --duration 55
```

## Settings

| Variable | Default | Purpose |
| --- | --- | --- |
| `MW3_BUILD_ROOT` | `$TMPDIR/mobile-web3-ios-build` | Build and output directory; use the same value for every script |
| `MW3_PAUSE` | `2.5` | Seconds to pause before each tap and on each result |
| `MW3_SERVER` | `http://127.0.0.1:8788` | Server used by the test's checks; the apps always use the default |
| `MW3_SIM_NAME` | `mobile-web3 Demo` | Simulator to find by name |
| `MW3_UDID` | none | Simulator UDID, if not passed as an argument |
| `MW3_OUT` | `.../integration/recordings` | Recording directory |

## Troubleshooting

- **Simulator commands hang:** the Mac may be short of memory. Close other apps, restart the simulator, and wait for its home screen before trying again.
- **"demo server is not responding":** start the server and wait for its "ready" message.
- **The UI test changed:** run `build-ui-tests.sh` again. `run-ui.sh` uses the existing build so that recording can start promptly.
