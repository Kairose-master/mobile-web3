# Reference partner server

A partner app that speaks the Mobile-Web3 App2App Protocol v1 over HTTP. Use it to try the protocol locally, or as a starting point for your own server.

Everything is simulated: balances are in memory, no OKRW moves, and the demo user is linked to a public test key. Do not deploy it as is.

## Run it

From the repository root:

```bash
pnpm install
pnpm build
pnpm exec tsx examples/partner-server/cli.ts
```

The server listens on `http://127.0.0.1:8787`. Set `PORT` to use another port.

```bash
curl http://127.0.0.1:8787/v1/manifest
curl http://127.0.0.1:8787/v1/balances/user-demo
```

## Test it

With the server running, open a second terminal:

```bash
cd packages/conformance
pnpm conformance http://127.0.0.1:8787
```

Every check should pass except the webhook check, which is skipped because the CLI cannot receive webhooks from a remote server. To include it, run `pnpm conformance --self-test`, which uses the built-in server.

## Make it yours

Edit the three numbered sections in [`server.ts`](./server.ts):

| Section | Replace with |
| :--- | :--- |
| `accounts` | Your user database, with atomic debits and verified wallet links |
| `priceQuote` | Your rates and limits |
| `settlement` | Calls to your OKRW pool contract |

Before you deploy:

- Set your own `partnerId`, `chainId` and `verifyingContract`. Owners sign for exactly these values.
- Pass persistent `keys`. Otherwise receipt keys change on every restart.
- Pass `authorize`. The protocol does not define caller authentication, and by default anyone who can reach the server can read balances and cancel or reverse conversions.
- Move quotes, nonces, idempotency keys, mandates and conversions into a database. The reference server keeps them in memory and loses them on restart.
- Persist webhooks and retry failed deliveries.

| File | Purpose |
| :--- | :--- |
| [`server.ts`](./server.ts) | Partner configuration and hooks |
| [`cli.ts`](./cli.ts) | Starts the server |

The [conformance package](../../packages/conformance/README.md) documents the server's behavior and the checks.
