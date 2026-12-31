import { createPublicClient, custom, type Address, type Hex } from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { describe, expect, it, vi } from "vitest";
import * as p from "../index.js";

const KEY: Hex = `0x${"11".repeat(32)}`;
const eoa = privateKeyToAccount(KEY).address;
const wallet: Address = `0x${"Ab".repeat(20)}`;
const NOW = 1_800_000_000;
const params = { chainId: 31337, verifyingContract: `0x${"22".repeat(20)}` as Address, partnerId: "starlight-quest" };
const domain = p.buildApp2AppDomain(params);
const b32 = (byte: string): Hex => `0x${byte.repeat(32)}`;
const LONG: Hex = `0x${"a1".repeat(200)}`;

const approvalMessage: p.OwnerApprovalMessage = {
  conversionId: b32("aa"),
  quoteHash: b32("ab"),
  partnerIdHash: domain.salt,
  owner: eoa,
  agent: eoa,
  agentIdHash: p.agentIdHash("agent-1"),
  direction: 0,
  amountIn: "1000",
  amountOut: "1000000000000000000",
  recipient: eoa,
  nonce: "1",
  deadline: NOW + 60,
};
const mandateMessage: p.DelegationMandateMessage = {
  mandateId: b32("bb"),
  partnerIdHash: domain.salt,
  owner: eoa,
  agentIdHash: p.agentIdHash("agent-1"),
  maxPerTxOkrwMinor: "100",
  maxWindowOkrwMinor: "150",
  windowSeconds: 3600,
  allowedDirections: 1,
  nonce: "2",
  expiresAt: NOW + 60,
};
const revocationMessage: p.RevocationMessage = {
  targetId: b32("bb"),
  targetKind: 0,
  owner: eoa,
  nonce: "3",
  revokedAt: NOW,
};

type Change = { owner?: Address; signature?: Hex };
type Verify = (change: Change, publicClient?: p.TypedDataVerifier) => Promise<p.VerificationResult>;

const approval = await p.signOwnerApproval({ privateKey: KEY, domain, message: approvalMessage });
const mandate = await p.signDelegationMandate({ privateKey: KEY, domain, message: mandateMessage });
const revocation = await p.signRevocation({ privateKey: KEY, domain, message: revocationMessage });

const change = <T extends { message: { owner: Address }; signature: Hex }>(envelope: T, { owner, signature }: Change): T => ({
  ...envelope,
  message: { ...envelope.message, owner: owner ?? envelope.message.owner },
  signature: signature ?? envelope.signature,
});
const options = (publicClient?: p.TypedDataVerifier): p.VerifyOptions => ({ ...params, nowSec: NOW, publicClient });

const cases: [string, Verify][] = [
  ["OwnerApproval", (c, client) => p.verifyOwnerApproval(change(approval, c), options(client))],
  ["DelegationMandate", (c, client) => p.verifyDelegationMandate(change(mandate, c), options(client))],
  ["Revocation", (c, client) => p.verifyRevocation(change(revocation, c), options(client))],
];

const mockClient = (implementation: p.TypedDataVerifier["verifyTypedData"]) => ({
  verifyTypedData: vi.fn(implementation),
});

/** A real viem client whose eth_call is answered locally. */
const viemClient = (ethCall: () => Hex) =>
  createPublicClient({
    transport: custom(
      {
        async request({ method }: { method: string }) {
          if (method !== "eth_call") throw new Error(`Unexpected ${method}`);
          return ethCall();
        },
      },
      { retryCount: 0 },
    ),
  });
const revert = (): Hex => {
  throw Object.assign(new Error("execution reverted"), { code: 3 });
};

describe.each(cases)("%s signatures", (primaryType, verify) => {
  const fromWallet = { owner: wallet, signature: LONG };

  it("accepts an ERC-1271 signature that the wallet accepts", async () => {
    const client = mockClient(async () => true);
    expect(await verify(fromWallet, client)).toEqual({ valid: true });
    expect(client.verifyTypedData).toHaveBeenCalledExactlyOnceWith({
      address: wallet.toLowerCase(),
      domain,
      types: { [primaryType]: p.EIP712_TYPES[primaryType as keyof typeof p.EIP712_TYPES] },
      primaryType,
      message: expect.objectContaining({ owner: wallet.toLowerCase(), nonce: expect.any(BigInt) }),
      signature: LONG,
    });
  });

  it("rejects an ERC-1271 signature that the wallet rejects", async () => {
    expect(await verify(fromWallet, mockClient(async () => false))).toMatchObject({
      valid: false,
      code: "MW3_INVALID_SIGNATURE",
    });
  });

  it("rejects when the wallet reverts, without exposing the RPC error", async () => {
    const client = mockClient(async () => Promise.reject(new Error("reverted at https://rpc.example/secret-key")));
    const result = await verify(fromWallet, client);
    expect(result).toMatchObject({ valid: false, code: "MW3_INVALID_SIGNATURE" });
    expect(JSON.stringify(result)).not.toContain("secret-key");
  });

  it("rejects a signature that is not 65 bytes without a publicClient", async () => {
    for (const signature of [LONG, "0x01", `0x${"00".repeat(64)}`] as Hex[]) {
      expect(await verify({ owner: wallet, signature })).toEqual({
        valid: false,
        code: "MW3_INVALID_SIGNATURE",
        error: "EOA signature must be 65 bytes; pass publicClient to verify ERC-1271 contract wallet signatures",
      });
    }
  });

  it("rejects malformed signature bytes before calling the publicClient", async () => {
    const client = mockClient(async () => true);
    for (const signature of ["0x", "0xabc", "0xzz", `0x${"00".repeat(2048)}`] as Hex[]) {
      expect(await verify({ signature }, client)).toMatchObject({ code: "MW3_INVALID_SCHEMA" });
    }
    expect(await verify({ signature: `0x${"00".repeat(2047)}` }, client)).toEqual({ valid: true });
    expect(client.verifyTypedData).toHaveBeenCalledOnce();
  });

  it("still verifies EOA signatures with and without a publicClient", async () => {
    expect(await verify({})).toEqual({ valid: true });
    expect(await verify({ owner: wallet })).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
    // On a failed call viem falls back to ECDSA recovery, so this checks the real typed data.
    expect(await verify({}, viemClient(revert))).toEqual({ valid: true });
    expect(await verify({ owner: wallet }, viemClient(revert))).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
  });

  it("works with a real viem PublicClient", async () => {
    expect(await verify(fromWallet, viemClient(() => "0x01"))).toEqual({ valid: true });
    for (const ethCall of [() => "0x00" as Hex, revert]) {
      expect(await verify(fromWallet, viemClient(ethCall))).toMatchObject({ code: "MW3_INVALID_SIGNATURE" });
    }
  });
});

it("checks domain and deadline before asking the wallet", async () => {
  const client = mockClient(async () => true);
  const envelope = change(approval, { owner: wallet, signature: LONG });
  expect(await p.verifyOwnerApproval(envelope, { ...options(client), chainId: 1 })).toMatchObject({ code: "MW3_DOMAIN_MISMATCH" });
  expect(await p.verifyOwnerApproval(envelope, { ...options(client), nowSec: NOW + 61 })).toMatchObject({
    code: "MW3_APPROVAL_EXPIRED",
  });
  expect(client.verifyTypedData).not.toHaveBeenCalled();
});
