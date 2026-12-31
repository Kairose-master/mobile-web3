import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import test from "node:test";
import { keccak256, toHex } from "viem";
import { generatePrivateKey, privateKeyToAccount } from "viem/accounts";
import { DEMO_USER_ID } from "../../../packages/conformance/dist/index.js";
import { signOwnerApproval, type OwnerApprovalEnvelope } from "../../../packages/protocol/dist/index.js";
import type { Chain } from "./chain.js";
import { createGlue } from "./glue.js";

const txHash = `0x${"a".repeat(64)}` as const;
const replayTxHash = `0x${"b".repeat(64)}` as const;

test("MeshKit ingress keeps wallet approval, idempotent retry and chain replay separate", { timeout: 15_000 }, async () => {
  const privateKey = generatePrivateKey();
  const owner = privateKeyToAccount(privateKey).address;
  const settlements: OwnerApprovalEnvelope[] = [];
  const replays: OwnerApprovalEnvelope[] = [];
  const registrations: Parameters<Chain["registerOwner"]>[] = [];
  const chain: Chain = {
    rpcUrl: "unused", chainId: 31337, contract: "0x0000000000000000000000000000000000000001",
    balanceOf: async () => 0n,
    async registerOwner(...args) { registrations.push(args); },
    async settle(approval) { settlements.push(approval); return { txHash, blockNumber: 3n }; },
    async replay(approval) { replays.push(approval); return { txHash: replayTxHash, error: "NonceAlreadyUsed" }; },
  };
  const glue = await createGlue(chain, { meshkit: true, trustedOwner: owner });
  try {
    await new Promise<void>((resolve, reject) => {
      glue.server.once("error", reject);
      glue.server.listen(0, "127.0.0.1", resolve);
    });
    const base = `http://127.0.0.1:${(glue.server.address() as AddressInfo).port}`;
    async function call(path: string, expected: number, body?: unknown, idempotencyKey?: string) {
      const response = await fetch(base + path, { signal: AbortSignal.timeout(5_000), ...(body === undefined ? {} : {
        method: "POST", body: JSON.stringify(body),
        headers: { "content-type": "application/json", ...(idempotencyKey && { "idempotency-key": idempotencyKey }) },
      }) });
      const data = await response.json();
      assert.equal(response.status, expected, `${path}: ${data.code ?? data.error ?? ""}`);
      return data;
    }

    const manifest = await call("/v1/manifest", 200);
    await call("/demo/register", 403, { owner: chain.contract });
    assert.deepEqual(registrations, []);
    await call("/demo/register", 200, { owner });
    assert.deepEqual(registrations, [[manifest.partnerIdHash, owner, keccak256(toHex(DEMO_USER_ID))]]);
    for (const path of ["request", "submit", "replay"]) await call(`/demo/${path}`, 404, {});
    const quote = await call("/v1/quotes", 201, {
      protocolVersion: manifest.protocolVersion, partnerId: manifest.partnerId,
      userId: DEMO_USER_ID, direction: "outbound", amountIn: "20000",
    });
    await call("/demo/mesh/approval", 400, { quote: { ...quote, amountOut: "1" } });
    const wallet = await call("/demo/mesh/approval", 200, { quote });
    const { conversionId } = wallet;
    const { domain, message } = wallet.approval;
    assert.deepEqual([message.owner, message.recipient, message.quoteHash], [owner, owner, quote.quoteHash]);
    const template = await call("/demo/mesh/template", 200, { conversionId });
    assert.equal(template.approval, undefined);
    const signed = await signOwnerApproval({ privateKey, domain, message });
    const conversion = { ...template, approval: signed };
    await call("/v1/conversions", 400, { ...conversion, approval: wallet.approval }, conversionId);
    await call("/v1/conversions", 400, conversion, `replay-${conversionId}`);
    assert.deepEqual(settlements, []);
    assert.deepEqual(replays, []);

    const receipt = await call("/v1/conversions", 201, conversion, conversionId);
    assert.equal(receipt.state, "SETTLED");
    assert.equal(receipt.settlementTxHash, txHash);
    const retry = await call("/v1/conversions", 201, conversion, conversionId);
    assert.equal(retry.receiptId, receipt.receiptId);
    const altered = { ...conversion, approval: { ...signed, signature: `0x${"a".repeat(130)}` } };
    await call("/v1/conversions", 400, altered, `replay-${conversionId}`);
    const refusal = await call("/v1/conversions", 409, conversion, `replay-${conversionId}`);
    assert.deepEqual([refusal.code, refusal.detail], ["MW3_NONCE_REPLAY", "NonceAlreadyUsed"]);
    assert.deepEqual(settlements, [signed]);
    assert.deepEqual(replays, [signed]);
  } finally {
    glue.close();
  }
});
