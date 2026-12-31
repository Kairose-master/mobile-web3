/**
 * Owner-approval flow on the deployed Maroo testnet pool. Run `pnpm build` and `pnpm maroo:deploy` first.
 *
 *   1. The owner rejects a quote: nothing is signed, sent or moved.
 *   2. The owner signs a second quote: the coordinator settles it on chain.
 *   3. The same approval is sent again: the contract refuses it in a mined, reverted transaction.
 *
 * Prints a JSON summary. Exits nonzero on any unexpected result.
 */
import { randomBytes, randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import type { Address, Hex } from "viem";
import { TEST_ONLY_AGENT } from "../../packages/conformance/dist/index.js";
import {
  agentIdHash, buildApp2AppDomain, DIRECTION_CODE, hashOwnerApproval, isTerminalState, PROTOCOL_VERSION, signOwnerApproval,
  type ConversionRequest, type OwnerApprovalMessage, type ProtocolQuote, type ProtocolReceipt,
} from "../../packages/protocol/dist/index.js";
import { MAROO_TESTNET } from "../../packages/web3-settlement/dist/index.js";
import {
  connect, errorText, explorerAddress, explorerTx, loadEnv, log, okrw, openPool, poolAddress, signerOf,
} from "./chain.js";
import { startTestnetPartner } from "./partner-testnet.js";

const USER_ID = "user-testnet-owner";
const AGENT_ID = "agent.maroo-testnet-e2e";
const SETTLEMENT_TIMEOUT_MS = 180_000;

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}
const randomBytes32 = (): Hex => `0x${randomBytes(32).toString("hex")}`;

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((arg) => arg !== "--"),
    options: { points: { type: "string", default: "200" }, help: { type: "boolean", short: "h", default: false } },
  });
  if (values.help) return void console.log("Usage: pnpm maroo:e2e [--points <n>]   (default 200 points = 2 tOKRW)");
  check(/^[1-9]\d{0,17}$/.test(values.points), "--points must be a positive integer");

  const env = loadEnv();
  const chain = await connect(env);
  const owner = signerOf(env, "owner");
  const coordinator = signerOf(env, "coordinator").account;
  check(owner.account.address !== coordinator.address, "The owner and the coordinator must be different accounts");
  const pool = await openPool(chain, poolAddress(env), coordinator, () => signerOf(env, "deployer").account);
  const partner = await startTestnetPartner(pool, { [USER_ID]: owner.account.address });
  const { partnerId } = partner.manifest;
  const domain = buildApp2AppDomain({ chainId: MAROO_TESTNET.chainId, verifyingContract: pool.address, partnerId });

  async function call<T>(path: string, status: number, body?: unknown, headers: Record<string, string> = {}): Promise<T> {
    const response = await fetch(`${partner.baseUrl}${path}`, {
      method: body === undefined ? "GET" : "POST",
      headers: { ...(body !== undefined && { "content-type": "application/json" }), ...headers },
      ...(body !== undefined && { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(30_000),
    });
    const text = await response.text();
    check(response.status === status, `${path} returned ${response.status} instead of ${status}: ${text}`);
    return JSON.parse(text) as T;
  }

  const quote = () =>
    call<ProtocolQuote>("/v1/quotes", 201, {
      protocolVersion: PROTOCOL_VERSION, partnerId, direction: "outbound", userId: USER_ID, amountIn: values.points,
    });
  const snapshot = async () => {
    const balance = (address: Address) => chain.client.getBalance({ address });
    const [ownerWei, poolWei, coordinatorWei, coordinatorTxCount, points] = await Promise.all([
      balance(owner.account.address), balance(pool.address), balance(coordinator.address),
      chain.client.getTransactionCount({ address: coordinator.address, blockTag: "pending" }),
      call<{ balance: string }>(`/v1/balances/${USER_ID}`, 200).then((b) => BigInt(b.balance)),
    ]);
    return { ownerWei, poolWei, coordinatorWei, coordinatorTxCount, points };
  };
  type Snapshot = Awaited<ReturnType<typeof snapshot>>;
  const show = (s: Snapshot) => ({
    owner: okrw(s.ownerWei), pool: okrw(s.poolWei), coordinator: okrw(s.coordinatorWei),
    coordinatorTxCount: s.coordinatorTxCount, ownerPoints: s.points.toString(),
  });
  const approvalFor = (q: ProtocolQuote): OwnerApprovalMessage => ({
    conversionId: randomBytes32(),
    quoteHash: q.quoteHash,
    partnerIdHash: domain.salt,
    owner: owner.account.address,
    agent: TEST_ONLY_AGENT.address,
    agentIdHash: agentIdHash(AGENT_ID),
    direction: DIRECTION_CODE.outbound,
    amountIn: q.amountIn,
    amountOut: q.amountOut,
    recipient: owner.account.address,
    nonce: BigInt(randomBytes32()).toString(),
    deadline: q.expiresAt,
  });
  const requestFor = (q: ProtocolQuote, message: OwnerApprovalMessage): Omit<ConversionRequest, "approval"> => ({
    protocolVersion: PROTOCOL_VERSION,
    conversionId: message.conversionId,
    partnerId,
    quoteId: q.quoteId,
    quoteHash: q.quoteHash,
    direction: "outbound",
    userId: USER_ID,
    agentId: AGENT_ID,
    amountIn: q.amountIn,
    amountOut: q.amountOut,
    recipient: message.recipient,
    requestedAt: Math.floor(Date.now() / 1000),
  });

  try {
    log("1/3 The owner rejects a request");
    const start = await snapshot();
    const rejectedQuote = await quote();
    const rejected = approvalFor(rejectedQuote);
    // Rejecting means the owner's wallet returns no signature. The agent then tries without one.
    const unsigned = await call<{ code: string }>("/v1/conversions", 400, requestFor(rejectedQuote, rejected), { "Idempotency-Key": randomUUID() });
    const afterRejection = await snapshot();
    check(!(await pool.isSettled(rejected.conversionId)), "The rejected conversion was settled");
    for (const key of Object.keys(start) as (keyof Snapshot)[]) {
      check(start[key] === afterRejection[key], `${key} changed although the owner rejected the request`);
    }

    log("2/3 The owner approves and the coordinator settles");
    const approvedQuote = await quote();
    const message = approvalFor(approvedQuote);
    const approval = await signOwnerApproval({ privateKey: owner.privateKey, domain, message });
    await call<ProtocolReceipt>("/v1/conversions", 201, { ...requestFor(approvedQuote, message), approval }, { "Idempotency-Key": randomUUID() });
    const timeout = Date.now() + SETTLEMENT_TIMEOUT_MS;
    let receipt: ProtocolReceipt;
    for (;;) {
      receipt = await call<ProtocolReceipt>(`/v1/conversions/${message.conversionId}`, 200);
      if (receipt.state === "SETTLED") break;
      check(!isTerminalState(receipt.state), `The conversion ended in ${receipt.state}`);
      check(Date.now() < timeout, `The conversion is still ${receipt.state}`);
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
    const settlement = partner.settlements.find((s) => s.conversionId === message.conversionId);
    check(settlement && settlement.txHash === receipt.settlementTxHash, "The receipt does not name the settlement transaction");
    check(await pool.isSettled(message.conversionId), "The contract did not record the settlement");
    const settled = await snapshot();
    const amount = BigInt(message.amountOut);
    check(settled.ownerWei - start.ownerWei === amount, "The owner did not receive exactly the approved amount");
    check(start.poolWei - settled.poolWei === amount, "The pool did not pay exactly the approved amount");
    check(start.points - settled.points === BigInt(message.amountIn), "The wrong number of points was debited");

    log("3/3 The same approval is sent again");
    const replay = await pool.replay(approval, settlement.gasLimit);
    const replayTx = replay.receipt.transactionHash;
    check(replay.receipt.status === "reverted", `The contract accepted the replay: ${replayTx}`);
    check(
      replay.error === "NonceAlreadyUsed" || replay.error === "DuplicateConversion",
      `The replay ${replayTx} was refused with ${replay.error}, not NonceAlreadyUsed or DuplicateConversion`,
    );
    check(replay.receipt.gasUsed < settlement.gasLimit, `The replay ${replayTx} may have run out of gas instead of being refused`);
    const end = await snapshot();
    check(end.ownerWei === settled.ownerWei && end.poolWei === settled.poolWei, "The refused replay moved tOKRW");

    const tx = (hash: Hex, block: bigint) => ({ txHash: hash, block: block.toString(), explorer: explorerTx(hash) });
    console.log(JSON.stringify({
      ok: true,
      chainId: MAROO_TESTNET.chainId,
      pool: { address: pool.address, explorer: explorerAddress(pool.address) },
      owner: { address: owner.account.address, explorer: explorerAddress(owner.account.address) },
      coordinator: { address: coordinator.address, explorer: explorerAddress(coordinator.address) },
      rejection: {
        conversionId: rejected.conversionId, quoteHash: rejectedQuote.quoteHash, settlementTx: null,
        unsignedRequestRefusedWith: unsigned.code, balancesUnchanged: true,
      },
      settlement: {
        conversionId: message.conversionId, quoteHash: approvedQuote.quoteHash, approvalDigest: hashOwnerApproval(domain, message),
        amount: okrw(amount), ...tx(settlement.txHash, settlement.blockNumber),
      },
      replay: { ...tx(replayTx, replay.receipt.blockNumber), status: "reverted", error: replay.error },
      balances: { before: show(start), afterSettlement: show(settled), afterReplay: show(end) },
    }, null, 2));
  } finally {
    await partner.close();
  }
}

main().catch((error) => {
  console.error(`E2E failed: ${errorText(error)}`);
  process.exitCode = 1;
});
