/**
 * A partner app on the reference HTTP server. The server handles the protocol:
 * signatures, nonces, idempotency, mandates, states, receipts and errors. You
 * supply three things, marked 1 to 3 below.
 *
 * In your own project, import from "@mobile-web3/conformance" instead of the
 * relative path. examples/ is not a workspace package.
 */
import {
  createInMemoryAccounts,
  createPartnerServer,
  DEMO_USER_ID,
  TEST_ONLY_OWNER,
  type AccountStore,
  type PartnerServer,
  type PartnerServerOptions,
  type QuoteInput,
  type QuotePrice,
  type SettlementHooks,
} from "../../packages/conformance/dist/index.js";

const ONE_OKRW = 10n ** 18n;

// 1. BALANCES. Replace with your user database. `debit` must check and subtract in
//    one transaction, for example:
//      UPDATE accounts SET points = points - $1 WHERE id = $2 AND points >= $1
//    Store each operationId under a unique constraint so a retry has no effect.
//    `getOwner` returns the wallet the user linked to your app. Only that wallet can
//    approve conversions, so verify it when the user links it.
//
//    TEST-ONLY: this user is linked to a public Anvil key. Never do this in production.
const accounts: AccountStore = createInMemoryAccounts({
  [DEMO_USER_ID]: { owner: TEST_ONLY_OWNER.address, balance: 1_000_000n },
});

// 2. PRICING. 20 points = 1 OKRW in both directions. Use bigint only, and round down
//    so that converting in and back out never creates value. To refuse a quote,
//    throw a ProtocolException such as MW3_LIMIT_EXCEEDED.
const POINTS_PER_OKRW = 20n;

function priceQuote({ direction, amountIn }: QuoteInput): QuotePrice {
  const [rateNumerator, rateDenominator] =
    direction === "outbound" ? [ONE_OKRW, POINTS_PER_OKRW] : [POINTS_PER_OKRW, ONE_OKRW];
  return { amountOut: (amountIn * rateNumerator) / rateDenominator, rateNumerator, rateDenominator };
}

// 3. SETTLEMENT. Replace with calls to your OKRW pool contract, and return the
//    transaction hash once it is confirmed. Throw only when you know that no OKRW
//    moved, because the server then returns the points. After a timeout, look the
//    transaction up by conversionId before you decide.
const settlement: SettlementHooks = {
  async payOut({ conversionId, okrwMinor, recipient }) {
    console.log(`[simulated] pay ${okrwMinor} OKRW wei to ${recipient} for ${conversionId}`);
    return {};
  },
  async collect({ conversionId, okrwMinor, owner }) {
    console.log(`[simulated] collect ${okrwMinor} OKRW wei from ${owner} for ${conversionId}`);
    return {};
  },
};

export function createExamplePartnerServer(overrides: PartnerServerOptions = {}): PartnerServer {
  return createPartnerServer({
    partner: {
      partnerId: "example-partner",
      displayName: "Example Partner",
      assetSymbol: "PTS",
      assetDecimals: 0,
      // The chain and contract that owners sign for. These are local placeholders.
      chainId: 31337,
      verifyingContract: "0x5FbDB2315678afecb367f032d93F642f64180aa3",
    },
    accounts,
    priceQuote,
    settlement,
    // Before deploying, also set:
    //   keys       persistent Ed25519 receipt keys (new ones are generated on each start)
    //   authorize  caller authentication (every request is allowed by default)
    //   webhook    { url, secret } to send signed events
    ...overrides,
  });
}
