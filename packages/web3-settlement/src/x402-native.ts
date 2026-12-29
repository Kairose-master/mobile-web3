/**
 * x402 v2 `exact` scheme, native-asset `transaction-proof` flow (upfront, signature binding).
 * Facilitator (viem PublicClient), Node http middleware, and client (viem WalletClient).
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { x402Version } from "@x402/core";
import type { Network, PaymentPayload, PaymentRequired, PaymentRequirements, SettleResponse } from "@x402/core/types";
import {
  decodePaymentRequiredHeader, decodePaymentResponseHeader, decodePaymentSignatureHeader,
  encodePaymentRequiredHeader, encodePaymentResponseHeader, encodePaymentSignatureHeader,
} from "@x402/core/http";
import { verifyMessage, type Account, type Chain, type Hex, type PublicClient, type Transport, type WalletClient } from "viem";
import { ERC7528_NATIVE_ASSET, NATIVE_TRANSFER_EXTRA } from "./x402.js";

export const TRANSACTION_PROOF_DOMAIN = "x402:exact:transaction-proof:1" as const;

export interface TransactionProofBinding {
  amount: string; asset: string; domain: string; network: string;
  payTo: string; payer: string; requestHash: string; transactionId: string;
}

/** Payload carried in PaymentPayload.payload for transaction-proof / signature mode. */
export interface TransactionProofPayload {
  transactionId: Hex; payer: Hex; signature: Hex; requestHash?: string;
}

export function buildTransactionProofBinding(i: {
  amount: string | bigint; network: string; payTo: string; payer: string; transactionId: string; requestHash?: string; asset?: string;
}): TransactionProofBinding {
  const requestHash = (i.requestHash ?? "").toLowerCase();
  if (requestHash !== "" && !/^[0-9a-f]{64}$/.test(requestHash)) throw new Error("INVALID_REQUEST_HASH");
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

/** RFC 8785 JCS for a flat object of string values (keys sorted by UTF-16 code units). */
export function canonicalizeBinding(b: TransactionProofBinding): string {
  const keys = Object.keys(b).sort();
  return "{" + keys.map((k) => `${JSON.stringify(k)}:${JSON.stringify((b as unknown as Record<string, string>)[k])}`).join(",") + "}";
}
export function canonicalBindingBytes(b: TransactionProofBinding): Uint8Array {
  return new TextEncoder().encode(canonicalizeBinding(b));
}

export function nativePaymentRequirements(i: {
  chainId: number; payTo: Hex; amount: bigint | string; maxTimeoutSeconds?: number; extra?: Record<string, unknown>;
}): PaymentRequirements {
  return {
    scheme: "exact", network: `eip155:${i.chainId}` as Network, asset: ERC7528_NATIVE_ASSET,
    amount: BigInt(i.amount).toString(), payTo: i.payTo, maxTimeoutSeconds: i.maxTimeoutSeconds ?? 300,
    extra: { symbol: "OKRW", ...NATIVE_TRANSFER_EXTRA, ...(i.extra ?? {}) },
  };
}

// ---------------- Consumption store ----------------
export interface ConsumptionStore {
  /** Atomically marks key consumed; returns false if already consumed. */
  tryConsume(key: string): boolean | Promise<boolean>;
  release?(key: string): void | Promise<void>;
}
export class InMemoryConsumptionStore implements ConsumptionStore {
  private readonly used = new Set<string>();
  tryConsume(key: string): boolean { if (this.used.has(key)) return false; this.used.add(key); return true; }
  release(key: string): void { this.used.delete(key); }
  has(key: string): boolean { return this.used.has(key); }
}

// ---------------- Facilitator ----------------
export interface VerifyResult { isValid: boolean; invalidReason?: string; payer?: string }

/** Minimal chain reader; viem PublicClient satisfies it. Allows a simulator-backed reader too. */
export type NativeChainReader = Pick<PublicClient, "getTransaction" | "getTransactionReceipt" | "getBlockNumber">;

export interface NativeFacilitatorOptions {
  publicClient: NativeChainReader;
  minConfirmations?: number;
  store?: ConsumptionStore;
}

const eqAddr = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && a.toLowerCase() === b.toLowerCase();

export class X402NativeFacilitator {
  readonly store: ConsumptionStore;
  private readonly minConfirmations: number;
  constructor(private readonly opts: NativeFacilitatorOptions) {
    this.store = opts.store ?? new InMemoryConsumptionStore();
    this.minConfirmations = Math.max(1, opts.minConfirmations ?? 1);
  }

  static consumptionKey(network: string, txHash: string): string { return `${network}:${txHash.toLowerCase()}`; }

  async verify(pp: PaymentPayload, req: PaymentRequirements): Promise<VerifyResult> {
    const fail = (invalidReason: string, payer?: string): VerifyResult => ({ isValid: false, invalidReason, payer });
    if (pp?.x402Version !== 2) return fail("invalid_x402_version");
    const acc = pp.accepted;
    if (!acc || acc.scheme !== "exact" || req.scheme !== "exact") return fail("unsupported_scheme");
    if (acc.network !== req.network) return fail("invalid_network");
    if (!eqAddr(acc.asset, ERC7528_NATIVE_ASSET) || !eqAddr(req.asset, ERC7528_NATIVE_ASSET)) return fail("invalid_asset");
    if (!eqAddr(acc.payTo, req.payTo)) return fail("invalid_pay_to");
    if (acc.amount !== req.amount) return fail("invalid_amount");
    if ((acc.extra as Record<string, unknown> | undefined)?.assetTransferMethod !== "transaction-proof"
      || (req.extra as Record<string, unknown> | undefined)?.assetTransferMethod !== "transaction-proof") return fail("invalid_asset_transfer_method");
    const p = pp.payload as unknown as Partial<TransactionProofPayload>;
    if (!p || typeof p.transactionId !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(p.transactionId)) return fail("invalid_transaction_id");
    if (typeof p.payer !== "string" || !/^0x[0-9a-fA-F]{40}$/.test(p.payer)) return fail("invalid_payer");
    if (typeof p.signature !== "string" || !p.signature.startsWith("0x")) return fail("invalid_signature", p.payer);
    const payer = p.payer;

    let binding: TransactionProofBinding;
    try {
      binding = buildTransactionProofBinding({ amount: req.amount, network: req.network, payTo: req.payTo, payer, transactionId: p.transactionId, requestHash: p.requestHash ?? "" });
    } catch { return fail("invalid_request_hash", payer); }
    let sigOk = false;
    try { sigOk = await verifyMessage({ address: payer as Hex, message: { raw: canonicalBindingBytes(binding) }, signature: p.signature as Hex }); } catch { sigOk = false; }
    if (!sigOk) return fail("invalid_binding_signature", payer);

    const hash = p.transactionId as Hex;
    let tx, receipt;
    try {
      [tx, receipt] = await Promise.all([this.opts.publicClient.getTransaction({ hash }), this.opts.publicClient.getTransactionReceipt({ hash })]);
    } catch { return fail("transaction_not_found", payer); }
    if (receipt.status !== "success") return fail("transaction_failed", payer);
    if (!eqAddr(tx.to, req.payTo)) return fail("wrong_recipient", payer);
    if (!eqAddr(tx.from, payer)) return fail("payer_mismatch", payer);
    if (tx.value < BigInt(req.amount)) return fail("insufficient_amount", payer);
    const head = await this.opts.publicClient.getBlockNumber({ cacheTime: 0 });
    if (head - receipt.blockNumber + 1n < BigInt(this.minConfirmations)) return fail("insufficient_confirmations", payer);
    return { isValid: true, payer };
  }

  async settle(pp: PaymentPayload, req: PaymentRequirements): Promise<SettleResponse> {
    const txid = String((pp?.payload as Record<string, unknown> | undefined)?.transactionId ?? "");
    const v = await this.verify(pp, req);
    if (!v.isValid) return { success: false, errorReason: v.invalidReason, payer: v.payer, transaction: txid, network: req.network };
    const key = X402NativeFacilitator.consumptionKey(req.network, txid);
    if (!(await this.store.tryConsume(key))) return { success: false, errorReason: "transaction_already_consumed", payer: v.payer, transaction: txid, network: req.network };
    return { success: true, payer: v.payer, transaction: txid.toLowerCase(), network: req.network, amount: req.amount };
  }
}

export function createNativeTransactionProofFacilitator(opts: NativeFacilitatorOptions): X402NativeFacilitator {
  return new X402NativeFacilitator(opts);
}

// ---------------- Node http middleware ----------------
export interface X402Settler { settle(pp: PaymentPayload, req: PaymentRequirements): Promise<SettleResponse> }

export interface X402NodeMiddlewareOptions {
  facilitator: X402Settler;
  requirements: PaymentRequirements | ((req: IncomingMessage) => PaymentRequirements);
  resource?: (req: IncomingMessage) => { url: string; description?: string; mimeType?: string };
}

export type X402Handler = (req: IncomingMessage, res: ServerResponse, settlement: SettleResponse) => void | Promise<void>;

function send402(res: ServerResponse, pr: PaymentRequired): void {
  const body = JSON.stringify(pr);
  res.writeHead(402, { "Content-Type": "application/json", "PAYMENT-REQUIRED": encodePaymentRequiredHeader(pr), "Cache-Control": "no-store" });
  res.end(body);
}

/** Handles one request: 402 challenge, or settle + invoke handler with PAYMENT-RESPONSE header. */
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
  if (!result.success) {
    res.setHeader("PAYMENT-RESPONSE", encodePaymentResponseHeader(result));
    return send402(res, { ...base, error: result.errorReason ?? "payment_invalid" });
  }
  res.setHeader("PAYMENT-RESPONSE", encodePaymentResponseHeader(result));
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
  requestHash?: string;
  fetch?: typeof fetch;
  confirmations?: number;
}

export interface X402NativeFetchResult {
  response: Response;
  paymentResponse?: SettleResponse;
  paymentRequired?: PaymentRequired;
  transactionHash?: Hex;
  paymentSignatureHeader?: string;
}

export class X402ClientError extends Error {}

export function createX402NativeClient(opts: X402NativeClientOptions) {
  const f = opts.fetch ?? fetch;
  return {
    async fetch(url: string, init: RequestInit = {}): Promise<X402NativeFetchResult> {
      const first = await f(url, init);
      if (first.status !== 402) return { response: first };
      const h = first.headers.get("PAYMENT-REQUIRED");
      if (!h) throw new X402ClientError("MISSING_PAYMENT_REQUIRED_HEADER");
      const pr = decodePaymentRequiredHeader(h);
      const req = pr.accepts.find((a) => a.scheme === "exact" && eqAddr(a.asset, ERC7528_NATIVE_ASSET)
        && (a.extra as Record<string, unknown> | undefined)?.assetTransferMethod === "transaction-proof");
      if (!req) throw new X402ClientError("NO_SUPPORTED_PAYMENT_REQUIREMENT");
      const amount = BigInt(req.amount);
      if (opts.maxAmountWei !== undefined && amount > opts.maxAmountWei) throw new X402ClientError(`AMOUNT_EXCEEDS_CAP: ${amount} > ${opts.maxAmountWei}`);
      const chainId = Number(req.network.split(":")[1]);
      const wc = opts.walletClient;
      if (wc.chain && wc.chain.id !== chainId) throw new X402ClientError("CHAIN_MISMATCH");
      const hash = await wc.sendTransaction({ account: wc.account, chain: wc.chain, to: req.payTo as Hex, value: amount });
      const receipt = await opts.publicClient.waitForTransactionReceipt({ hash, confirmations: opts.confirmations ?? 1 });
      if (receipt.status !== "success") throw new X402ClientError("PAYMENT_TX_FAILED");
      const payer = wc.account.address;
      const binding = buildTransactionProofBinding({ amount, network: req.network, payTo: req.payTo, payer, transactionId: hash, requestHash: opts.requestHash });
      const signature = await wc.signMessage({ account: wc.account, message: { raw: canonicalBindingBytes(binding) } });
      const payload: TransactionProofPayload = { transactionId: hash, payer, signature, requestHash: binding.requestHash };
      const pp: PaymentPayload = { x402Version, resource: pr.resource, accepted: req, payload: payload as unknown as Record<string, unknown> };
      const paymentSignatureHeader = encodePaymentSignatureHeader(pp);
      const headers = new Headers(init.headers);
      headers.set("PAYMENT-SIGNATURE", paymentSignatureHeader);
      const response = await f(url, { ...init, headers });
      const rh = response.headers.get("PAYMENT-RESPONSE");
      return { response, paymentRequired: pr, transactionHash: hash, paymentSignatureHeader, paymentResponse: rh ? decodePaymentResponseHeader(rh) : undefined };
    },
  };
}

export async function fetchWithX402Native(url: string, opts: X402NativeClientOptions, init?: RequestInit): Promise<X402NativeFetchResult> {
  return createX402NativeClient(opts).fetch(url, init);
}
