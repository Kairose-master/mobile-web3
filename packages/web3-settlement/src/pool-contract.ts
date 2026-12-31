import { encodeAbiParameters, keccak256, toHex, type Account, type Chain, type PublicClient, type Transport, type WalletClient } from "viem";

type Addr = `0x${string}`;
type Hex = `0x${string}`;

const INBOUND_ESCROW_INPUTS = [{ name: "payer", type: "address" }, { name: "conversionId", type: "bytes32" }] as const;

/** Solidity struct OwnerApprovalData. Field order matches the EIP-712 OwnerApproval type. */
export const OWNER_APPROVAL_COMPONENTS = [
  { name: "conversionId", type: "bytes32" },
  { name: "quoteHash", type: "bytes32" },
  { name: "partnerIdHash", type: "bytes32" },
  { name: "owner", type: "address" },
  { name: "agent", type: "address" },
  { name: "agentIdHash", type: "bytes32" },
  { name: "direction", type: "uint8" },
  { name: "amountIn", type: "uint256" },
  { name: "amountOut", type: "uint256" },
  { name: "recipient", type: "address" },
  { name: "nonce", type: "uint256" },
  { name: "deadline", type: "uint256" },
] as const;

/** ABI of contracts/src/OkrwConversionPool.sol (native OKRW pool + inbound escrow). */
export const OKRW_CONVERSION_POOL_ABI = [
  { type: "constructor", stateMutability: "nonpayable", inputs: [{ name: "issuer_", type: "address" }, { name: "coordinator_", type: "address" }, { name: "maxPerTx_", type: "uint256" }] },
  { type: "receive", stateMutability: "payable" },
  { type: "function", name: "issuer", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "coordinator", stateMutability: "view", inputs: [], outputs: [{ type: "address" }] },
  { type: "function", name: "maxPerTx", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "paused", stateMutability: "view", inputs: [], outputs: [{ type: "bool" }] },
  { type: "function", name: "totalEscrowed", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "poolBalance", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "availablePoolBalance", stateMutability: "view", inputs: [], outputs: [{ type: "uint256" }] },
  { type: "function", name: "fund", stateMutability: "payable", inputs: [], outputs: [] },
  { type: "function", name: "withdraw", stateMutability: "nonpayable", inputs: [{ name: "to", type: "address" }, { name: "amount", type: "uint256" }], outputs: [] },
  { type: "function", name: "setCoordinator", stateMutability: "nonpayable", inputs: [{ name: "c", type: "address" }], outputs: [] },
  { type: "function", name: "setMaxPerTx", stateMutability: "nonpayable", inputs: [{ name: "cap", type: "uint256" }], outputs: [] },
  { type: "function", name: "setPaused", stateMutability: "nonpayable", inputs: [{ name: "p", type: "bool" }], outputs: [] },
  { type: "function", name: "partnerRegistrars", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ type: "address" }] },
  { type: "function", name: "registeredOwnerAccount", stateMutability: "view", inputs: [{ type: "bytes32" }, { type: "address" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "isRegisteredOwner", stateMutability: "view", inputs: [{ name: "partnerIdHash", type: "bytes32" }, { name: "owner", type: "address" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "setPartnerRegistrar", stateMutability: "nonpayable", inputs: [{ name: "partnerIdHash", type: "bytes32" }, { name: "registrar", type: "address" }], outputs: [] },
  { type: "function", name: "registerOwner", stateMutability: "nonpayable", inputs: [{ name: "partnerIdHash", type: "bytes32" }, { name: "owner", type: "address" }, { name: "accountIdHash", type: "bytes32" }], outputs: [] },
  { type: "function", name: "registerOwners", stateMutability: "nonpayable", inputs: [{ name: "partnerIdHash", type: "bytes32" }, { name: "owners", type: "address[]" }, { name: "accountIdHashes", type: "bytes32[]" }], outputs: [] },
  { type: "function", name: "revokeOwner", stateMutability: "nonpayable", inputs: [{ name: "partnerIdHash", type: "bytes32" }, { name: "owner", type: "address" }], outputs: [] },
  { type: "function", name: "getOutboundStatus", stateMutability: "view", inputs: [{ name: "conversionId", type: "bytes32" }], outputs: [{ name: "isSettled", type: "bool" }, { name: "recipient", type: "address" }, { name: "amount", type: "uint256" }] },
  { type: "function", name: "settleOutboundWithOwnerApproval", stateMutability: "nonpayable", inputs: [{ name: "approval", type: "tuple", components: OWNER_APPROVAL_COMPONENTS }, { name: "signature", type: "bytes" }], outputs: [] },
  { type: "function", name: "verifyOwnerApproval", stateMutability: "view", inputs: [{ name: "approval", type: "tuple", components: OWNER_APPROVAL_COMPONENTS }, { name: "signature", type: "bytes" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "ownerApprovalDigest", stateMutability: "view", inputs: [{ name: "approval", type: "tuple", components: OWNER_APPROVAL_COMPONENTS }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "hashOwnerApproval", stateMutability: "pure", inputs: [{ name: "approval", type: "tuple", components: OWNER_APPROVAL_COMPONENTS }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "domainSeparatorForPartner", stateMutability: "view", inputs: [{ name: "partnerIdHash", type: "bytes32" }], outputs: [{ type: "bytes32" }] },
  { type: "function", name: "revokeNonce", stateMutability: "nonpayable", inputs: [{ name: "nonce", type: "uint256" }], outputs: [] },
  { type: "function", name: "usedOwnerNonces", stateMutability: "view", inputs: [{ name: "owner", type: "address" }, { name: "nonce", type: "uint256" }], outputs: [{ type: "bool" }] },
  { type: "function", name: "depositInbound", stateMutability: "payable", inputs: [{ name: "conversionId", type: "bytes32" }, { name: "payer", type: "address" }], outputs: [] },
  { type: "function", name: "releaseInbound", stateMutability: "nonpayable", inputs: INBOUND_ESCROW_INPUTS, outputs: [] },
  { type: "function", name: "refundInbound", stateMutability: "nonpayable", inputs: INBOUND_ESCROW_INPUTS, outputs: [] },
  { type: "function", name: "getInboundEscrow", stateMutability: "view", inputs: INBOUND_ESCROW_INPUTS, outputs: [{ name: "state", type: "uint8" }, { name: "recordedPayer", type: "address" }, { name: "amount", type: "uint256" }] },
  { type: "function", name: "inboundEscrowKey", stateMutability: "pure", inputs: INBOUND_ESCROW_INPUTS, outputs: [{ type: "bytes32" }] },
  { type: "function", name: "escrows", stateMutability: "view", inputs: [{ type: "bytes32" }], outputs: [{ name: "state", type: "uint8" }, { name: "payer", type: "address" }, { name: "amount", type: "uint256" }] },
  { type: "event", name: "Funded", inputs: [{ name: "from", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }] },
  { type: "event", name: "Withdrawn", inputs: [{ name: "issuer", type: "address", indexed: true }, { name: "to", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }] },
  { type: "event", name: "Settled", inputs: [{ name: "conversionId", type: "bytes32", indexed: true }, { name: "recipient", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }] },
  { type: "event", name: "InboundDeposited", inputs: [{ name: "conversionId", type: "bytes32", indexed: true }, { name: "payer", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }] },
  { type: "event", name: "InboundReleased", inputs: [{ name: "conversionId", type: "bytes32", indexed: true }, { name: "payer", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }] },
  { type: "event", name: "InboundRefunded", inputs: [{ name: "conversionId", type: "bytes32", indexed: true }, { name: "payer", type: "address", indexed: true }, { name: "amount", type: "uint256", indexed: false }] },
  { type: "event", name: "OwnerApprovalSettled", inputs: [{ name: "conversionId", type: "bytes32", indexed: true }, { name: "owner", type: "address", indexed: true }, { name: "partnerIdHash", type: "bytes32", indexed: true }, { name: "nonce", type: "uint256", indexed: false }, { name: "recipient", type: "address", indexed: false }, { name: "amountOut", type: "uint256", indexed: false }] },
  { type: "event", name: "OwnerNonceRevoked", inputs: [{ name: "owner", type: "address", indexed: true }, { name: "nonce", type: "uint256", indexed: true }] },
  { type: "event", name: "PartnerRegistrarUpdated", inputs: [{ name: "partnerIdHash", type: "bytes32", indexed: true }, { name: "registrar", type: "address", indexed: true }] },
  { type: "event", name: "OwnerRegistered", inputs: [{ name: "partnerIdHash", type: "bytes32", indexed: true }, { name: "owner", type: "address", indexed: true }, { name: "accountIdHash", type: "bytes32", indexed: true }] },
  { type: "event", name: "OwnerRevoked", inputs: [{ name: "partnerIdHash", type: "bytes32", indexed: true }, { name: "owner", type: "address", indexed: true }] },
  { type: "error", name: "NotIssuer", inputs: [] },
  { type: "error", name: "NotCoordinator", inputs: [] },
  { type: "error", name: "NotPayerOrCoordinator", inputs: [] },
  { type: "error", name: "Paused", inputs: [] },
  { type: "error", name: "ZeroAddress", inputs: [] },
  { type: "error", name: "ZeroAmount", inputs: [] },
  { type: "error", name: "Reentrancy", inputs: [] },
  { type: "error", name: "TransferFailed", inputs: [] },
  { type: "error", name: "DuplicateConversion", inputs: [{ name: "conversionId", type: "bytes32" }] },
  { type: "error", name: "ExceedsPerTxCap", inputs: [{ name: "amount", type: "uint256" }, { name: "cap", type: "uint256" }] },
  { type: "error", name: "InsufficientLiquidity", inputs: [{ name: "available", type: "uint256" }, { name: "requested", type: "uint256" }] },
  { type: "error", name: "InvalidEscrowState", inputs: [{ name: "conversionId", type: "bytes32" }, { name: "state", type: "uint8" }] },
  { type: "error", name: "ApprovalExpired", inputs: [{ name: "deadline", type: "uint256" }, { name: "currentTime", type: "uint256" }] },
  { type: "error", name: "NonceAlreadyUsed", inputs: [{ name: "owner", type: "address" }, { name: "nonce", type: "uint256" }] },
  { type: "error", name: "InvalidDirection", inputs: [{ name: "direction", type: "uint8" }] },
  { type: "error", name: "InvalidSignature", inputs: [] },
  { type: "error", name: "InvalidSignatureLength", inputs: [] },
  { type: "error", name: "InvalidSignatureS", inputs: [] },
  { type: "error", name: "InvalidSignatureV", inputs: [] },
  { type: "error", name: "NotIssuerOrRegistrar", inputs: [] },
  { type: "error", name: "ZeroAccountId", inputs: [] },
  { type: "error", name: "ArrayLengthMismatch", inputs: [] },
  { type: "error", name: "OwnerNotRegistered", inputs: [{ name: "partnerIdHash", type: "bytes32" }, { name: "owner", type: "address" }] },
] as const;

export const ESCROW_STATES = ["none", "escrowed", "released", "refunded"] as const;
export type InboundEscrowState = (typeof ESCROW_STATES)[number];

const SUFFIX = /:(pay|refund|release|commit)$/;
/** Strips coordinator phase suffixes so deposit/release/refund of one conversion share an id. */
export function normalizeConversionKey(idempotencyKey: string): string {
  return idempotencyKey.replace(SUFFIX, "");
}
/** bytes32 on-chain conversion id = keccak256(normalized idempotency key). */
export function conversionIdFromKey(idempotencyKey: string): Hex {
  return keccak256(toHex(normalizeConversionKey(idempotencyKey)));
}

function inboundEscrowArgs(payer: Addr, conversionId: Hex) {
  if (!payer) throw new Error("INBOUND_PAYER_REQUIRED");
  return [payer, conversionId] as const;
}

/** Storage key for the pool's `escrows(bytes32)` getter. */
export function inboundEscrowKey(payer: Addr, conversionId: Hex): Hex {
  return keccak256(encodeAbiParameters(INBOUND_ESCROW_INPUTS, inboundEscrowArgs(payer, conversionId)));
}

type Uint = bigint | number | string;

/**
 * An owner's EIP-712 approval as the pool contract takes it. Numbers can be bigints or decimal strings,
 * so a protocol v1 `OwnerApprovalEnvelope` can be passed as is. The contract builds the signing domain itself.
 */
export interface SignedOwnerApproval {
  message: {
    conversionId: Hex;
    quoteHash: Hex;
    partnerIdHash: Hex;
    owner: Addr;
    agent: Addr;
    agentIdHash: Hex;
    direction: number;
    amountIn: Uint;
    amountOut: Uint;
    recipient: Addr;
    nonce: Uint;
    deadline: Uint;
  };
  signature: Hex;
}

/** What the owner must have signed for one outbound settlement. */
export interface OwnerApprovalRequest {
  appId: string;
  quoteId: string;
  idempotencyKey: string;
  /** `conversionIdFromKey(idempotencyKey)`; the approval must carry this id. */
  conversionId: Hex;
  recipient: Addr;
  amountOutWei: bigint;
}

export interface PoolSettlerOptions {
  /**
   * Fallback lookup when the caller does not supply an owner approval. A new payout fails with
   * OWNER_APPROVAL_REQUIRED if neither source supplies one.
   */
  getOwnerApproval?: (request: OwnerApprovalRequest) => Promise<SignedOwnerApproval | undefined> | SignedOwnerApproval | undefined;
  /**
   * Multiplier from caller "minor" units to wei. Default 1n (callers already pass 18-decimal wei).
   * If an upstream layer uses 6-decimal OKRW minor units, pass 10n ** 12n.
   */
  minorToWei?: bigint;
}

type Pub = PublicClient<Transport, Chain | undefined>;
type Wal = WalletClient<Transport, Chain | undefined, Account>;

export class OkrwConversionPoolClient {
  readonly mode = "maroo-viem-rpc" as const;
  constructor(readonly publicClient: Pub, readonly walletClient: Wal | undefined, readonly poolAddress: Addr) {}

  private wallet(): Wal {
    if (!this.walletClient) throw new Error("OkrwConversionPoolClient: no wallet configured");
    return this.walletClient;
  }

  private async write(functionName: string, args: readonly unknown[], value?: bigint): Promise<Hex> {
    const w = this.wallet();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const req: any = { address: this.poolAddress, abi: OKRW_CONVERSION_POOL_ABI, functionName, args, account: w.account, chain: w.chain };
    if (value !== undefined) req.value = value;
    // simulate first so reverts surface with decoded custom errors before broadcasting
    const { request } = await this.publicClient.simulateContract(req);
    const hash = await w.writeContract(request as never);
    const rcpt = await this.publicClient.waitForTransactionReceipt({ hash });
    if (rcpt.status !== "success") throw new Error(`POOL_TX_REVERTED: ${functionName} ${hash}`);
    return hash;
  }

  fund(amountWei: bigint) { return this.write("fund", [], amountWei); }
  withdraw(to: Addr, amountWei: bigint) { return this.write("withdraw", [to, amountWei]); }
  setPartnerRegistrar(partnerIdHash: Hex, registrar: Addr): Promise<Hex> {
    return this.write("setPartnerRegistrar", [partnerIdHash, registrar]);
  }
  registerOwner(partnerIdHash: Hex, owner: Addr, accountIdHash: Hex): Promise<Hex> {
    return this.write("registerOwner", [partnerIdHash, owner, accountIdHash]);
  }
  registerOwners(partnerIdHash: Hex, owners: readonly Addr[], accountIdHashes: readonly Hex[]): Promise<Hex> {
    return this.write("registerOwners", [partnerIdHash, owners, accountIdHashes]);
  }
  revokeOwner(partnerIdHash: Hex, owner: Addr): Promise<Hex> {
    return this.write("revokeOwner", [partnerIdHash, owner]);
  }
  isRegisteredOwner(partnerIdHash: Hex, owner: Addr): Promise<boolean> {
    return this.publicClient.readContract({ address: this.poolAddress, abi: OKRW_CONVERSION_POOL_ABI, functionName: "isRegisteredOwner", args: [partnerIdHash, owner] });
  }
  registeredOwnerAccount(partnerIdHash: Hex, owner: Addr): Promise<Hex> {
    return this.publicClient.readContract({ address: this.poolAddress, abi: OKRW_CONVERSION_POOL_ABI, functionName: "registeredOwnerAccount", args: [partnerIdHash, owner] });
  }
  /** The only outbound payment path. The wallet must be the pool's coordinator; the approval must be signed by its owner. */
  async settleOutboundWithOwnerApproval({ message: m, signature }: SignedOwnerApproval): Promise<Hex> {
    // viem rejects mixed-case addresses with a bad checksum. Lowercase encodes the same.
    const lower = (a: Addr) => a.toLowerCase() as Addr;
    const approval = {
      ...m,
      owner: lower(m.owner),
      agent: lower(m.agent),
      recipient: lower(m.recipient),
      amountIn: BigInt(m.amountIn),
      amountOut: BigInt(m.amountOut),
      nonce: BigInt(m.nonce),
      deadline: BigInt(m.deadline),
    };
    return this.write("settleOutboundWithOwnerApproval", [approval, signature]);
  }
  depositInbound(conversionId: Hex, payer: Addr, amountWei: bigint) { return this.write("depositInbound", [conversionId, payer], amountWei); }
  releaseInbound(payer: Addr, conversionId: Hex) { return this.write("releaseInbound", inboundEscrowArgs(payer, conversionId)); }
  refundInbound(payer: Addr, conversionId: Hex) { return this.write("refundInbound", inboundEscrowArgs(payer, conversionId)); }

  async getOutboundStatus(conversionId: Hex): Promise<{ isSettled: boolean; recipient: Addr; amount: bigint }> {
    const [isSettled, recipient, amount] = await this.publicClient.readContract({ address: this.poolAddress, abi: OKRW_CONVERSION_POOL_ABI, functionName: "getOutboundStatus", args: [conversionId] });
    return { isSettled, recipient, amount };
  }
  async getInboundEscrow(payer: Addr, conversionId: Hex): Promise<{ state: InboundEscrowState; payer: Addr; amount: bigint }> {
    const [s, recordedPayer, amount] = await this.publicClient.readContract({ address: this.poolAddress, abi: OKRW_CONVERSION_POOL_ABI, functionName: "getInboundEscrow", args: inboundEscrowArgs(payer, conversionId) });
    return { state: ESCROW_STATES[s] ?? "none", payer: recordedPayer, amount };
  }
  async getPoolBalance(): Promise<{ total: bigint; available: bigint; escrowed: bigint }> {
    const read = (functionName: "poolBalance" | "availablePoolBalance" | "totalEscrowed") =>
      this.publicClient.readContract({ address: this.poolAddress, abi: OKRW_CONVERSION_POOL_ABI, functionName });
    const [total, available, escrowed] = await Promise.all([read("poolBalance"), read("availablePoolBalance"), read("totalEscrowed")]);
    return { total, available, escrowed };
  }

  /**
   * Pool adapter for app2app; wrap the raw status lookup for coordinator reconciliation.
   * The wallet must be the pool's coordinator for settle/release/refund. payIntoAppPool deposits into escrow
   * from the wallet account on behalf of `payer` (in production the payer would sign depositInbound directly).
   * The signed pool approval (provided directly or by `getOwnerApproval`) must use the idempotency-derived conversion ID.
   * Idempotent: re-checks on-chain state before writing so retries never double-pay.
   * Inbound reads and retries require the original payer; a conversion ID alone can identify many escrows.
   */
  toOkrwPoolSettler(opts: PoolSettlerOptions = {}) {
    const scale = opts.minorToWei ?? 1n;
    const mode = this.mode;
    const done = (txHash: Hex) => ({ txHash, mode });
    const NOOP = ("0x" + "0".repeat(64)) as Hex;
    return {
      settleFromConversionPool: async (i: { appId: string; quoteId: string; recipient: Addr; amountOkrwMinor: bigint; idempotencyKey: string; ownerApproval?: SignedOwnerApproval }) => {
        const id = conversionIdFromKey(i.idempotencyKey);
        const wei = i.amountOkrwMinor * scale;
        const st = await this.getOutboundStatus(id);
        if (st.isSettled) {
          if (st.recipient.toLowerCase() !== i.recipient.toLowerCase() || st.amount !== wei) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
          return done(NOOP);
        }
        const approval = i.ownerApproval ?? await opts.getOwnerApproval?.({
          appId: i.appId, quoteId: i.quoteId, idempotencyKey: i.idempotencyKey, conversionId: id, recipient: i.recipient, amountOutWei: wei,
        });
        if (!approval) throw new Error("OWNER_APPROVAL_REQUIRED");
        const m = approval.message;
        if (m.conversionId.toLowerCase() !== id.toLowerCase() || m.recipient.toLowerCase() !== i.recipient.toLowerCase() || BigInt(m.amountOut) !== wei) {
          throw new Error("OWNER_APPROVAL_MISMATCH");
        }
        return done(await this.settleOutboundWithOwnerApproval(approval));
      },
      getOutboundSettlementStatus: async (idempotencyKey: string) => {
        const result = await this.getOutboundStatus(conversionIdFromKey(idempotencyKey));
        return { ...result, status: result.isSettled ? "settled" as const : "not_found" as const };
      },
      payIntoAppPool: async (i: { appId: string; quoteId: string; payer: Addr; appPoolAddress: Addr; amountOkrwMinor: bigint; idempotencyKey: string }) => {
        if (i.appPoolAddress.toLowerCase() !== this.poolAddress.toLowerCase()) throw new Error("APP_POOL_MISMATCH");
        const id = conversionIdFromKey(i.idempotencyKey);
        const wei = i.amountOkrwMinor * scale;
        const e = await this.getInboundEscrow(i.payer, id);
        if (e.state !== "none") {
          if (e.payer.toLowerCase() !== i.payer.toLowerCase() || e.amount !== wei) throw new Error("IDEMPOTENCY_KEY_CONFLICT");
          return done(NOOP);
        }
        return done(await this.depositInbound(id, i.payer, wei));
      },
      releaseInbound: async (i: { idempotencyKey: string; payer: Addr }) => {
        const id = conversionIdFromKey(i.idempotencyKey);
        const e = await this.getInboundEscrow(i.payer, id);
        if (e.state === "released") return done(NOOP);
        if (e.state !== "escrowed") throw new Error(`ESCROW_BAD_STATE: ${e.state}`);
        return done(await this.releaseInbound(i.payer, id));
      },
      refundFromAppPool: async (i: { appId: string; quoteId: string; payer: Addr; appPoolAddress: Addr; amountOkrwMinor: bigint; reason: string; idempotencyKey: string }) => {
        const id = conversionIdFromKey(i.idempotencyKey);
        const e = await this.getInboundEscrow(i.payer, id);
        if (e.state === "refunded") return done(NOOP);
        if (e.state !== "escrowed") throw new Error(`ESCROW_BAD_STATE: ${e.state}`);
        return done(await this.refundInbound(i.payer, id));
      },
      getInboundEscrowStatus: async (idempotencyKey: string, payer: Addr) => {
        const result = await this.getInboundEscrow(payer, conversionIdFromKey(idempotencyKey));
        return { ...result, status: result.state };
      },
    };
  }
}
