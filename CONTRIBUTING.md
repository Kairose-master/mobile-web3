# Contributing to mobile-web3

Bug reports, documentation fixes, tests, and code are all welcome. For a large change, open an issue first so we can agree on the approach.

Report security vulnerabilities privately, as described in [SECURITY.md](./SECURITY.md). Do not open a public issue.

## Prerequisites

- **Node.js 22.13 or later.** The x402 store imports `node:sqlite`, which needs a flag on earlier 22.x releases.
- **pnpm 10 or later.** CI uses pnpm 10, and we recommend it. On a fresh clone, pnpm 11 may stop with `ERR_PNPM_IGNORED_BUILDS` for `esbuild`.
- **[Foundry](https://getfoundry.sh/) (optional).** You need it for the Solidity tests and the Anvil end-to-end (E2E) tests. Foundry downloads `solc` 0.8.24 on first use.

## Set up

```bash
git clone https://github.com/Kairose-master/mobile-web3.git
cd mobile-web3
pnpm install --frozen-lockfile
pnpm build
```

Build before running the tests or the demo, because the packages import each other's compiled `dist/` output.

## Common commands

| Command | What it does |
| :--- | :--- |
| `pnpm typecheck` | Type-checks and builds every package |
| `pnpm test` | Runs the TypeScript tests |
| `pnpm demo` | Runs the simulated CLI demo (build first) |
| `pnpm demo:sim` | Builds, then runs the simulated CLI demo |
| `pnpm demo:ui` | Serves the web demo at http://127.0.0.1:3402 |
| `pnpm test:contracts` | Runs the Solidity tests (needs Foundry) |

To test one package, run `pnpm --filter @mobile-web3/app2app test`.

### Anvil E2E tests

Compile the contracts first. Some E2E tests skip if the compiled contract is missing.

```bash
pnpm build
pnpm test:contracts
REQUIRE_ANVIL_E2E=1 pnpm --filter @mobile-web3/web3-settlement test
REQUIRE_ANVIL_E2E=1 pnpm --filter @mobile-web3/demo test
```

`REQUIRE_ANVIL_E2E=1` asks suites that support it to fail when Anvil is missing. Check the test output for skipped tests as well.

## Where things live

| Path | Contents |
| :--- | :--- |
| `packages/shared` | Shared types, canonical JSON, and hashing |
| `packages/policy-ifc` | Information-flow control (IFC) policy and owner approvals |
| `packages/app2app` | Partner app interface and conversion coordinator |
| `packages/a2a` | Agent-to-agent server and client |
| `packages/mcp-server` | MCP server that lets agents request conversions |
| `packages/web3-settlement` | Settlement adapters and x402 payments |
| `packages/phone-control` | Allowlisted phone control |
| `packages/demo` | CLI and web demos |
| `contracts` | Solidity conversion pool and its tests |

## Code style

- Write strict TypeScript using ES modules, and include the `.js` extension in relative imports.
- Match the surrounding code. There is no automatic formatter yet, so avoid unrelated formatting changes.
- Use `bigint` for on-chain amounts, never floating-point numbers.
- Reject the operation when a security check cannot be completed.
- Keep simulated behavior clearly labeled as simulated.

## Pull requests

1. Create a branch from `main` and keep the change focused.
2. Add tests for behavior changes. Bug fixes should include a test that fails without the fix.
3. Run `pnpm typecheck` and `pnpm test`. For contract or settlement changes, also run the contract and Anvil E2E tests.
4. Update the docs and the `[Unreleased]` section of `CHANGELOG.md` when users are affected.
5. Fill in the pull request template. CI must pass before merging.

Never commit private keys, tokens, or `.env` files. Tests may use only Anvil's public development keys.

### Changes that need extra security review

Changes to any of these areas need a security-focused review from a maintainer before merging:

- Owner approval, spending limits, or IFC policy
- Conversion settlement, reconciliation, or the x402 facilitator
- The Solidity contract

In the pull request, explain what could go wrong and include tests for rejected or malicious input. Agents must never be able to approve their own requests or access the owner's signing key.

## License

Contributions are licensed under the [Apache License 2.0](./LICENSE).
