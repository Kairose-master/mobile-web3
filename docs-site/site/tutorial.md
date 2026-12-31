# Integrate into your app in 30 minutes

This exercise starts from a clean clone and runs both directions of a conversion in memory. You need Git, Node.js **22.13 or newer**, and npm/npx. It uses pnpm **10**, as in the repository's CI, even if your machine has a newer pnpm installed. Run the commands in the same terminal on macOS or Linux. No Foundry, testnet, or configured keys are needed.

## 1. Clone, install, and build · 5 min

Run from a directory that does not already contain `mobile-web3`. The checkout pins the version used by this tutorial.

```bash
node --version
npx --yes pnpm@10 --version
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
git checkout --detach c5d25942294464d09c961c654df33ae2b5e9fdcc
npx --yes pnpm@10 install --frozen-lockfile
npx --yes pnpm@10 build
```

Expect a Node version of at least `v22.13.0`, a `10.x` pnpm version, a detached checkout at `c5d2594`, and successful TypeScript builds (`tsc -p tsconfig.json`). Keep working from the clone root.

## 2. Run the simulation · 5 min

```bash
npx --yes pnpm@10 demo
```

```text
16/16 checks passed.
SUMMARY {"allPassed":true,"passed":16,"total":16,"mode":"maroo-local-simulation"}
```

Before the summary, the demo shows successful approved outbound and inbound conversions, then verifies that unsigned, changed, or replayed approvals cannot move value. Bonus points stay in the app.

## 3. Implement and exercise your fictional partner · 15 min

Use the [working example](https://github.com/Kairose-master/mobile-web3/tree/c5d25942294464d09c961c654df33ae2b5e9fdcc/examples/custom-partner-app) as your starting implementation of `PartnerValueApp`. Copy it and give your app a different identity and bonus rate. Keep `fictional: true`: the coordinator cannot register a production partner. The same two-level directory depth preserves the example's relative imports of built packages. Run in Bash or Zsh.

```bash
mkdir -p local/partner-app
cp examples/custom-partner-app/{partner-app,conformance,run}.ts local/partner-app/
node --input-type=module <<'JS'
import { readFileSync, writeFileSync } from 'node:fs';
const dir = 'local/partner-app';
const update = (file, replacements) => {
  const path = `${dir}/${file}`;
  let text = readFileSync(path, 'utf8');
  for (const [before, after] of replacements) {
    if (!text.includes(before)) throw new Error(`Template changed: ${file}: ${before}`);
    text = text.replaceAll(before, after);
  }
  writeFileSync(path, text);
};
update('partner-app.ts', [
  ['BeanBrewPointsApp', 'MyCafePointsApp'],
  ['BeanBrew', 'MyCafe'],
  ['app.beanbrew.points', 'app.mycafe.points'],
  ['inboundBonusBps: 500', 'inboundBonusBps: 1000'],
  ['+5% in-app bonus', '+10% in-app bonus'],
]);
update('run.ts', [
  ['BeanBrewPointsApp', 'MyCafePointsApp'],
  ['+ 50 bonus', '+ 100 bonus'],
  ['[4_000n, 50n, 0n]', '[4_000n, 100n, 0n]'],
]);
JS
npx --yes pnpm@10 exec tsx local/partner-app/run.ts
```

The copy and edit steps print nothing on success. The runner prints nine `PASS` lines and the following balances (excerpt):

```text
Conformance: app.mycafe.points
  PASS manifest, terms and quote lookups are usable by the coordinator
…
Outbound: points -> OKRW
  before: 5000 BEAN + 0 bonus | wallet 0 OKRW
  agent request without approval: refused
  approval signed by the agent itself: refused
  owner-approved request: converted, signed receipt verified
  after: 3000 BEAN + 0 bonus | wallet 200 OKRW

Inbound: OKRW -> points
  before: 3000 BEAN + 0 bonus | wallet 200 OKRW
  owner-approved request: converted, signed receipt verified
  after: 4000 BEAN + 100 bonus | wallet 100 OKRW

Done.
```

### Walk through what you just wired up

1. **Implement the ledger in `partner-app.ts`.** `getBalance` reports `available`, `bonus`, and `held`. `getQuote` and `getInboundQuote` price and store quotes without moving balances. Implement both `getQuoteById` and `getInboundQuoteById`; although optional in the type, the coordinator needs them. Define rates and caps in `terms` using `ONE_OKRW_WEI` for whole OKRW. Registration refuses base rates that make a profitable round trip.
2. **Register in `run.ts`.** Connect a `PolicyEngine`, `ReceiptIssuer` and `LocalOkrwSimulatorSettler` to `ConversionCoordinator`, then call `registerApp(app)`. Keep the checkout's built-package imports for this exercise. An app that depends on those packages can use the `@mobile-web3/*` imports instead; the SDK is not published to npm.
3. **Quote, sign, convert.** Call `getQuote` and `buildConsentPayload`. The simulated owner calls `issueOneTimeApproval` to sign the exact quote. Submit `approvalToken` with the same app, quote, agent and recipient plus an idempotency key to `convert`. The ledger's `hold` reserves only `available` points; `commit` spends the hold after settlement, and `release` returns it on confirmed failure. The runner checks the signed receipt.
4. **Reverse the direction.** Call `getInboundQuote`, `buildInboundConsentPayload`, and `convertInbound`. Supply the original wallet as `payer`; the approval recipient is the quote's `appPoolAddress`. After payment, `credit` adds base points to `available` and the promotion to `bonus`. `getCreditStatus` lets the coordinator resolve an uncertain credit result.
5. **Keep checks enabled.** `checkPartnerValueApp` creates fresh app instances. It checks expiry, insufficient balance, safe retries and concurrent calls, exact-once credit/debit and bonus isolation. Same idempotency key and input must return the original result; changed input under that key is an error. These tests change balances: use test instances, never a live ledger.

::: warning Demo shortcuts
The owner signs in-process for the exercise only. In a real integration keep the signer on the owner's device or at a separate trust boundary. The example trusts the supplied payment hash; a real issuer must verify payment and use durable, atomic storage for balances, quotes and idempotency records.
:::

## 4. Run the protocol suite locally · 5 min

This separately tests the built-in reference HTTP server, not your app class. No testnet is involved. The port in the log varies.

```bash
npx --yes pnpm@10 conformance -- --self-test
```

```text
26 passed, 0 failed, 0 skipped
```

**Optional:** [Connect an MCP host](./mcp.md) to the bundled simulated apps. It does not automatically load `MyCafePointsApp`. The MCP guide shows how the owner signs outside the server. Use the [API reference](/api/) to wire your own integration.
