# Swift agent client

A Swift version of [`agent_caller.py`](../agent_caller.py), built on MeshKit's Swift SDK. It signs requests to the [MeshKit adapter](../README.md) and accepts an answer only from a verified, adapter-signed receipt.

- **`MW3MeshKitClient`**: a library for iOS 15+ and macOS 12+.
- **`mw3-meshkit-agent`**: a macOS command-line agent that uses it.

The agent's key identifies the app. It cannot approve a conversion; only the owner's EIP-712 signature can. Everything here uses test keys and a simulated partner.

## Run it

Requires Xcode, plus what the [Python example](../README.md#run-it) needs. From the repository root:

```bash
bash examples/meshkit/ios/run.sh
```

This fetches MeshKit, builds the agent, starts the simulated partner and the adapter on free ports, runs everything, and stops the servers. It does not use a simulator.

To build and test without the servers:

```bash
bash examples/meshkit/ios/fetch-meshkit.sh   # required once, before any swift command
swift build --package-path examples/meshkit/ios
swift test --package-path examples/meshkit/ios
```

`fetch-meshkit.sh` checks out MeshKit at a pinned commit into `.meshkit-src`, which Git ignores, and checks the commit and license. SwiftPM cannot depend on a package in a subdirectory of a Git repository, so `Package.swift` uses this checkout by path.

## Run the two-app simulator demo with MeshKit

From the repository root, run `pnpm demo:ios:meshkit`. It needs the [iOS demo prerequisites](../../ios/README.md) plus the [Python adapter prerequisites](../README.md#run-it). It starts local Anvil, the partner and the adapter, installs both apps, and runs the same XCUITest as `pnpm demo:ios`: reject, quote again, approve in MW3 Wallet, settle, then replay the approval. Logs and screenshots go in a new run directory under `../evidence` (override with `MW3_EVIDENCE_DIR`). Use `--manual` to tap through without XCUITest, or set `MW3_UDID` to pick an existing simulator. The plain `pnpm demo:ios` command still uses HTTP only.

MW3 Partner shows **MeshKit · signed calls**. The runner builds this variant with `MW3_MESHKIT=1` and passes `MW3_MESHKIT=1`, `MW3_MESHKIT_URL`, `MW3_MESHKIT_RECEIPT_KEY` and `MW3_MESHKIT_CALLER_SEED` in the app's launch environment. The caller and receipt keys are ephemeral; the wallet's owner key stays in MW3 Wallet. The Swift client verifies the adapter-signed receipt for each quote, conversion and replay. A loopback TypeScript helper prepares the EIP-712 wallet payload for the registered owner and supplies the conversion template; it never signs on the owner's behalf. Registration, rejection and balance display still use local HTTP.

This is an outbound-only, local Anvil demo (chain 31337), not a production service. Normal retries reuse the same partner idempotency key. **Try replay** sends a fresh MeshKit envelope with the same EIP-712 approval and a demo-only replay key, so the request reaches the contract instead of returning an idempotent receipt. The app reports refusal only when the verified MeshKit receipt reports `NonceAlreadyUsed`.

## Commands

```bash
export MESHKIT_CALLER_SEED="$(openssl rand -base64 32)"
swift run --package-path examples/meshkit/ios mw3-meshkit-agent --print-public-key
```

Start the adapter with that public key ([instructions](../README.md#run-the-adapter-on-its-own)), then pass the receipt key it prints as `--receipt-public-key`. The adapter URL defaults to `http://127.0.0.1:8790`; use `--mesh-url` to change it.

| Command | What it does |
| :--- | :--- |
| `discover` | Lists the adapter's tools |
| `quote [--user-id] [--direction] [--amount-in]` | Requests a quote |
| `convert [FILE\|-] [--idempotency-key]` | Submits a `ConversionRequest` that the owner has approved |
| `status CONVERSION_ID` | Looks up a conversion |
| `flow` | Runs the steps of `agent_caller.py`, including the calls that must be refused. Run it from the repository root |

`quote`, `convert` and `status` print the verified receipt as JSON. The exit status is 0 for a `completed` receipt, 1 for any other outcome and 2 for wrong usage. For `status`, `completed` means only that the lookup worked, so read `state`.

If `convert` gets no usable answer, the conversion may still have settled. Check `status`, or retry with the same file and the idempotency key printed on stderr.

## Use it in an iOS app

1. Run `fetch-meshkit.sh`.
2. In Xcode, choose **File > Add Package Dependencies > Add Local**, select `examples/meshkit/ios` and add `MW3MeshKitClient` to the app target. For a direct `swiftc` build, see [`AppA/build.sh`](../../ios/AppA/build.sh), which statically links the two Swift modules.
3. To reach an adapter on the same Mac from a simulator, set `NSAllowsLocalNetworking` under `NSAppTransportSecurity`. Other hosts must use HTTPS.

```swift
import MW3MeshKitClient

let client = try MeshAgentClient(
    endpoint: adapterURL, receiptPublicKey: pinnedReceiptKey, privateKey: agentKey, installID: installID
)
let receipt = try await client.quote(userID: "user-demo", direction: "outbound", amountIn: "1000")
guard receipt.status == "completed" else { /* read receipt.result["error_code"] */ return }
```

Outside the demo, keep the agent's key in the Keychain and reuse the same `installID`. Use the verified `quote_json` to prepare the approval request for the wallet; never put the owner's key in the agent app.

## Wire compatibility

- **Envelopes need no conversion.** `encodedForURLScheme()` in MeshKit's Swift SDK produces the same base64, sorted-keys JSON as the Python SDK. Swift writes `/` as `\/`, but the signature covers the decoded values, not the JSON bytes.
- **The MCP framing is our code.** The Swift SDK has no MCP module, so [`ToolCall.swift`](./Sources/MW3MeshKitClient/ToolCall.swift) mirrors the Python SDK's `mcpv2.py`.
- **MeshKit does the signing and verification.** Requests use `MeshSignedRequestCrypto`. Receipts use `MeshPendingReceiptStore`, which matches the receipt to the request and calls `MeshReceiptVerifier`.
- **Swift is stricter about receipts.** It rejects a result value that is empty, starts or ends with whitespace, or contains a control character. The Python SDK accepts these. An adapter answer such as an empty `error_detail` would therefore fail verification here.

The tests check envelopes signed by the Python SDK. After changing `mesh_ids.py` or the MeshKit commit, regenerate them with `examples/meshkit/.venv/bin/python examples/meshkit/ios/make_fixture.py`. The other direction, Swift requests accepted by Python, is covered by `run.sh`.

## Limitations

- Tool lists and rejections such as `replay_detected` are not signed. Only receipts are.
- The adapter checks the partner's Ed25519 signature on the receipt before it answers. This client does not check `partner_receipt_json` again.
- The app and key IDs are fixed in [`MeshIDs.swift`](./Sources/MW3MeshKitClient/MeshIDs.swift). They match the adapter's single-caller mode (`--caller-public-key`). A `--callers` file can list this app too, as long as the IDs match.

## Attribution

Uses the MeshKit Swift SDK (https://github.com/Q00/meshkit), MIT License, Copyright (c) 2026 MeshKit contributors, created by 이재규 교수 (Q00). MeshKit is fetched at commit `44a364c03c5651d260c5b11fc06ce5747d8ac252` and is not vendored.
