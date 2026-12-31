# @mobile-web3/conformance

Checks whether a partner server correctly implements the Mobile-Web3 App2App Protocol v1 (`mobile-web3-app2app/v1`). It includes a CLI, signed test vectors and an in-memory reference server.

> **Use a test environment.** The suite runs real conversions for a test user. It signs them with the publicly known Anvil keys #0 and #1, so never link those wallets to a real account.

## Check your server

Set up a test user first:

- User ID `user-demo`, or your own ID passed with `--user`.
- Linked owner wallet `0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266` (Anvil account #0).
- At least 2,000 whole points. No other activity should change this balance during the run.

```bash
mobile-web3-conformance https://staging.partner.example --level 2
```

In this repository, after `pnpm build`:

```bash
pnpm --filter @mobile-web3/conformance conformance http://127.0.0.1:8787
pnpm --filter @mobile-web3/conformance conformance --self-test
```

| Option | Meaning |
| :--- | :--- |
| `--level 1\|2` | Highest level to check. Defaults to the level in the manifest, up to 2 |
| `--user <userId>` | Test user. Default `user-demo` |
| `--amount <minor units>` | Points per conversion. Default 100 whole points |
| `--header "Name: value"` | Header sent with every request, for example to authenticate. Repeatable |
| `--self-test` | Check the built-in reference server |
| `--json` | Print the report as JSON |

The exit code is 0 if no check failed, 1 if a check failed and 2 for invalid usage. Skipped checks do not change the exit code, so read the skipped count too.

## Levels

Protocol v1 has a `conformanceLevel` field but does not define the levels yet. This suite uses:

| Level | Covers |
| :--- | :--- |
| 1 | Manifest, balances, quotes, owner approvals, nonces, idempotency, settlement, receipts and errors |
| 2 | Level 1 plus mandates, mandate revocation, cancel and reverse rules, and webhooks |

## What a remote run does not check

- **Webhooks**, unless you call `runConformanceSuite` with a `webhooks` receiver. The CLI skips this check for remote servers.
- **Inbound conversions** (OKRW to points), approval revocation, successful cancellation and quote expiry. The package's own tests cover these on the reference server.
- **Receipt signature bytes.** The suite only checks that `signerKid` is a usable manifest key. See [Open points](#open-points-in-protocol-v1).

## Use it in tests

```ts
import { runConformanceSuite } from "@mobile-web3/conformance";

const report = await runConformanceSuite({ baseUrl: "http://127.0.0.1:8787", level: 2 });
if (report.failed > 0) console.error(report.results.filter((r) => r.status === "failed"));
```

## Test vectors

`generateTestVectors()` returns the same signed vectors on every call. There are three kinds:

| `kind` | How to use it |
| :--- | :--- |
| `owner-approval` | Pass `envelope` and `options` to your verifier and compare with `expected` |
| `http` | Send `steps` in order to a new reference server created with `vectorServerOptions()` |
| `webhook` | Verify `signatureHeader` over `rawBody` at `nowSec` |

## Reference server

`createPartnerServer(options)` serves every `/v1` endpoint using `node:http`. Pass `accounts`, `priceQuote` and `settlement` to connect your own systems, as shown in [`examples/partner-server`](../../examples/partner-server/README.md).

It is a reference, not a deployable service. State is in memory, callers are not authenticated unless you pass `authorize`, and each webhook is sent once without retries.

Behavior to know:

- A quote can be used once.
- A rejected request does not use up its nonce or `Idempotency-Key`. Once a conversion exists, its result is final for that key, even if settlement failed. Try again with a new quote and approval.
- Mandate spending still counts if settlement later fails.

## Open points in protocol v1

The specification does not settle these yet. The reference server makes a choice, and the suite does not fail other servers for choosing differently.

| Question | Choice here |
| :--- | :--- |
| What does a receipt signature cover? | Ed25519 over the RFC 8785 canonical receipt without `signature` |
| How are manifest keys encoded? | Raw 32-byte Ed25519 key as `0x` hex |
| What is `targetId` when revoking an approval? | The approval's `conversionId` |
| Which code covers an approval that does not match the request or quote? | `MW3_INVALID_SCHEMA` |
| Which code covers an unexpected server error? | `MW3_SETTLEMENT_FAILED` |

Those manifest keys verify partner receipts, not owner approvals. Owner approvals use v1 EIP-712; webhook authentication uses HMAC-SHA256.

## Development

```bash
pnpm --filter @mobile-web3/conformance build
pnpm --filter @mobile-web3/conformance test
```

Built on [viem](https://github.com/wevm/viem) (MIT license). Error format: [RFC 9457](https://www.rfc-editor.org/info/rfc9457/). Signatures: [EIP-712](https://eips.ethereum.org/EIPS/eip-712).
