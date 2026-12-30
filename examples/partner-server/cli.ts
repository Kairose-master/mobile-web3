/**
 * Run after `pnpm build`:  pnpm exec tsx examples/partner-server/cli.ts
 *
 * Local simulation only: in-memory balances, a public test key and no real funds.
 */
import { createExamplePartnerServer } from "./server.js";

const port = Number(process.env.PORT || 8787);
if (!Number.isInteger(port) || port < 0 || port > 65535) {
  console.error(`PORT must be between 0 and 65535, got ${process.env.PORT}`);
  process.exit(1);
}

const partner = createExamplePartnerServer();
const baseUrl = await partner.listen(port);
console.log(`Partner server: ${baseUrl}`);
console.log(`Manifest:       ${baseUrl}/v1/manifest`);
console.log("Press Ctrl+C to stop.");

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void partner.close());
}
