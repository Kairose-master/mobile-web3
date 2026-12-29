/**
 * x402 v2 `exact` scheme, `transaction-proof` asset transfer method, EVM binding (native ETH-style
 * asset only, top-level transfers only, `signature` binding mode only, `upfront` flow).
 * Facilitator (viem PublicClient-compatible reader), Node http middleware, and client (viem WalletClient).
 *
 * Spec: specs/schemes/exact/scheme_exact_transaction_proof.md and scheme_exact_evm.md §4.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { x402Version } from "@x402/core";
import type { Network, PaymentPayload, PaymentRequired, PaymentRequirements, SettleResponse } from "@x402/core/types";
import {
  decodePaymentRequiredHeader, decodePaymentResponseHeader, decodePaymentSignatureHeader,
  encodePaymentRequiredHeader, encodePaymentResponseHeader, encodePaymentSignatureHeader,
} from "@x402/core/http";
import { hashMessage, recoverMessageAddress, type Account, type Chain, type Hex, type PublicClient, type Transport, type WalletClient } from "viem";
import { ERC7528_NATIVE_ASSET, NATIVE_TRANSFER_EXTRA } from "./x402.js";
import { SqliteConsumptionStore, type ConsumptionStore } from "./x402-store.js";

export * from "./x402-store.js";

export const TRANSACTION_PROOF_DOMAIN = "x402:exact:transaction-proof:1" as const;
export const DEFAULT_MAX_TIMEOUT_SECONDS = 300;
export const DEFAULT_SKEW_SECONDS = 60;
export const ERC1271_MAGIC_VALUE = "0x1626ba7e" as const;

/** Spec error codes (scheme_exact_transaction_proof.md "Error Codes"). */
export const TP_ERR = {
  payload: "invalid_exact_transaction_proof_payload",
  paymentFlow: "invalid_exact_transaction_proof_payment_flow",
  bindingMode: "invalid_exact_transaction_proof_binding_mode",
  requirementsMismatch: "invalid_exact_transaction_proof_requirements_mismatch",
  requestBinding: "invalid_exact_transaction_proof_request_binding",
  requestMismatch: "invalid_exact_transaction_proof_request_mismatch",
  maxTimeout: "invalid_exact_transaction_proof_max_timeout",
  signature: "invalid_exact_transaction_proof_signature",
  notFound: "invalid_exact_transaction_proof_transaction_not_found",
  failed: "invalid_exact_transaction_proof_transaction_failed",
  transferMismatch: "invalid_exact_transaction_proof_transfer_mismatch",
  insufficientAmount: "invalid_exact_transaction_proof_insufficient_amount",
  expired: "invalid_exact_transaction_proof_expired",
  duplicate: "duplicate_settlement",
  pending: "settlement_pending",
  // core x402 codes used for conditions the method spec does not name
  version: "invalid_x402_version",
  scheme: "unsupported_scheme",
  requirements: "invalid_payment_requirements",
  network: "invalid_network",
} as const;

export interface TransactionProofBinding {
  amount: string; asset: string; domain: string; network: string;
  payTo: string; payer: string; requestHash: string; transactionId: string;
}

/** Payload carried in PaymentPayload.payload for transaction-proof / signature mode (exactly these fields). */
export interface TransactionProofPayload { transactionId: Hex; payer: Hex; signature: Hex }

const HASH32 = /^0x[0-9a-fA-F]{64}$/;
const ADDR = /^0x[0-9a-fA-F]{40}$/;
const HEX = /^0x(?:[0-9a-fA-F]{2})+$/;
const REQ_HASH = /^[0-9a-f]{64}$/;
const DEC = /^(0|[1-9][0-9]*)$/;

export function buildTransactionProofBinding(i: {
  amount: string | bigint; network: string; payTo: string; payer: string; transactionId: string; requestHash?: string; asset?: string;
}): TransactionProofBinding {
  const requestHash = i.requestHash ?? "";
  if (requestHash !== "" && !REQ_HASH.test(requestHash)) throw new Error("INVALID_REQUEST_HASH");
  return {
    amount: BigInt(i.amount).toString(),
    asset: (i.asset ?? ERC7528_NATIVE_ASSET).toLowerCase(),
    domain: TRANSACTION_PROOF_DOMAIN,
    network: i.network,
    payTo: i.payTo.toLowerCase(),
    payer: i.payer.toLowerCase(),
    requestHash,
    transactionId: i.transactionId.toLowerCase(),
  };
}

/** RFC 8785 JCS for JSON values (keys sorted by UTF-16 code units; strings via JSON.stringify). */
export function jcs(v: unknown): string {
  if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") { if (!Number.isFinite(v)) throw new Error("JCS_NON_FINITE"); return JSON.stringify(v); }
  if (Array.isArray(v)) return "[" + v.map(jcs).join(",") + "]";
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    return "{" + Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${jcs(o[k])}`).join(",") + "}";
  }
  throw new Error("JCS_UNSUPPORTED");
}
export function canonicalizeBinding(b: TransactionProofBinding): string { return jcs(b); }
export function canonicalBindingBytes(b: TransactionProofBinding): Uint8Array { return new TextEncoder().encode(canonicalizeBinding(b)); }

/** signature-mode consumption key: network:transactionId:payTo:payer (lowercase canonical encodings). */
export function transactionProofConsumptionKey(network: string, transactionId: string, payTo: string, payer: string): string {
  return `${network}:${transactionId.toLowerCase()}:${payTo.toLowerCase()}:${payer.toLowerCase()}`;
}

export function nativePaymentRequirements(i: {
  chainId: number; payTo: Hex; amount: bigint | string; maxTimeoutSeconds?: number; extra?: Record<string, unknown>;
}): PaymentRequirements {
  return {
    scheme: "exact", network: `eip155:${i.chainId}` as Network, asset: ERC7528_NATIVE_ASSET,
    amount: BigInt(i.amount).toString(), payTo: i.payTo, maxTimeoutSeconds: i.maxTimeoutSeconds ?? DEFAULT_MAX_TIMEOUT_SECONDS,
    extra: { symbol: "OKRW", ...NATIVE_TRANSFER_EXTRA, ...(i.extra ?? {}) },
  };
}

// ---------------- request binding field checks ----------------
type Extra = Record<string, unknown> | undefined;
const RB_FIELDS = ["requestBindingProfile", "requestBindingParams", "requestHash"] as const;

/** null = absent, "ok" = all present + well-formed, "bad" = partial / malformed / unsupported profile. */
export function requestBindingState(extra: Extra): null | "ok" | "bad" {
  const present = RB_FIELDS.filter((f) => extra?.[f] !== undefined);
  if (present.length === 0) return null;
  if (present.length !== 3) return "bad";
  const profile = extra!.requestBindingProfile, params = extra!.requestBindingParams as Record<string, unknown>, hash = extra!.requestHash;
  if (typeof hash !== "string" || !REQ_HASH.test(hash)) return "bad";
  if (!params || typeof params !== "object" || Array.isArray(params)) return "bad";
  const sortedUnique = (a: unknown) => Array.isArray(a) && a.every((x) => typeof x === "string")
    && a.every((x, i) => i === 0 || (a[i - 1] as string) < x);
  if (profile === "http:1") {
    const h = params.headers;
    if (Object.keys(params).length !== 1 || !sortedUnique(h)) return "bad";
    if ((h as string[]).some((n) => n !== n.toLowerCase() || n === "payment-signature")) return "bad";
    return "ok";
  }
  if (profile === "mcp:1") {
    if (Object.keys(params).length !== 2 || typeof params.server !== "string" || !sortedUnique(params.metadata)) return "bad";
    return "ok";
  }
  return "bad";
}
const requestBindingEqual = (a: Extra, b: Extra) => RB_FIELDS.every((f) => {
  const x = a?.[f], y = b?.[f];
  if (x === undefined || y === undefined) return x === y;
  try { return jcs(x) === jcs(y); } catch { return false; }
});

// ---------------- Facilitator ----------------
export interface VerifyResult { isValid: boolean; invalidReason?: string; payer?: string }

/**
 * Chain reader; viem PublicClient satisfies it. `getChainId` (network check) and `getCode` +
 * `readContract` (ERC-1271) are optional: without them those checks are skipped / unsupported.
 */
export type NativeChainReader = Pick<PublicClient, "getTransaction" | "getTransactionReceipt" | "getBlockNumber" | "getBlock">
  & Partial<Pick<PublicClient, "getChainId" | "getCode" | "readContract">>;

export interface NativeFacilitatorOptions {
  publicClient: NativeChainReader;
  /** Finality: block depth (including block counts as 1). Default 1. */
  minConfirmations?: number;
  /** Durable store. Default: SqliteConsumptionStore at `storePath` / $X402_CONSUMPTION_DB / ~/.mobile-web3/. */
  store?: ConsumptionStore;
  storePath?: string;
  /** Advertised proof age bound; requirements with a different maxTimeoutSeconds are rejected. Default 300. */
  maxTimeoutSeconds?: number;
  /** Clock-skew allowance, default 60 s. */
  skewSeconds?: number;
  /** Clock (unix seconds); injectable for tests. */
  now?: () => number;
}

const lc = (s: unknown) => (typeof s === "string" ? s.toLowerCase() : undefined);
const eqAddr = (a: unknown, b: unknown) => !!lc(a) && lc(a) === lc(b);

const ERC1271_ABI = [{ type: "function", name: "isValidSignature", stateMutability: "view",
  inputs: [{ name: "hash", type: "bytes32" }, { name: "signature", type: "bytes" }], outputs: [{ name: "", type: "bytes4" }] }] as const;

type Checked = { ok: true; payer: Hex; txid: Hex; blockTime: number; key: string } | { ok: false; reason: string; payer?: string; pending?: boolean };

export class X402NativeFacilitator {
  readonly store: ConsumptionStore;
  readonly maxTimeoutSeconds: number;
  readonly skewSeconds: number;
  readonly bindingModes = ["signature"] as const;
  private readonly minConfirmations: number;
  private readonly now: () => number;
  private chainIdCache?: Promise<number>;

  constructor(private readonly opts: NativeFacilitatorOptions) {
    this.store = opts.store ?? new SqliteConsumptionStore(opts.storePath);
    this.minConfirmations = Math.max(1, opts.minConfirmations ?? 1);
    this.maxTimeoutSeconds = opts.maxTimeoutSeconds ?? DEFAULT_MAX_TIMEOUT_SECONDS;
    this.skewSeconds = opts.skewSeconds ?? DEFAULT_SKEW_SECONDS;
    this.now = opts.now ?? (() => Math.floor(Date.now() / 1000));
  }

  /** What this facilitator would advertise in /supported (no /supported endpoint is served). */
  supportedKind(network: string) {
    return { x402Version: 2, scheme: "exact", network, extra: { "transaction-proof": { bindingModes: [...this.bindingModes], maxTimeoutSeconds: this.maxTimeoutSeconds } } };
  }

  static consumptionKey = transactionProofConsumptionKey;

  private presentable(blockTime: number): boolean { return this.now() <= blockTime + this.maxTimeoutSeconds + this.skewSeconds; }

  /** Steps 1-4 of /settle. Records nothing. */
  private async check(pp: PaymentPayload, req: PaymentRequirements): Promise<Checked> {
    const fail = (reason: string, payer?: string, pending = false): Checked => ({ ok: false, reason, payer, pending });
    // ---- Step 1: structure ----
    if (pp?.x402Version !== 2) return fail(TP_ERR.version);
    const acc = pp.accepted;
    if (!acc || !req) return fail(TP_ERR.requirements);
    if (acc.scheme !== "exact" || req.scheme !== "exact") return fail(TP_ERR.scheme);
    const ax = acc.extra as Extra, rx = req.extra as Extra;
    if (rx?.assetTransferMethod !== "transaction-proof") return fail(TP_ERR.requirements);
    if (ax?.assetTransferMethod !== "transaction-proof") return fail(TP_ERR.requirementsMismatch);
    if (rx?.paymentFlow !== "upfront" || ax?.paymentFlow !== "upfront") return fail(TP_ERR.paymentFlow);
    const rMode = rx?.bindingMode ?? "signature", aMode = ax?.bindingMode ?? "signature";
    if (rMode !== aMode || !(this.bindingModes as readonly unknown[]).includes(rMode)) return fail(TP_ERR.bindingMode);
    const m = /^eip155:([1-9][0-9]*)$/.exec(String(req.network));
    if (!m) return fail(TP_ERR.network);
    if (!ADDR.test(String(req.payTo)) || !DEC.test(String(req.amount)) || !ADDR.test(String(req.asset))) return fail(TP_ERR.requirements);
    if (!eqAddr(req.asset, ERC7528_NATIVE_ASSET)) return fail(TP_ERR.requirements); // only native asset supported
    if (rx?.internalNativeTransfers === true) return fail(TP_ERR.requirements); // no call tracing support
    if (acc.network !== req.network || !eqAddr(acc.asset, req.asset) || !eqAddr(acc.payTo, req.payTo)
      || typeof acc.amount !== "string" || !DEC.test(acc.amount) || BigInt(acc.amount) !== BigInt(req.amount)) return fail(TP_ERR.requirementsMismatch);
    if (requestBindingState(rx) === "bad") return fail(TP_ERR.requestBinding);
    if (!requestBindingEqual(rx, ax)) return fail(TP_ERR.requestMismatch);
    const p = pp.payload as Record<string, unknown> | undefined;
    if (!p || typeof p !== "object") return fail(TP_ERR.payload);
    const keys = Object.keys(p).sort().join(",");
    if (keys !== "payer,signature,transactionId") return fail(TP_ERR.payload);
    if (typeof p.transactionId !== "string" || !HASH32.test(p.transactionId)) return fail(TP_ERR.payload);
    if (typeof p.payer !== "string" || !ADDR.test(p.payer)) return fail(TP_ERR.payload);
    if (typeof p.signature !== "string" || !HEX.test(p.signature)) return fail(TP_ERR.payload, p.payer);
    if (req.maxTimeoutSeconds !== this.maxTimeoutSeconds) return fail(TP_ERR.maxTimeout, p.payer);
    const payer = p.payer as Hex, txid = p.transactionId.toLowerCase() as Hex, signature = p.signature as Hex;

    // ---- Step 2: signature over binding built from paymentRequirements (never accepted/payload) ----
    const binding = buildTransactionProofBinding({ amount: req.amount, asset: req.asset, network: req.network, payTo: req.payTo,
      payer, transactionId: txid, requestHash: (rx?.requestHash as string | undefined) ?? "" });
    if (!(await this.verifySignature(payer, canonicalBindingBytes(binding), signature))) return fail(TP_ERR.signature, payer);

    // ---- network check (RPC chain id must match eip155:<id>) ----
    const rc = this.opts.publicClient;
    if (rc.getChainId) {
      this.chainIdCache ??= rc.getChainId();
      let id: number;
      try { id = await this.chainIdCache; } catch { this.chainIdCache = undefined; return fail(TP_ERR.notFound, payer); }
      if (id !== Number(m[1])) return fail(TP_ERR.network, payer);
    }

    // ---- Step 3: transaction ----
    let tx, receipt;
    try { [tx, receipt] = await Promise.all([rc.getTransaction({ hash: txid }), rc.getTransactionReceipt({ hash: txid })]); }
    catch { return fail(TP_ERR.notFound, payer); }
    if (!tx || !receipt) return fail(TP_ERR.notFound, payer);
    if (receipt.status !== "success") return fail(TP_ERR.failed, payer);
    if (!eqAddr(tx.to, req.payTo) || !eqAddr(tx.from, payer)) return fail(TP_ERR.transferMismatch, payer);
    if (BigInt(tx.value) < BigInt(req.amount)) return fail(TP_ERR.insufficientAmount, payer);
    let blockTime: number;
    try { blockTime = Number((await rc.getBlock({ blockNumber: receipt.blockNumber })).timestamp); }
    catch { return fail(TP_ERR.notFound, payer); }
    if (!Number.isFinite(blockTime) || !this.presentable(blockTime)) return fail(TP_ERR.expired, payer);

    // ---- Step 4: finality ----
    const head = await rc.getBlockNumber({ cacheTime: 0 });
    if (head - receipt.blockNumber + 1n < BigInt(this.minConfirmations)) return fail(TP_ERR.pending, payer, true);
    return { ok: true, payer, txid, blockTime, key: transactionProofConsumptionKey(req.network, txid, req.payTo, payer) };
  }

  /** EIP-191 ecrecover, or ERC-1271 isValidSignature when the payer has code and the reader supports calls. */
  private async verifySignature(payer: Hex, raw: Uint8Array, signature: Hex): Promise<boolean> {
    try { if (eqAddr(await recoverMessageAddress({ message: { raw }, signature }), payer)) return true; } catch { /* fall through */ }
    const rc = this.opts.publicClient;
    if (!rc.getCode || !rc.readContract) return false;
    try {
      const code = await rc.getCode({ address: payer });
      if (!code || code === "0x") return false;
      const r = await rc.readContract({ address: payer, abi: ERC1271_ABI, functionName: "isValidSignature", args: [hashMessage({ raw }), signature] });
      return lc(r) === ERC1271_MAGIC_VALUE;
    } catch { return false; }
  }

  /**
   * Dry run of /settle steps 1-4. Never consumes. Per spec a resource server MUST NOT call /verify
   * for transaction-proof; this exists only for diagnostics/tests.
   */
  async verify(pp: PaymentPayload, req: PaymentRequirements): Promise<VerifyResult> {
    const c = await this.check(pp, req);
    return c.ok ? { isValid: true, payer: c.payer } : { isValid: false, invalidReason: c.reason, payer: c.payer };
  }

  async settle(pp: PaymentPayload, req: PaymentRequirements): Promise<SettleResponse> {
    const raw = (pp?.payload as Record<string, unknown> | undefined)?.transactionId;
    const txid = typeof raw === "string" ? raw.toLowerCase() : "";
    const network = req?.network;
    const c = await this.check(pp, req);
    if (!c.ok) return { success: false, errorReason: c.reason, payer: c.payer, transaction: txid, network };
    // ---- Step 5: claim (re-check window, then single atomic insert) ----
    if (!this.presentable(c.blockTime)) return { success: false, errorReason: TP_ERR.expired, payer: c.payer, transaction: c.txid, network };
    const inserted = await this.store.tryConsume(c.key, { presentableUntil: c.blockTime + this.maxTimeoutSeconds + this.skewSeconds });
    if (!inserted) return { success: false, errorReason: TP_ERR.duplicate, payer: c.payer, transaction: c.txid, network };
    // ---- Step 6: receipt ----
    return { success: true, payer: c.payer, transaction: c.txid, network, amount: req.amount };
  }
}

export function createNativeTransactionProofFacilitator(opts: NativeFacilitatorOptions): X402NativeFacilitator {
  return new X402NativeFacilitator(opts);
}

// ---------------- Node http middleware ----------------
export interface X402Settler { settle(pp: PaymentPayload, req: PaymentRequirements): Promise<SettleResponse> }

export interface X402NodeMiddlewareOptions {
  facilitator: X402Settler;
  /** Server-owned requirements (sent to /settle; never `accepted`). Request binding fields, if any, are the server's responsibility. */
  requirements: PaymentRequirements | ((req: IncomingMessage) => PaymentRequirements);
  resource?: (req: IncomingMessage) => { url: string; description?: string; mimeType?: string };
}

export type X402Handler = (req: IncomingMessage, res: ServerResponse, settlement: SettleResponse) => void | Promise<void>;

function send402(res: ServerResponse, pr: PaymentRequired): void {
  const body = JSON.stringify(pr);
  res.writeHead(402, { "Content-Type": "application/json", "PAYMENT-REQUIRED": encodePaymentRequiredHeader(pr), "Cache-Control": "no-store" });
  res.end(body);
}

/** One request: 402 challenge, or /settle (never /verify) + handler with PAYMENT-RESPONSE header. */
export async function handleX402Request(req: IncomingMessage, res: ServerResponse, opts: X402NodeMiddlewareOptions, handler: X402Handler): Promise<void> {
  const requirements = typeof opts.requirements === "function" ? opts.requirements(req) : opts.requirements;
  const resource = opts.resource?.(req) ?? { url: `http://${req.headers.host ?? "localhost"}${req.url ?? "/"}`, description: "OKRW payment" };
  const base: PaymentRequired = { x402Version, resource, accepts: [requirements] };
  const header = req.headers["payment-signature"];
  const sig = Array.isArray(header) ? header[0] : header;
  if (!sig) return send402(res, base);
  let pp: PaymentPayload;
  try { pp = decodePaymentSignatureHeader(sig); } catch { return send402(res, { ...base, error: "invalid_payment_signature_header" }); }
  let result: SettleResponse;
  try { result = await opts.facilitator.settle(pp, requirements); } catch (e) {
    return send402(res, { ...base, error: `settlement_error: ${(e as Error).message}` });
  }
  res.setHeader("PAYMENT-RESPONSE", encodePaymentResponseHeader(result));
  // settlement_pending (and any failure): do not execute; return so the client can retry with the same payload.
  if (!result.success) return send402(res, { ...base, error: result.errorReason ?? "payment_invalid" });
  await handler(req, res, result);
}

export function createX402NodeMiddleware(opts: X402NodeMiddlewareOptions) {
  return (handler: X402Handler) => (req: IncomingMessage, res: ServerResponse) => handleX402Request(req, res, opts, handler);
}

// ---------------- Client ----------------
export interface X402NativeClientOptions {
  walletClient: WalletClient<Transport, Chain | undefined, Account>;
  publicClient: Pick<PublicClient, "waitForTransactionReceipt">;
  maxAmountWei?: bigint;
  /**
   * The request hash the client computed for the request it intends to make. If the 402 entry
   * carries a request binding, it MUST equal `extra.requestHash` or the client refuses to pay.
   * The binding always uses the entry's `extra.requestHash`.
   */
  requestHash?: string;
  /** Pay entries with a request binding without checking it (not recommended). Default false. */
  allowUnverifiedRequestBinding?: boolean;
  /** If set, payTo must be one of these addresses. */
  allowedPayTo?: string[];
  fetch?: typeof fetch;
  confirmations?: number;
  /** settlement_pending / transaction_not_found retries with the SAME payload. Default 20. */
  maxRetries?: number;
  retryDelayMs?: number;
}

export interface X402NativeFetchResult {
  response: Response;
  paymentResponse?: SettleResponse;
  paymentRequired?: PaymentRequired;
  transactionHash?: Hex;
  paymentSignatureHeader?: string;
  /** Number of paid presentations (1 + retries). */
  attempts?: number;
}

export class X402ClientError extends Error {}

/** Validates a 402 entry before any funds move. Throws X402ClientError on any problem. */
export function validateTransactionProofEntry(a: PaymentRequirements, o: { chainId?: number; maxAmountWei?: bigint; requestHash?: string; allowUnverifiedRequestBinding?: boolean; allowedPayTo?: string[] }): void {
  const x = a.extra as Extra;
  if (a.scheme !== "exact") throw new X402ClientError("UNSUPPORTED_SCHEME");
  const m = /^eip155:([1-9][0-9]*)$/.exec(String(a.network));
  if (!m) throw new X402ClientError("INVALID_NETWORK");
  if (o.chainId !== undefined && Number(m[1]) !== o.chainId) throw new X402ClientError("CHAIN_MISMATCH");
  if (!eqAddr(a.asset, ERC7528_NATIVE_ASSET)) throw new X402ClientError("UNSUPPORTED_ASSET");
  if (typeof a.amount !== "string" || !DEC.test(a.amount) || BigInt(a.amount) === 0n) throw new X402ClientError("INVALID_AMOUNT");
  if (o.maxAmountWei !== undefined && BigInt(a.amount) > o.maxAmountWei) throw new X402ClientError(`AMOUNT_EXCEEDS_CAP: ${a.amount} > ${o.maxAmountWei}`);
  if (!ADDR.test(String(a.payTo))) throw new X402ClientError("INVALID_PAY_TO");
  if (o.allowedPayTo && !o.allowedPayTo.some((p) => eqAddr(p, a.payTo))) throw new X402ClientError("PAY_TO_NOT_ALLOWED");
  if (x?.assetTransferMethod !== "transaction-proof") throw new X402ClientError("UNSUPPORTED_ASSET_TRANSFER_METHOD");
  if (x?.paymentFlow !== "upfront") throw new X402ClientError("UNSUPPORTED_PAYMENT_FLOW");
  if ((x?.bindingMode ?? "signature") !== "signature") throw new X402ClientError("UNSUPPORTED_BINDING_MODE");
  if (x?.internalNativeTransfers !== undefined && typeof x.internalNativeTransfers !== "boolean") throw new X402ClientError("INVALID_EXTRA");
  if (!Number.isInteger(a.maxTimeoutSeconds) || a.maxTimeoutSeconds <= 0) throw new X402ClientError("INVALID_MAX_TIMEOUT");
  const rb = requestBindingState(x);
  if (rb === "bad") throw new X402ClientError("INVALID_REQUEST_BINDING");
  if (rb === "ok") {
    if (o.requestHash !== undefined) { if (o.requestHash !== x!.requestHash) throw new X402ClientError("REQUEST_HASH_MISMATCH"); }
    else if (!o.allowUnverifiedRequestBinding) throw new X402ClientError("UNVERIFIED_REQUEST_BINDING");
  } else if (o.requestHash !== undefined && o.requestHash !== "") throw new X402ClientError("REQUEST_HASH_MISMATCH");
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function createX402NativeClient(opts: X402NativeClientOptions) {
  const f = opts.fetch ?? fetch;
  return {
    async fetch(url: string, init: RequestInit = {}): Promise<X402NativeFetchResult> {
      const first = await f(url, init);
      if (first.status !== 402) return { response: first };
      const h = first.headers.get("PAYMENT-REQUIRED");
      if (!h) throw new X402ClientError("MISSING_PAYMENT_REQUIRED_HEADER");
      const pr = decodePaymentRequiredHeader(h);
      const wc = opts.walletClient;
      // Skip entries we don't implement; take the first one that validates fully.
      const candidates = pr.accepts.filter((a) => a.scheme === "exact" && (a.extra as Extra)?.assetTransferMethod === "transaction-proof"
        && ((a.extra as Extra)?.bindingMode ?? "signature") === "signature" && eqAddr(a.asset, ERC7528_NATIVE_ASSET));
      if (candidates.length === 0) throw new X402ClientError("NO_SUPPORTED_PAYMENT_REQUIREMENT");
      const req = candidates[0]!;
      validateTransactionProofEntry(req, { ...opts, chainId: wc.chain?.id });
      const amount = BigInt(req.amount);
      const hash = await wc.sendTransaction({ account: wc.account, chain: wc.chain, to: req.payTo as Hex, value: amount });
      const receipt = await opts.publicClient.waitForTransactionReceipt({ hash, confirmations: opts.confirmations ?? 1 });
      if (receipt.status !== "success") throw new X402ClientError("PAYMENT_TX_FAILED");
      const paidAt = Date.now();
      const payer = wc.account.address;
      const binding = buildTransactionProofBinding({ amount, asset: req.asset, network: req.network, payTo: req.payTo, payer, transactionId: hash,
        requestHash: ((req.extra as Extra)?.requestHash as string | undefined) ?? "" });
      const signature = await wc.signMessage({ account: wc.account, message: { raw: canonicalBindingBytes(binding) } });
      const payload: TransactionProofPayload = { transactionId: hash, payer, signature };
      const pp: PaymentPayload = { x402Version, resource: pr.resource, accepted: req, payload: payload as unknown as Record<string, unknown> };
      const paymentSignatureHeader = encodePaymentSignatureHeader(pp);
      const headers = new Headers(init.headers);
      headers.set("PAYMENT-SIGNATURE", paymentSignatureHeader);
      const maxRetries = opts.maxRetries ?? 20, delay = opts.retryDelayMs ?? 1000;
      const deadline = paidAt + req.maxTimeoutSeconds * 1000;
      let attempts = 0;
      for (;;) {
        attempts++;
        const response = await f(url, { ...init, headers });
        const rh = response.headers.get("PAYMENT-RESPONSE");
        const paymentResponse = rh ? decodePaymentResponseHeader(rh) : undefined;
        const reason = paymentResponse?.errorReason;
        const retryable = response.status === 402 && (reason === TP_ERR.pending || reason === TP_ERR.notFound);
        // duplicate_settlement and every other failure are terminal; never rebroadcast.
        if (!retryable || attempts > maxRetries || Date.now() + delay > deadline) {
          return { response, paymentRequired: pr, transactionHash: hash, paymentSignatureHeader, paymentResponse, attempts };
        }
        await sleep(delay);
      }
    },
  };
}

export async function fetchWithX402Native(url: string, opts: X402NativeClientOptions, init?: RequestInit): Promise<X402NativeFetchResult> {
  return createX402NativeClient(opts).fetch(url, init);
}
