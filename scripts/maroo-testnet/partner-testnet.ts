/**
 * Partner server whose outbound conversions settle on the Maroo testnet pool. Run `pnpm build` first.
 *
 * Reversal is NOT supported. Returning tOKRW needs a payment from the owner's wallet, and this server has
 * no key or allowance for it. POST /v1/conversions/:id/reverse therefore answers 409 and changes nothing,
 * the manifest omits "reversals" and "convert.inbound", and it declares conformance level 1.
 *
 * The user "user-demo" is linked to TEST_ONLY_OWNER, a PUBLIC Anvil key: anyone can take tOKRW paid to it.
 * Points are in memory and callers are not authenticated, so the server listens on loopback only.
 */
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { keccak256, toHex, type Address, type Hex } from "viem";
import {
  createInMemoryAccounts, createPartnerServer, DEMO_USER_ID, runConformanceSuite, TEST_ONLY_OWNER,
  type PartnerServer,
} from "../../packages/conformance/dist/index.js";
import {
  createProtocolError, ProtocolException, type ConversionRequest, type OwnerApprovalEnvelope, type PartnerManifest,
} from "../../packages/protocol/dist/index.js";
import { MAROO_TESTNET } from "../../packages/web3-settlement/dist/index.js";
import {
  connect, errorText, explorerTx, loadEnv, log, openPool, poolAddress, signerOf, type Pool, type Settlement,
} from "./chain.js";

const ONE_OKRW = 10n ** 18n;
/** 100 points = 1 tOKRW, so a default conformance conversion of 100 points moves 1 tOKRW. */
export const POINTS_PER_OKRW = 100n;
const MAX_BODY_BYTES = 64 * 1024;

export interface TestnetPartner {
  baseUrl: string;
  manifest: PartnerManifest;
  /** Settlements confirmed on chain, in order. */
  settlements: readonly Settlement[];
  /** Stops accepting requests and waits for running settlements. */
  close(): Promise<void>;
}

export async function startTestnetPartner(pool: Pool, users: Record<string, Address>, port = 0): Promise<TestnetPartner> {
  const approvals = new Map<string, OwnerApprovalEnvelope>();
  const settlements: Settlement[] = [];
  const running = new Set<Promise<void>>();
  const maxPerTx = await pool.maxPerTx();

  const partner: PartnerServer = createPartnerServer({
    partner: {
      partnerId: "maroo-testnet-partner",
      displayName: "Maroo Testnet Partner",
      assetSymbol: "PTS",
      assetDecimals: 0,
      chainId: MAROO_TESTNET.chainId,
      verifyingContract: pool.address,
    },
    accounts: createInMemoryAccounts(
      Object.fromEntries(Object.entries(users).map(([id, owner]) => [id, { owner, balance: 1_000_000n }])),
    ),
    async priceQuote({ direction, amountIn }) {
      if (direction !== "outbound") throw new ProtocolException("MW3_INVALID_SCHEMA", "This partner only supports outbound conversions");
      const amountOut = (amountIn * ONE_OKRW) / POINTS_PER_OKRW;
      if (amountOut > maxPerTx) throw new ProtocolException("MW3_LIMIT_EXCEEDED", "Amount is over the pool's limit per conversion");
      if (amountOut > (await pool.available())) throw new ProtocolException("MW3_INSUFFICIENT_LIQUIDITY", "The pool has too little tOKRW");
      return { amountOut, rateNumerator: ONE_OKRW, rateDenominator: POINTS_PER_OKRW };
    },
    settlement: {
      async payOut({ conversionId }) {
        const approval = approvals.get(conversionId.toLowerCase());
        if (!approval) throw new Error(`No recorded owner approval for ${conversionId}`);
        const settlement = await pool.settle(approval);
        settlements.push(settlement);
        log(`settled ${conversionId} in block ${settlement.blockNumber}: ${explorerTx(settlement.txHash)}`);
        return { txHash: settlement.txHash };
      },
      // Unreachable through the proxy below. Never report a movement that did not happen.
      async collect() {
        throw new Error("Collecting tOKRW from an owner is not supported");
      },
    },
    // The proxy settles once the server has accepted and verified the approval.
    autoSettle: false,
    onError: (error) => log(`partner: ${errorText(error)}`),
  });
  const manifest: PartnerManifest = {
    ...partner.manifest,
    capabilities: ["convert.outbound", "mandates", "revocations"],
    conformanceLevel: 1,
  };
  // Provision only configured accounts, before either HTTP server accepts requests.
  for (const [userId, owner] of Object.entries(users)) {
    await pool.registerOwner(manifest.partnerIdHash, owner, keccak256(toHex(userId)));
  }

  /** Settlement runs in the background, so clients see APPROVED first and poll for SETTLED. */
  function acceptApproval({ conversionId, approval }: ConversionRequest): void {
    const id = conversionId.toLowerCase();
    // An idempotent retry gets the original 201 again and must not settle twice.
    if (approvals.has(id)) return;
    approvals.set(id, approval);
    const task: Promise<void> = partner
      .settle(id as Hex)
      .then(() => undefined, (error: unknown) => log(`not settled ${id}: ${errorText(error)}`))
      .finally(() => running.delete(task));
    running.add(task);
  }

  const innerUrl = await partner.listen();

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const send = (status: number, type: string, body: string) =>
      res.writeHead(status, { "content-type": type, "cache-control": "no-store" }).end(body);
    // Resolved against the inner server, so a request cannot redirect the proxy to another host.
    const { pathname, search } = new URL(req.url ?? "/", innerUrl);
    let path: string[] = [];
    try {
      path = pathname.split("/").slice(1).map(decodeURIComponent);
    } catch {
      // The partner server answers malformed paths.
    }
    const [version, resource, id = "", action] = path;
    const isConversions = version === "v1" && resource === "conversions";

    if (req.method === "GET" && path.join("/") === "v1/manifest") return void send(200, "application/json", JSON.stringify(manifest));
    if (req.method === "POST" && isConversions && action === "reverse" && path.length === 4 && approvals.has(id.toLowerCase())) {
      const problem = createProtocolError(
        "MW3_INVALID_STATE_TRANSITION",
        "Reversal is not supported on this testnet partner: it needs an on-chain payment from the owner's wallet. Nothing was changed.",
      );
      return void send(problem.status, "application/problem+json", JSON.stringify(problem));
    }

    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req as AsyncIterable<Buffer>) {
      // One chunk past the limit is enough for the partner server to reject the body as too large.
      if (size <= MAX_BODY_BYTES) chunks.push(chunk);
      size += chunk.length;
    }
    const body = Buffer.concat(chunks);
    const headers = Object.fromEntries(
      ["content-type", "idempotency-key"].flatMap((name) => (typeof req.headers[name] === "string" ? [[name, req.headers[name]]] : [])),
    );
    const upstream = await fetch(`${innerUrl}${pathname}${search}`, {
      method: req.method,
      headers,
      ...(body.length > 0 && { body }),
      redirect: "error",
    });
    const text = await upstream.text();
    if (req.method === "POST" && isConversions && path.length === 2 && upstream.status === 201) {
      acceptApproval(JSON.parse(body.toString("utf8")) as ConversionRequest);
    }
    send(upstream.status, upstream.headers.get("content-type") ?? "application/json", text);
  }

  const proxy = createServer((req, res) => {
    handle(req, res).catch((error) => {
      log(`proxy: ${errorText(error)}`);
      if (res.headersSent) return void res.destroy();
      const problem = createProtocolError("MW3_SETTLEMENT_FAILED", "Unexpected server error");
      res.writeHead(problem.status, { "content-type": "application/problem+json" }).end(JSON.stringify(problem));
    });
  });
  try {
    await new Promise<void>((resolve, reject) => {
      proxy.once("error", reject);
      proxy.listen(port, "127.0.0.1", resolve);
    });
  } catch (error) {
    await partner.close();
    throw error;
  }

  return {
    baseUrl: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    manifest,
    settlements,
    async close() {
      await new Promise<void>((resolve) => {
        proxy.close(() => resolve());
        proxy.closeIdleConnections();
      });
      await Promise.all(running);
      await partner.close();
    },
  };
}

const USAGE = `Usage: pnpm maroo:partner [options]
  --conformance   Run the conformance suite against the server, print the report and exit
  --level 1|2     Level for --conformance (default 1). Level 2 is expected to fail state.reverse
  --port <port>   Default 8788, or a free port with --conformance

Without --conformance the server keeps running. In another terminal: pnpm conformance http://127.0.0.1:8788`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: {
      conformance: { type: "boolean", default: false },
      level: { type: "string", default: "1" },
      port: { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
  });
  if (values.help) return void console.log(USAGE);
  if (values.level !== "1" && values.level !== "2") throw new Error("--level must be 1 or 2");
  const port = Number(values.port ?? (values.conformance ? 0 : 8788));
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error("--port must be between 0 and 65535");

  const env = loadEnv();
  const pool = await openPool(await connect(env), poolAddress(env), signerOf(env, "coordinator").account, () => signerOf(env, "deployer").account);
  const partner = await startTestnetPartner(pool, { [DEMO_USER_ID]: TEST_ONLY_OWNER.address }, port);
  const transactions = () =>
    partner.settlements.map(({ conversionId, txHash, blockNumber }) => ({
      conversionId, txHash, block: blockNumber.toString(), explorer: explorerTx(txHash),
    }));
  log(`Partner server ${partner.baseUrl} settles on ${pool.address}`);
  log(`${DEMO_USER_ID} is owned by ${TEST_ONLY_OWNER.address}, a public test key`);

  if (values.conformance) {
    try {
      const report = await runConformanceSuite({
        baseUrl: partner.baseUrl,
        level: values.level === "1" ? 1 : 2,
        requestTimeoutMs: 30_000,
        settlementTimeoutMs: 180_000,
      });
      console.log(JSON.stringify({ ...report, settlements: transactions() }, null, 2));
      if (report.failed > 0) process.exitCode = 1;
    } finally {
      await partner.close();
    }
    return;
  }

  log("Press Ctrl+C to stop.");
  await new Promise<void>((resolve) => {
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, resolve);
  });
  await partner.close();
  console.log(JSON.stringify({ settlements: transactions() }, null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(`Partner server failed: ${errorText(error)}`);
    process.exitCode = 1;
  });
}
