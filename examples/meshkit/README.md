# MeshKit example

An agent app calls a partner over [MeshKit](https://github.com/Q00/meshkit), an app-to-app trust layer for MCP. MeshKit proves which app is calling and signs each receipt. The owner's EIP-712 signature is still the only thing that can authorize a conversion.

By default everything runs locally with public test keys and simulated balances. `--maroo` settles on the [Maroo testnet](#maroo-testnet-run) instead. No real funds move in either mode.

```text
agent_caller.py --signed MCP call--> partner_mesh_server.py --HTTP--> examples/partner-server
      |         <--signed receipt---                                  verifies the owner's
      | quote                                                         approval, then settles
      v
owner_sign.ts (stands in for the owner's wallet app)
```

## Run it

Requires [uv](https://docs.astral.sh/uv/), Git and the repository's usual Node.js and pnpm versions. From the repository root:

```bash
pnpm install
pnpm demo:meshkit   # the full flow
pnpm demo:meshkit:maroo   # the same flow, settled on the Maroo testnet
pnpm test:meshkit   # the tests, all local
```

`setup.sh` creates `examples/meshkit/.venv` with Python 3.13 and installs MeshKit from a pinned commit, because MeshKit has no PyPI release. `pnpm test` does not run these tests.

| Step | Expected result |
| :--- | :--- |
| a. Request a quote | Verified receipt with the quote |
| b. Convert without the owner's approval | Partner refuses: `MW3_INVALID_SCHEMA` |
| c. Convert with the owner's approval | Verified receipt: `completed`, state `SETTLED` |
| d. Replay the same MeshKit request | MeshKit rejects: `replay_detected` |
| e. Reuse the approval in a new MeshKit request | Partner refuses: `MW3_NONCE_REPLAY` |
| f. Change the arguments after signing | MeshKit rejects: `payload_hash_mismatch` |

The tests also cover an approval forged with the agent's key, which the partner refuses with `MW3_INVALID_SIGNATURE`.

## Maroo testnet run

`pnpm demo:meshkit:maroo` (or `bash examples/meshkit/run.sh --maroo`) replaces the example partner with [`scripts/maroo-testnet/partner-testnet.ts`](../../scripts/maroo-testnet/partner-testnet.ts), on a free loopback port. That partner pays 1,000 points out as 10 tOKRW from the pool on chain 4100101. Configure it to use the hardened pool [`0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd`](https://explorer-testnet.maroo.io/address/0xAA1098129c39e8d15bf48E7Cc389be187bA18eCd), which requires partner owner registration and supports ERC-1271 approvals. It needs the pool coordinator's key in `~/.mobile-web3/maroo-testnet.env`, and every run spends testnet tOKRW.

> **Check the pool balance first.** Each run pays out 10 tOKRW. The hardened pool held 99.8 tOKRW after its 2026-12-31 KST script run; the previous pool held 0.6 tOKRW after its own re-run. See the [deployment record](../../docs/deployments/maroo-testnet.md). The MeshKit demo has not been run on the hardened pool.

The flow differs from the table above in two places:

- **Step c.** Settlement runs in the background, so `convert` returns `pending` with state `APPROVED`. The agent then polls `mobileweb3.status` for up to 180 seconds. It reports success only for a verified partner receipt that says `SETTLED` and has a transaction hash.
- **Step h.** The agent submits the settled conversion again with the same idempotency key. The partner returns its **original response** (same receipt ID, state `APPROVED` as first accepted) and sends no second transaction. `run.sh` checks that the partner settled exactly once. With a new idempotency key, the partner refuses with `MW3_NONCE_REPLAY` (step e).

Both recorded runs below, from 2026-12-30, used the [old contract](https://explorer-testnet.maroo.io/address/0x8aFeCa0CE112fc7B142f36A2400073C6D3eAb732), which includes the unsigned `settle` and is [retired](../../docs/deployments/maroo-testnet.md#old-contract-retired). First run:

| | |
| :--- | :--- |
| Conversion | `0x4ea3f3c341599837bb9b78b996fba0dc3e08cdef58c2f2ad5962231174763b38` |
| Transaction | [`0x7a242ae9edd1b88afd3c94c023470d93ae0c8dd240d26adaeee022e9f94244d8`](https://explorer-testnet.maroo.io/tx/0x7a242ae9edd1b88afd3c94c023470d93ae0c8dd240d26adaeee022e9f94244d8) |
| Block | 25819 |

A second run, after the pool had been topped up with 20 testnet tOKRW ([funding transaction](https://explorer-testnet.maroo.io/tx/0xfe44b7924721ef19564215e364d60c54e47d9f4aa78e86d8599fac50145f8120)), settled conversion `0x2b7dab4ba793ed5840b2bba6cae641aabc828c667d7f267544a88683b4baefb1` in block 27335: [`0x699024423bacf1c4409235c6539efd50451b7b13f262c2df801a0a57192a0d4b`](https://explorer-testnet.maroo.io/tx/0x699024423bacf1c4409235c6539efd50451b7b13f262c2df801a0a57192a0d4b). The first run paid out the pool's last 10 tOKRW, so the pool must hold enough tOKRW before a run.

The tOKRW goes to a public Anvil address, so anyone can take it.

## Who is trusted for what

| Question | Answered by |
| :--- | :--- |
| Which app is calling, and is the request intact and new? | MeshKit request signature, payload hash and nonce |
| Did the owner approve this exact conversion? | **Only** the owner's EIP-712 signature, verified by the partner server |
| May this app ask about this user? | The adapter's `--callers` file |
| Did the partner report this state? | The partner's Ed25519 receipt signature, verified by the adapter |
| Did this answer come from the adapter, for this request? | MeshKit receipt signature |

- **A MeshKit signature is not an approval.** It identifies the agent's app. The adapter forwards the conversion request unchanged and reports what the partner decides.
- **MeshKit's consent flag is not used.** `user_approved` is `False` for every capability. MeshKit's built-in `spend:money` risk requires that flag, so the adapter uses its own risk labels instead. As a result, MeshKit's budget check is not used either; limits belong to the partner.
- **Caller keys are pinned at startup.** This example has no signed app registry, so the operator passes each agent's public key to the adapter.
- **The wallet pins the partner.** `owner_sign.ts` takes the chain ID and contract from its own configuration, not from the agent. `--maroo` selects the wallet's pinned Maroo entry. The wallet refuses quotes from any other partner and recomputes the quote hash before signing.

### Two replay defenses

Each layer has its own nonce and stops a different replay:

| | MeshKit envelope nonce | EIP-712 `OwnerApproval` nonce |
| :--- | :--- | :--- |
| Stops | The same signed MeshKit request sent again | The same owner approval used again, even in a new MeshKit request |
| Enforced by | `partner_mesh_server.py`, with SQLite, **before** it calls the partner | The partner server, and on-chain `OkrwConversionPool.usedOwnerNonces` |
| Error | `replay_detected` | `MW3_NONCE_REPLAY` from the partner; `NonceAlreadyUsed` from the contract |
| Exercised by | `EnvelopeReplayTest` in [`test_meshkit_adapter.py`](./test_meshkit_adapter.py) | Step e above, and **Try replay** in the [iOS demo](../ios/) |

`EnvelopeReplayTest` captures the exact HTTP bytes of a signed quote and a signed conversion, then sends them again, both to the same adapter and after a restart with the same database. Each replay is rejected and the partner receives no request. The rejection is a JSON-RPC error (`-32602`) with HTTP status 200.

**Try replay** does not test the envelope nonce. It reuses the owner's approval, and any MeshKit request that carries it is newly signed with a fresh nonce.

## Capabilities

All payload and result values are strings.

| Tool | Payload | Result |
| :--- | :--- | :--- |
| `mobileweb3.quote` | `user_id`, `direction`, `amount_in` | Quote fields, `chain_id`, `verifying_contract`, and `quote_json` for the wallet |
| `mobileweb3.convert` | `conversion_request_json`, `idempotency_key` | `conversion_id`, `state`, `receipt_id`, `partner_receipt_json`, `partner_receipt_verified` (`"true"`), and `tx_hash` if there is one |
| `mobileweb3.status` | `conversion_id` | Same as `convert` |

| Receipt status | Meaning |
| :--- | :--- |
| `completed` | For `convert`, the partner returned a `SETTLED` receipt. For `status`, only the lookup succeeded, so read `state` |
| `pending` | The conversion exists but has not settled |
| `refused` | The request was refused. See `error_code` |
| `failed` | The conversion ended without settling, or the partner reported a settlement error. Check `mobileweb3.status` |
| `unknown` | No usable or verifiable answer from the partner. The conversion may have settled |

After `unknown`, check `mobileweb3.status`, or send a new MeshKit request with the **same** `conversion_request_json` and `idempotency_key`. The partner then returns the original result instead of converting twice.

Error codes that start with `MW3_` come from the partner. The adapter adds its own:

| `error_code` | Status | Meaning |
| :--- | :--- | :--- |
| `ADAPTER_INVALID_PAYLOAD` | `refused` | The payload has the wrong fields or format |
| `ADAPTER_FORBIDDEN` | `refused` | This caller may not access that user or conversion |
| `ADAPTER_PARTNER_RECEIPT_INVALID` | `unknown` | The partner's receipt has no valid signature. Its contents are not passed on |
| `ADAPTER_OUTCOME_UNKNOWN` | `unknown` | Any other case without a usable answer |

## Run the adapter on its own

```bash
examples/meshkit/.venv/bin/python examples/meshkit/partner_mesh_server.py \
  --partner-url http://127.0.0.1:<partner port> \
  --caller-public-key <agent public key, base64>
```

It listens on `127.0.0.1:8790`; use `--port` to change that. It prints its receipt public key, which the agent must pin. The matching private key is generated on each start unless `MESHKIT_RECEIPT_SEED` (32 bytes, base64) is set. `agent_caller.py` reads its own key from `MESHKIT_CALLER_SEED` in the same format.

### Several agent apps

`--caller-public-key` trusts one app, with the IDs in `mesh_ids.py`, for **every** user. To trust several apps, or to limit an app to certain users, pass `--callers <file>` instead:

```json
[
  {
    "app_id": "app.example.agent",
    "bundle_id": "com.example.agent",
    "key_id": "agent-key-1",
    "public_key_base64": "<Ed25519 public key>",
    "users": ["user-demo"]
  }
]
```

All fields are required, and two entries cannot share a public key. The adapter reads the file once, at startup.

The adapter picks the entry by the app ID and key ID in the signed envelope. MeshKit rejects unknown callers with `trusted_caller_mismatch`. A known caller gets `ADAPTER_FORBIDDEN` for:

- **Quotes** for a user that is not in `users`.
- **Conversions** whose `userId` is not in `users`. The adapter checks this before it contacts the partner, and treats unreadable JSON and duplicate members the same way.
- **Status** of a conversion that was not submitted through this adapter for one of its users. The answer is the same whether or not the conversion exists.

Partner receipts do not name the user, so the adapter records the user and quote hash of each submitted conversion.

### State

Used nonces and submitted conversions are stored in SQLite, so replays are rejected after a restart and across processes that share the file. The default is `examples/meshkit/.state/nonces.sqlite3`, which Git ignores; use `--nonce-db` to change it. Nonces are deleted after 11 minutes, when their requests are too old to be accepted anyway. Conversion records are kept. `run.sh` uses a temporary file.

### Partner receipts

The adapter passes on a partner receipt only if its Ed25519 signature matches a key in `GET /v1/manifest` that is not revoked. [`verify_receipt.ts`](./verify_receipt.ts) does this with the reference implementation in `packages/conformance`, so the adapter needs Node.js and a built repository. The adapter reads the manifest again for every receipt.

Ed25519 authenticates MeshKit transport and partner receipts; only the owner's v1 EIP-712 approval authorizes a conversion.

## Limitations

- The adapter gets the partner's keys and receipts over the same connection. The signature check catches altered receipts, but not someone who can replace the manifest too. To prevent that, pin the partner's keys.
- Verifying a receipt starts a Node.js process, which is slow. A busy adapter should keep one running.
- If the adapter stops between forwarding a conversion and recording it, callers from a `--callers` file cannot look it up. Submitting it again with the same idempotency key fixes that.
- Deleting the database, or setting the clock back by several minutes, can make a used MeshKit nonce valid again. The partner still refuses to settle a conversion twice.
- Both partners keep balances and conversions in memory, so a restart forgets them.
- Both servers use plain HTTP on loopback. Use TLS and authenticate the adapter to the partner anywhere else.
- The default partner simulates settlement, so there is no transaction hash. The Maroo partner supports only points to OKRW, and no reversals.
- `owner_sign.ts` signs without asking anyone, using a public Anvil key. For a separate wallet app with a confirmation screen, see the [iOS demo](../ios/).

## Files

| File | Purpose |
| :--- | :--- |
| [`partner_mesh_server.py`](./partner_mesh_server.py) | MeshKit mini-app in front of the partner server |
| [`agent_caller.py`](./agent_caller.py) | Agent app that runs the flow above |
| [`owner_sign.ts`](./owner_sign.ts) | Simulated owner wallet, using `packages/conformance` |
| [`verify_receipt.ts`](./verify_receipt.ts) | Verifies partner receipts for the adapter |
| [`mesh_ids.py`](./mesh_ids.py) | App and key IDs shared by both sides |
| [`run.sh`](./run.sh), [`setup.sh`](./setup.sh) | Run the demo; install MeshKit |
| [`test_meshkit_adapter.py`](./test_meshkit_adapter.py), [`test_partner.ts`](./test_partner.ts) | Tests, and a partner with two users for them |

## Swift agent client

[`ios/`](./ios/) is a Swift agent client built on MeshKit's Swift SDK (`meshkit-ios`). It runs the same flow from macOS, and its library targets iOS 15+. See [`ios/README.md`](./ios/README.md).

## Attribution

Transport, discovery and signed receipts use MeshKit (https://github.com/Q00/meshkit), MIT License, Copyright (c) 2026 MeshKit contributors, created by 이재규 교수 (Q00). mobile-web3's App2App design used MeshKit as a reference; this example depends on MeshKit directly and does not vendor its code.

See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
