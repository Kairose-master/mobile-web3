# MeshKit example

An agent app calls a partner over [MeshKit](https://github.com/Q00/meshkit), an app-to-app trust layer for MCP. MeshKit proves which app is calling and signs each receipt. The owner's EIP-712 signature is still the only thing that can authorize a conversion.

Everything runs locally with public test keys and simulated balances. No real funds move.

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
pnpm test:meshkit   # the tests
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

## Who is trusted for what

| Question | Answered by |
| :--- | :--- |
| Which app is calling, and is the request intact and new? | MeshKit request signature, payload hash and nonce |
| Did the owner approve this exact conversion? | **Only** the owner's EIP-712 signature, verified by the partner server |
| Did this answer come from the adapter, for this request? | MeshKit receipt signature |

- **A MeshKit signature is not an approval.** It identifies the agent's app. The adapter forwards the conversion request unchanged and reports what the partner decides.
- **MeshKit's consent flag is not used.** `user_approved` is `False` for every capability. MeshKit's built-in `spend:money` risk requires that flag, so the adapter uses its own risk labels instead. As a result, MeshKit's budget check is not used either; limits belong to the partner.
- **The caller's key is pinned at startup.** This example has no signed app registry, so the operator passes the agent's public key to the adapter.
- **The wallet pins the partner.** `owner_sign.ts` takes the chain ID and contract from its own configuration, not from the agent, and recomputes the quote hash before signing.

## Capabilities

All payload and result values are strings.

| Tool | Payload | Result |
| :--- | :--- | :--- |
| `mobileweb3.quote` | `user_id`, `direction`, `amount_in` | Quote fields, `chain_id`, `verifying_contract`, and `quote_json` for the wallet |
| `mobileweb3.convert` | `conversion_request_json`, `idempotency_key` | `conversion_id`, `state`, `receipt_id`, `partner_receipt_json`, and `tx_hash` if there is one |
| `mobileweb3.status` | `conversion_id` | Same as `convert` |

| Receipt status | Meaning |
| :--- | :--- |
| `completed` | For `convert`, the partner returned a `SETTLED` receipt. For `status`, only the lookup succeeded, so read `state` |
| `pending` | The conversion exists but has not settled |
| `refused` | The request was refused. See `error_code` |
| `failed` | The conversion ended without settling, or the partner reported a settlement error. Check `mobileweb3.status` |
| `unknown` | No usable answer from the partner. The conversion may have settled |

After `unknown`, check `mobileweb3.status`, or send a new MeshKit request with the **same** `conversion_request_json` and `idempotency_key`. The partner then returns the original result instead of converting twice.

## Run the adapter on its own

```bash
examples/meshkit/.venv/bin/python examples/meshkit/partner_mesh_server.py \
  --partner-url http://127.0.0.1:<partner port> \
  --caller-public-key <agent public key, base64>
```

It listens on `127.0.0.1:8790`; use `--port` to change that. It prints its receipt public key, which the agent must pin. The matching private key is generated on each start unless `MESHKIT_RECEIPT_SEED` (32 bytes, base64) is set. `agent_caller.py` reads its own key from `MESHKIT_CALLER_SEED` in the same format.

## Limitations

- Used MeshKit nonces are kept in memory, so a restart forgets them. A replayed conversion still cannot settle twice, because the partner checks its own nonces and idempotency keys.
- The adapter trusts one agent app and allows it to ask about any user or conversion. A real deployment needs per-user access rules.
- The adapter does not verify the partner's own Ed25519 receipt signature. It returns the signed receipt as `partner_receipt_json` so that a caller can verify it against the partner's manifest.
- Both servers use plain HTTP on loopback. Use TLS and authenticate the adapter to the partner anywhere else.
- The reference partner simulates settlement, so there is no transaction hash.
- `owner_sign.ts` signs without asking anyone, using a public Anvil key. For a separate wallet app with a confirmation screen, see the [iOS demo](../ios/).

## Files

| File | Purpose |
| :--- | :--- |
| [`partner_mesh_server.py`](./partner_mesh_server.py) | MeshKit mini-app in front of the partner server |
| [`agent_caller.py`](./agent_caller.py) | Agent app that runs the flow above |
| [`owner_sign.ts`](./owner_sign.ts) | Simulated owner wallet, using `packages/conformance` |
| [`mesh_ids.py`](./mesh_ids.py) | App and key IDs shared by both sides |
| [`run.sh`](./run.sh), [`setup.sh`](./setup.sh) | Run the demo; install MeshKit |
| [`test_meshkit_adapter.py`](./test_meshkit_adapter.py) | Tests |

## Attribution

Transport, discovery and signed receipts use MeshKit (https://github.com/Q00/meshkit), MIT License, Copyright (c) 2026 MeshKit contributors, created by 이재규 교수 (Q00). mobile-web3's App2App design used MeshKit as a reference; this example depends on MeshKit directly and does not vendor its code.

See [THIRD_PARTY_NOTICES.md](../../THIRD_PARTY_NOTICES.md).
