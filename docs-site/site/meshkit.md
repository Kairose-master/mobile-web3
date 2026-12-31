# MeshKit adapter

[MeshKit](https://github.com/Q00/meshkit) signs app-to-app MCP requests and receipts. In this example, `agent_caller.py` sends a signed request to `partner_mesh_server.py`, which calls the partner over HTTP and verifies its Ed25519 receipt. The adapter's signature authenticates its response; only the owner's separate EIP-712 signature authorizes the exact conversion.

## Run locally

Install the root dependencies first. The Python demo requires Git and `uv` in addition to Node.js and pnpm. From the repository root:

```bash
pnpm demo:meshkit
pnpm test:meshkit
```

The setup script uses Python 3.13 and a pinned MeshKit commit. The demonstration returns a verified quote, refuses a request without approval, and returns `completed` with `SETTLED` for an approved conversion. A repeated MeshKit request returns `replay_detected`. Submitting a used owner approval in a new envelope returns `MW3_NONCE_REPLAY`. These are different replay boundaries.

The tools are `mobileweb3.quote`, `mobileweb3.convert`, and `mobileweb3.status`. If the outcome is `unknown`, check status or retry with the same conversion JSON and partner idempotency key in a new MeshKit envelope. Do not assume the prior call failed. Caller keys are pinned at startup; the adapter's SQLite replay state does not make the partner's in-memory ledger durable.

## iOS MeshKit mode

On an Apple silicon Mac with Xcode, an iOS 17+ Simulator runtime and Foundry, install the Python adapter prerequisites above, then run from the root:

```bash
pnpm demo:ios:meshkit
```

This starts local Anvil (chain `31337`), the partner and the adapter, and installs both simulator apps. The scripted test rejects, quotes again, signs in MW3 Wallet, settles, and verifies a refused replay. MW3 Partner shows **MeshKit · signed calls**. The owner key stays in MW3 Wallet. The plain `pnpm demo:ios` uses HTTP only; `bash examples/meshkit/ios/run.sh` runs the separate macOS Swift agent without a simulator.

## Testnet distinction

`pnpm demo:meshkit:maroo` is not read-only. It needs a configured coordinator and pays out 10 tOKRW from a funded pool. The repository's recorded MeshKit runs used the retired contract; the example has not been run on the current pool. See [Maroo testnet](./maroo-testnet.md).

[Python adapter source guide](https://github.com/Kairose-master/mobile-web3/blob/main/examples/meshkit/README.md) · [Swift and simulator guide](https://github.com/Kairose-master/mobile-web3/blob/main/examples/meshkit/ios/README.md)
