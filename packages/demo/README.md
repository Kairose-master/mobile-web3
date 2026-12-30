# @mobile-web3/demo

Runs the other packages together with fictional apps and simulated OKRW. No real funds move. This package is for trying the project out, not for importing into yours.

## Run it

From the repository root:

```bash
pnpm install
pnpm build
pnpm demo      # Command-line scenarios
pnpm demo:ui   # Web UI at http://127.0.0.1:3402
```

The command-line output is in Korean. The web UI also starts in Korean; open `http://127.0.0.1:3402/?lang=en` for English. Set `PORT` to use another port.

`pnpm demo` runs six scenarios and exits with a non-zero code if any fails:

1. OKRW to game gold
2. Automatic OKRW refund when crediting points fails
3. Card points to OKRW
4. Automatic points release when settlement fails
5. Agent-to-agent quote and conversion, with a replayed request blocked
6. Sensitive data redaction, and refusal to move value through screen control

## Entry points

The package has no `index.ts` and no `exports` field. Use these source files as reference:

| File | Main exports |
| :--- | :--- |
| `src/runtime.ts` | `createDemoRuntime`, `runAllScenarios`, `SimulatorPoolSettler` |
| `src/cli-demo.ts` | `runCliDemo` |
| `src/web-server.ts` | `createDemoWebServer`, `createDemoServer` |

From a file in `packages/demo/src`:

```ts
import { createDemoRuntime, runAllScenarios } from "./runtime.js";

const runtime = await createDemoRuntime();
const results = await runAllScenarios(runtime);
console.log(results.every((result) => result.pass));
```

## Limits

- The demo signs approvals in the same process, standing in for the owner.
- `GET /api/x402/quote` returns a 402 challenge but rejects every payment by default, because no chain is connected. To settle payments, pass a `publicClient` or `facilitator` to `createDemoServer`.

## License

[Apache-2.0](../../LICENSE)
