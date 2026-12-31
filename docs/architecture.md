**Language:** English | [한국어 (Korean)](./architecture.ko.md)

# mobile-web3 architecture

mobile-web3 is an open-source App2App SDK where AI agents can only request conversions between in-app points and a KRW stablecoin, and only the owner can approve them. Its x402 v2 native-coin payments can also be used on their own.

> This is an independent Apache-2.0 prototype, not affiliated with or endorsed by Maroo (Hashed Open Finance). All partner apps are fictional, and no real funds move.

**Contents**

1. [Agent requests, owner approves](#1-agent-requests-owner-approves)
2. [Information flow and policy](#2-information-flow-and-policy)
3. [Bidirectional conversion](#3-bidirectional-conversion)
4. [OKRW settlement](#4-okrw-settlement)
5. [x402 v2 native payments](#5-x402-v2-native-payments)
6. [MCP server](#6-mcp-server)
7. [Agent-to-agent requests](#7-agent-to-agent-requests)
8. [Allowlisted phone control](#8-allowlisted-phone-control)
9. [Packages](#9-packages)
10. [What has been tested](#10-what-has-been-tested)
11. [Known limits](#11-known-limits)
12. [App2App Protocol v1 mapping](#12-app2app-protocol-v1-mapping)

---

## 1. Agent requests, owner approves

```
 Agent                      Coordinator                     Owner
   |                             |                            |
   |-- 1. get quote ------------>|  nothing moves             |
   |<- 2. consent payload -------|                            |
   |                             |                            |
   |-- 3. ask for approval ---------------------------------->|
   |                             |      4. review and sign    |
   |<- 5. one-time approval ----------------------------------|
   |                             |                            |
   |-- 6. convert + approval --->|                            |
   |                             |  7. check quote and policy |
   |                             |  8. move points and OKRW   |
   |<- 9. signed receipt --------|                            |
```

| Role | Can | Cannot |
| :--- | :--- | :--- |
| Agent | Read balances, get quotes, submit requests | Sign an approval or change an approved quote |
| Owner | Approve one exact quote | Approve in advance or without limits: each approval covers one quote, once, and expires |
| Coordinator | Run a conversion the policy allows | Convert without a policy decision of `allow` |
| Partner app | Set rates and caps, hold and credit its own points | Move the user's OKRW |

The approval binds the direction, app, quote ID, amounts, rate, recipient or payer, agent ID, and expiry. If any of these changes, verification against the stored quote and request fails.

This guarantee depends on **where the owner's key lives**. The agent and server need only the owner's EVM address. Some local demos hold the signing key in the same process so they can run as one program. That is a simulation shortcut, not a deployment model.

### Structured calls come first

Partner apps expose a typed interface, `PartnerValueApp`. The SDK never moves value by operating another app's screen: `App2AppRouter` refuses value-moving actions that lack a structured handler, and phone control blocks them separately ([section 8](#8-allowlisted-phone-control)).

To connect your own app, see the [custom partner app example](../examples/custom-partner-app/README.md).

---

## 2. Information flow and policy

Both layers live in `packages/policy-ifc`. Their decisions are deterministic code; no model is involved.

### Before the model: filter context

`filterContextForModel` checks the sensitivity label on each context item before a prompt is built.

| Label | Default |
| :--- | :--- |
| `public`, `internal` | Passed to the model |
| `private`, `secret`, `health`, `payment`, `credentials` | Replaced with `[REDACTED:<label>]` |

Each decision is written to an audit log. The filter relies on correct labels; it does not inspect the text for secrets.

### Before an action: evaluate policy

`PolicyEngine.evaluateActionPolicy` checks a request in this order:

1. Refuse covert operation, lock-screen bypass and OS-protection bypass. No approval overrides this.
2. For payments, require a positive amount within the per-transaction and rolling-period limits.
3. For `payment`, `send` and `delete`, require an owner approval.
4. Verify the v1 EIP-712 approval: pinned owner and domain, unused nonce, valid deadline, and matching agent, direction, recipient, amounts and quote hash.
5. Mark the approval as used and record the spend.

`read`, `navigate` and `input` are allowed without approval. Any other action type requires approval, but the engine has no path that grants it, so those requests never proceed. If the evaluator throws, the coordinator refuses the conversion.

An approval is used up when policy accepts it, even if a later step fails. A retry after such a failure may need a new approval.

---

## 3. Bidirectional conversion

`ConversionCoordinator` in `packages/app2app` handles both directions.

### Balances

| Balance | Meaning |
| :--- | :--- |
| `available` | Can be converted to OKRW |
| `bonus` | Promotional points, spendable only inside the app |
| `held` | Reserved for an outbound conversion in progress |

An inbound conversion adds the base amount to `available` and any promotion to `bonus`. Because `bonus` can never be converted out, a user cannot profit by cycling through the promotion. The coordinator also refuses to register an app whose base rates would return more than was put in.

### Checks before value moves

| Situation | Result |
| :--- | :--- |
| Same idempotency key and same request | One execution; every caller gets the same result |
| Same key, different request | `IDEMPOTENCY_KEY_CONFLICT` |
| Same quote, different key | `QUOTE_ALREADY_USED` |
| Expired quote | `QUOTE_EXPIRED` |
| Missing, wrong or reused approval | Refused by policy |

If a request fails before value moves, its reservation is dropped and the caller can try again.

### Outbound: points to OKRW

```
hold points -> settle OKRW to the user
                 |- succeeded ----------> commit the hold  -> receipt
                 |- confirmed failure --> release the hold -> receipt
                 `- outcome unknown ----> keep the hold, mark for reconciliation
```

### Inbound: OKRW to points

```
pay OKRW into the app pool -> credit points
                                |- succeeded ----------> release escrow, if used -> receipt
                                |- confirmed failure --> refund OKRW             -> receipt
                                `- outcome unknown ----> keep the payment, mark for reconciliation
```

### When the outcome is unknown

A timeout does not prove that a payment failed. Refunding at that point could pay twice, so the coordinator first asks the settler (`getOutboundSettlementStatus`) or the partner app (`getCreditStatus`) what happened.

- If the answer is clear, it completes or reverses the conversion.
- If the answer is `unknown`, or the original error was ambiguous and no success is found, it returns `needsReconciliation: true` and leaves the value in place. Call `reconcileOutbound` or `reconcileInbound` later.
- If no lookup is implemented and the error was not ambiguous, it treats the step as failed and reverses it.

Implement both lookups. Throw an error with `ambiguous: true` when a call may have gone through.

Two cases need manual handling in this version:

- **Inbound payment errors.** Any error from `payIntoAppPool` is reported as `PAYMENT_FAILED`, with no status lookup. Check the settler before assuming no OKRW moved.
- **Commit errors after settlement.** `COMMIT_FAILED_AFTER_SETTLEMENT` means the user received OKRW while the points are still held. There is no automatic recovery and no receipt.

### Receipts

Receipts are signed with Ed25519 and contain hashes of the request and response, the approval nonce and a timestamp. Check them with `verifyReceipt`, and pass the expected public key to confirm who signed. Requests refused before value moves have no receipt.

Ed25519 authenticates partner receipts or transport messages; it does not authorize conversions.

---

## 4. OKRW settlement

### OKRW is a native coin

On Maroo, OKRW is the gas coin, not an ERC-20 token. 1 OKRW is 10^18 wei.

- On-chain code uses `msg.value`, `address(this).balance` and `call{value:}`.
- Off-chain code uses `eth_getBalance`.
- The `IOkrw` precompile (`0x0410000000000000000000000000000000001000` on Maroo testnet) provides `getParams()` and a privileged `mint()`. It is not used for balances or transfers.
- The `IAgent` precompile (`0x0410000000000000000000000000000000004000` on Maroo testnet) provides the ERC-8004 registry addresses.

Chain ID, RPC URL and addresses come from `MAROO_*` environment variables, because testnet resets can change them.

### Settlers

The coordinator moves OKRW through the `OkrwPoolSettler` interface.

| Implementation | Package | Where it runs |
| :--- | :--- | :--- |
| `LocalOkrwSimulatorSettler` | `mcp-server` | In memory |
| `SimulatorPoolSettler` over `MarooLocalSimulatorAdapter` | `demo`, `web3-settlement` | In memory |
| `OkrwConversionPoolClient.toOkrwPoolSettler()` | `web3-settlement` | An EVM chain; tested on Anvil |

The on-chain adapter needs `getOwnerApproval` for a new outbound payment. The coordinator also verifies a v1 EIP-712 approval, but its signed conversion ID comes from the quote, whereas the adapter derives its ID from the idempotency key. The pool approval must also use the actual chain and pool address and express the payout in wei. The coordinator does not forward or rewrite its approval; the callback must return an owner-signed approval bound to the same conversion and the pool's expected fields. If none is supplied, settlement fails with `OWNER_APPROVAL_REQUIRED`; there is no unsigned fallback.

The adapter's status lookup does not match the interface yet: it returns `{ isSettled, recipient, amount }` where the coordinator expects `{ status, txHash }`. Without a wrapper, a failed outbound settlement stays pending and `reconcileOutbound` cannot resolve it.

### Pool contract

`contracts/src/OkrwConversionPool.sol` holds an issuer's OKRW liquidity and escrows inbound payments.

| Role | Functions |
| :--- | :--- |
| Issuer (fixed at deployment) | `fund`, `withdraw`, `setCoordinator`, `setMaxPerTx`, `setPaused` |
| Coordinator | `settleOutboundWithOwnerApproval`, `releaseInbound`, `refundInbound` |

```
Outbound   settleOutboundWithOwnerApproval(approval, signature)

Inbound    depositInbound(conversionId, payer)     None -> Escrowed
             |- releaseInbound(payer, conversionId)  Escrowed -> Released (joins pool liquidity)
             `- refundInbound(payer, conversionId)   Escrowed -> Refunded (returned to the payer)
```

- Inbound escrow is scoped to `(payer, conversionId)`. Use `getInboundEscrow(payer, conversionId)`, or `escrows(inboundEscrowKey(payer, conversionId))` for the raw record. Only the named payer or the coordinator can fund that pair.
- Escrowed funds are excluded from liquidity, so they cannot be withdrawn or paid out.
- Every outbound payment needs an EIP-712 signature from `approval.owner`, and only the coordinator can submit it. The signature covers all approval fields, and its domain binds the chain, contract and partner.
- `approval.agent` is signed but is not compared with the caller, because the agent requests conversions and has no authority to settle them.
- The contract does not know which owner belongs to which account or quote. It trusts the coordinator for that.
- An outbound conversion ID works once; an inbound ID works once per payer. A repeat reverts with `DuplicateConversion`. Each owner nonce also works once.
- State is recorded before OKRW is sent, and `withdraw`, `settleOutboundWithOwnerApproval` and the escrow functions are guarded against reentrancy.

---

## 5. x402 v2 native payments

`packages/web3-settlement` can charge for an HTTP resource in a chain's native coin. It does not need the App2App packages. It implements the x402 v2 `exact` scheme with `assetTransferMethod: "transaction-proof"`, `paymentFlow: "upfront"` and `bindingMode: "signature"`.

```
 Client                         Resource server                 EVM chain
   |-- GET /resource ----------------->|                            |
   |<- 402 + PAYMENT-REQUIRED ---------|                            |
   |-- native coin transfer --------------------------------------->|
   |-- GET + PAYMENT-SIGNATURE ------->|                            |
   |                                   |-- verify transfer -------->|
   |                                   |   record payment as used   |
   |<- 200 + PAYMENT-RESPONSE ---------|                            |
```

The asset is the ERC-7528 native address, `0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE`. The client signs a binding (RFC 8785 JSON, EIP-191 signature) that ties the transaction to the payer, payee, amount, network and request hash. A third party therefore cannot claim someone else's transfer.

`X402NativeFacilitator.settle` works in this order:

1. **Structure.** Scheme, method, flow, binding mode, payload shape and timeout match the server's own requirements.
2. **Signature.** EIP-191, or ERC-1271 for contract wallets.
3. **Transfer.** The transaction succeeded, sender and recipient match, the value is sufficient and the payment is recent enough.
4. **Finality.** With too few confirmations it returns `settlement_pending` and records nothing. The client retries with the same payload and does not pay again.
5. **Single use.** It records `network:transactionId:payTo:payer` atomically. A repeat returns `duplicate_settlement`.

The default store is SQLite, so used payments survive a restart on one host. `InMemoryConsumptionStore` is for tests only.

**Not implemented:** the `/supported` endpoint, `commitment` and `instrument` binding modes, ERC-20 transfers, internal transfers made by contracts, computing request hashes in the middleware, the `payment-identifier` extension, excluding other payment methods that share a `payTo`, and a store shared across hosts. This is not a complete implementation of the specification; the [README](../README.md#spec-compliance-transaction-proof-evm) has the full list.

x402 payments do not go through the owner approval in section 1. The client pays from the wallet it is given, so set `maxAmountWei` and `allowedPayTo` when an agent uses it.

---

## 6. MCP server

`packages/mcp-server` gives MCP hosts the agent side of section 1.

| Tools | Effect |
| :--- | :--- |
| `list_apps`, `get_balance` | Read only |
| `get_outbound_quote`, `get_inbound_quote` | Return the v1 `quote` and unsigned `approvalRequest` context |
| `request_outbound_conversion`, `request_inbound_conversion` | Convert with a signed v1 EIP-712 `OwnerApproval` passed as `approval` |
| `reconcile_conversion` | Resolve an unknown outcome |

The bundled `mobile-web3-mcp` command pins the owner's EVM address via `--owner-address[-file]` or `MOBILE_WEB3_OWNER_ADDRESS[_FILE]`. Without one, quotes still work but every conversion is refused. The owner signs elsewhere with `mobile-web3-owner-signer`, and the coordinator verifies the signature against the pinned address.

---

## 7. Agent-to-agent requests

`packages/a2a` lets a personal agent send quote and conversion requests to another agent over A2A JSON-RPC, using `@a2a-js/sdk`. It accepts A2A 1.0 and 0.3 methods.

Each request carries an Ed25519-signed envelope: in the message for new tasks, or in the `x-mobile-web3-envelope` header when reading or canceling one. For a conversion, the server checks:

1. Envelope method and recipient
2. Sender allowlist, if configured, and signature
3. Timestamp and nonce, to block replays
4. Per-request limit
5. Owner approval: v1 EIP-712 signature, pinned owner and domain, expiry, agent binding, and a deployment-specific quote check
6. Rolling spending limit for the sender

Reading or canceling a task is limited to the agent that created it. Conversion requires both a trusted owner address and a quote-binding verifier. The server checks approval replay separately from transport replay. If a coordinator performs settlement, it still verifies and consumes the approval itself.

---

## 8. Allowlisted phone control

`packages/phone-control` is a fallback for reading and navigating apps without a structured interface. It is not a conversion path.

> The demo and tests use a mock driver or injected clients. The `mobile-mcp` driver has not been tested on a real phone.

- **Default deny.** Apps, elements and actions must be listed, and screens can be restricted. Raw coordinate taps are off by default. Violations fail with `DENY_ALLOWLIST_VIOLATION`.
- **Locked means stop.** `MobileMcpDriver` treats the device as locked if the screen cannot be read, is empty or shows a lock-screen indicator.
- **No value transfer.** Payment and conversion wording is refused with `DENY_SCREEN_CONTROL_VALUE_TRANSFER`. This keyword check can miss phrasing, so the allowlist remains the main boundary.
- **Masking.** Fields marked sensitive are masked before the planner sees the screen.

---

## 9. Packages

| Path | Role | Main dependencies |
| :--- | :--- | :--- |
| [`packages/app2app`](../packages/app2app/README.md) | Partner interface, coordinator, receipts, sample apps | None |
| [`packages/policy-ifc`](../packages/policy-ifc/README.md) | Context filter, owner approvals, policy engine | None |
| [`packages/web3-settlement`](../packages/web3-settlement/README.md) | OKRW settlement and x402 | `viem`, `@maroo-chain/viem`, `@x402/core` |
| [`packages/mcp-server`](../packages/mcp-server/README.md) | MCP tools and stdio command | `@modelcontextprotocol/sdk`, `zod` |
| [`packages/a2a`](../packages/a2a/README.md) | Agent-to-agent server and client | `@a2a-js/sdk` |
| [`packages/phone-control`](../packages/phone-control/README.md) | Restricted screen fallback | `@mobilenext/mobile-mcp`, `@modelcontextprotocol/sdk` |
| [`packages/shared`](../packages/shared/README.md) | Shared types and hashing | None |
| [`packages/demo`](../packages/demo/README.md) | Command-line and web demos | Workspace packages |
| `contracts/` | `OkrwConversionPool.sol` | Foundry for build and tests |

---

## 10. What has been tested

| Environment | Coverage |
| :--- | :--- |
| Anvil (local EVM) | Pool settlement, escrow release and refund, coordinator conversions, and x402 from the 402 response to the paid response |
| Maroo testnet | [`OkrwConversionPool`](https://explorer-testnet.maroo.io/address/0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF) deployed and source-verified on chain ID `4100101`. Owner-approved outbound settlement and replay refusal ran there. Level 1 conformance ran only on the old, retired contract; see the [deployment record](./deployments/maroo-testnet.md). Escrow, inbound conversions and x402 have not run on Maroo testnet. Read-only checks of balance and ERC-8004 registry code ran before the 2026-12-30 reset |
| In memory | Partner apps, ledgers, the MCP runtime and the mock phone |

The Anvil tests are skipped if `anvil` or the compiled contract artifacts are missing.

---

## 11. Known limits

- **Fictional apps only.** `ValueAppManifest.fictional` is fixed to `true`, so real partner apps cannot be registered.
- **State is in memory.** Approvals, spending totals, idempotency records and pending conversions are lost on restart. Only the x402 store is durable, and only on one host. Production needs shared storage and distributed locking.
- **In-process signers are for demos.** The `ApprovalAuthority` signer holds a private key; a deployment should instead give the policy engine an `ApprovalVerifier` configured with the owner's address and deployment domain.
- **On-chain reconciliation is incomplete.** See [section 4](#4-okrw-settlement).
- **Maroo testnet only.** The contract is unaudited and is not deployed to any mainnet. A future testnet reset would erase the deployment; see the [deployment record](./deployments/maroo-testnet.md).
- **Regulatory review is required.** Korean rules on game-currency exchange, electronic financial transactions and virtual-asset user protection may apply.

---

## 12. App2App Protocol v1 mapping

The protocol `mobile-web3-app2app/v1` has three parts:

- [`docs/spec/v1/`](./spec/v1/SPEC.md) is the normative specification, with [OpenAPI](./spec/v1/openapi.yaml) and [JSON Schemas](./spec/v1/schemas/).
- `@mobile-web3/protocol` is the shared code form of the v1 messages and rules.
- `@mobile-web3/conformance` checks a partner HTTP server against the specification.

The packages share the v1 owner approval envelope. This table shows where other interfaces still differ.

| Existing component | v1 counterpart | Difference today |
| :--- | :--- | :--- |
| `@mobile-web3/shared` | Message types and hashing in `protocol` | Shares v1 `OwnerApproval`; other internal SDK types may differ |
| `@mobile-web3/app2app` | Quotes, conversion lifecycle, receipts, partner HTTP API | In-process `PartnerValueApp` calls, with its own statuses and error codes |
| `@mobile-web3/mcp-server` | MCP binding | v1 EIP-712 `approval`; simulation ledger and tool-specific errors |
| `@mobile-web3/a2a` | A2A binding | v1 EIP-712 owner approval inside an Ed25519 transport envelope |
| `@mobile-web3/web3-settlement` | Settlement; optional x402 payments | x402 is separate from owner approval |
| `OkrwConversionPool.sol` | On-chain settlement and escrow | Verifies the EIP-712 approval for outbound payments, but trusts its coordinator to match the owner and quote. Inbound approvals are not verified |

The closest lifecycle states are:

| Existing step | v1 state |
| :--- | :--- |
| Outbound `hold` → `settle` → `commit` | `HELD` → `SETTLING` → `SETTLED` |
| Outbound `release` | `RELEASED` |
| Inbound `depositInbound` → `credit` → `releaseInbound` | `ESCROWED` → `SETTLING` → `SETTLED` |
| Inbound `refundInbound` | `REFUNDED` |
| `pending_reconciliation` | Remains `SETTLING` until the outcome is known |

The names overlap in one place: `releaseInbound` completes a conversion, while the v1 state `RELEASED` means a hold was returned. The coordinator has no equivalent yet for `REVERSAL_PENDING` or `REVERSED`.
