/** Test-only: the example partner with a second user, so that tests can check access per user. */
import { createInMemoryAccounts, TEST_ONLY_OWNER } from "../../packages/conformance/dist/index.js";
import { createExamplePartnerServer } from "../partner-server/server.js";

const user = () => ({ owner: TEST_ONLY_OWNER.address, balance: 1_000_000n });
const partner = createExamplePartnerServer({
  accounts: createInMemoryAccounts({ "user-demo": user(), "user-two": user() }),
});
console.log(`Partner server: ${await partner.listen()}`);
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void partner.close());
