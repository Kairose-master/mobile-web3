# Custom partner app

This example connects a new loyalty program to the App2App SDK. An agent can request a conversion between in-app points and OKRW in either direction, but nothing moves until the owner signs that exact quote.

BeanBrew is a fictional cafe. Everything runs in memory: no keys to configure, no network and no real funds.

## Run it

From the repository root:

```bash
pnpm install
pnpm build
pnpm exec tsx examples/custom-partner-app/run.ts
```

The script runs the conformance checks, converts 2,000 BEAN to 200 OKRW, then converts 100 OKRW to 1,000 BEAN plus 50 bonus BEAN. It exits with a non-zero code if anything is off.

| File | Purpose |
| :--- | :--- |
| [`partner-app.ts`](./partner-app.ts) | `BeanBrewPointsApp`, a minimal `PartnerValueApp` |
| [`conformance.ts`](./conformance.ts) | `checkPartnerValueApp`, reusable checks for any implementation |
| [`run.ts`](./run.ts) | Both conversions with owner approval |

The files import built packages by relative path because `examples/` is not a workspace package. In a project that depends on the packages, import `@mobile-web3/app2app` and `@mobile-web3/policy-ifc` instead.

## 1. Implement `PartnerValueApp`

| Method | What it must do |
| :--- | :--- |
| `getBalance` | Report `available` (convertible), `bonus` (in-app only) and `held` |
| `getQuote`, `getInboundQuote` | Price a conversion without moving anything, and enforce your caps |
| `getQuoteById`, `getInboundQuoteById` | Return a stored quote. Optional in the type, but the coordinator refuses to convert without them |
| `hold` | Debit, step 1: move points from `available` to `held` |
| `commit` | Debit, step 2: spend the held points after OKRW is settled |
| `release` | Refund: return the held points when settlement fails |
| `credit` | Add points after OKRW is paid in |
| `getCreditStatus` | Optional. Lets the coordinator resolve a `credit` call that timed out |

Three rules matter most:

- **Repeat calls are safe.** The same `idempotencyKey` returns the original result. The same key with different input is an error.
- **One quote is used once.** Expired quotes are refused.
- **Bonus points never leave the app.** `hold` may only draw from `available`.

`terms` sets rates, caps and the inbound bonus. OKRW amounts are in wei (18 decimals). Registration fails if converting in and back out could return more than was put in.

## 2. Register it

```ts
const owner = new ApprovalAuthority();
const policy = new PolicyEngine({ authority: new ApprovalVerifier({ ownerAddress: owner.ownerAddress, deployment: owner.deployment }) });
const coordinator = new ConversionCoordinator({
  receiptIssuer: new ReceiptIssuer(),
  policyEvaluator: { evaluate: (request) => policy.evaluateActionPolicy(request) },
  settler, // Moves OKRW. The example uses LocalOkrwSimulatorSettler.
});
coordinator.registerApp(new BeanBrewPointsApp({ "user-demo": 5_000n }));
```

## 3. Quote, approve, convert

```ts
// Agent: ask for a quote. Nothing moves.
const quote = await app.getQuote({ userId: "user-demo", amountIn: 2_000n });
const consent = coordinator.buildConsentPayload(quote, wallet);

// Owner: review the consent payload and sign its v1 EIP-712 approval.
const approvalToken = await owner.issueOneTimeApproval({
  actionType: "payment", action: "value.convert", callerAgentId: "agent.assistant", recipient: wallet, payload: consent, ttlSeconds: 60,
});

// Agent: submit the request with the owner's approval.
const result = await coordinator.convert({
  appId: quote.appId, quoteId: quote.quoteId, recipient: wallet,
  callerAgentId: "agent.assistant", idempotencyKey: "order-1", approvalToken,
});
```

The other direction uses `getInboundQuote`, `buildInboundConsentPayload` and `convertInbound`. There, the approval's `recipient` is the quote's `appPoolAddress`, because that is where the OKRW goes.

Without a token the request fails with `REQUIRE_OWNER_APPROVAL`. A token signed by anyone else, reused, or signed for a different quote is denied.

The example keeps the owner's key in the same process so it can run as one script. In a real deployment, keep that key on the owner's device, away from the agent.

## 4. Check your own app

```ts
const report = await checkPartnerValueApp({
  createApp: () => new MyPointsApp({ "test-user": 5_000n }), // Fresh instance for every check.
  fundedUserId: "test-user",
  amountIn: 1_000n,
  amountInOkrwMinor: 100n * ONE_OKRW_WEI,
});
if (!report.passed) console.error(report.checks.filter((check) => !check.passed));
```

The checks cover quotes, insufficient balance, debit, credit, refund, repeated and concurrent calls, bonus isolation and expiry. They move balances, so use a test instance. They do not cover persistence, authentication or on-chain payment verification.

## Prototype limits

- `ValueAppManifest.fictional` is currently fixed to `true`. The type allows no other value and `registerApp` rejects anything else, so this version cannot register a real, production partner app.
- The example trusts the `paymentTxHash` it is given. A real issuer must verify the payment on-chain before crediting points.
- Balances, quotes and idempotency records are lost on restart. A real issuer needs a database with atomic updates.
- Real use also needs issuer agreements, liquidity and regulatory review.

License: [Apache-2.0](../../LICENSE)
