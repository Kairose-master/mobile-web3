import type { OwnerApprovalEnvelope } from "@mobile-web3/protocol";

export const OKRW_DECIMALS = 18;
export const ONE_OKRW_WEI = 10n ** 18n;

export type ValueAssetSymbol = "GOLD" | "POINT" | (string & {});

export interface ValueAppManifest {
  appId: string;
  displayName: string;
  fictional: true;
  assetSymbol: ValueAssetSymbol;
  assetDecimals: number;
  okrwDecimals: number;
  publicKeyPem: string;
  capabilities: ["balance", "quote", "hold", "commit", "release", "credit"];
}

export type ConversionDirection = "inbound" | "outbound";

/** Issuer-configurable pricing and limits for a consenting value app. */
export interface AppConversionTerms {
  /** OKRW minor -> app asset units: assetOut = okrwMinor * num / den. */
  inboundRateNumerator: bigint;
  inboundRateDenominator: bigint;
  /** App asset units -> OKRW minor: okrwMinor = assetIn * num / den. */
  outboundRateNumerator: bigint;
  outboundRateDenominator: bigint;
  /** Bonus applied to inbound conversions in basis points (1000 = +10%). */
  inboundBonusBps: number;
  maxInboundPerTxOkrwMinor: bigint;
  maxOutboundPerTxOkrwMinor: bigint;
  appPoolAddress: `0x${string}`;
}

export interface InboundQuote {
  quoteId: string;
  direction: "inbound";
  appId: string;
  userId: string;
  assetSymbol: ValueAssetSymbol;
  amountInOkrwMinor: bigint;
  baseAmountOut: bigint;
  bonusAmountOut: bigint;
  totalAmountOut: bigint;
  inboundBonusBps: number;
  rateNumerator: bigint;
  rateDenominator: bigint;
  appPoolAddress: `0x${string}`;
  issuedAt: number;
  expiresAt: number;
}

export interface ValueCredit {
  creditId: string;
  quoteId: string;
  appId: string;
  userId: string;
  amountCredited: bigint;
  paymentTxHash: string;
  idempotencyKey: string;
  status: "credited";
  createdAt: number;
}

export type SettlementMode = "maroo-local-simulation" | "maroo-viem-rpc";

export interface ValueBalance {
  appId: string;
  userId: string;
  assetSymbol: ValueAssetSymbol;
  /** Convertible balance (may be quoted/held/converted outbound). */
  available: bigint;
  /** Non-convertible promotional balance (spendable in-app only). */
  bonus: bigint;
  held: bigint;
}

export interface ConversionQuote {
  quoteId: string;
  appId: string;
  userId: string;
  assetSymbol: ValueAssetSymbol;
  amountIn: bigint;
  targetAsset: "OKRW";
  rateNumerator: bigint;
  rateDenominator: bigint;
  amountOutOkrwMinor: bigint;
  issuedAt: number;
  expiresAt: number;
}

export interface ValueHold {
  holdId: string;
  quoteId: string;
  appId: string;
  userId: string;
  amountIn: bigint;
  amountOutOkrwMinor: bigint;
  status: "held" | "committed" | "released";
  idempotencyKey: string;
  createdAt: number;
  finalizedAt?: number;
}

export interface PartnerValueApp {
  manifest: ValueAppManifest;
  getBalance(userId: string): Promise<ValueBalance>;
  getQuote(input: { userId: string; amountIn: bigint; now?: number }): Promise<ConversionQuote>;
  hold(input: { quoteId: string; idempotencyKey: string; now?: number }): Promise<ValueHold>;
  commit(input: { holdId: string; settlementTxHash: string; idempotencyKey: string; now?: number }): Promise<ValueHold>;
  release(input: { holdId: string; reason: string; idempotencyKey: string; now?: number }): Promise<ValueHold>;
  /** Optional lookup used by coordinators to validate quotes before policy evaluation. */
  getQuoteById?(quoteId: string): Promise<ConversionQuote | undefined>;
  terms: AppConversionTerms;
  getInboundQuote(input: { userId: string; amountInOkrwMinor: bigint; now?: number }): Promise<InboundQuote>;
  credit(input: { quoteId: string; paymentTxHash: string; idempotencyKey: string; now?: number }): Promise<ValueCredit>;
  /** Optional lookup used by coordinators to validate inbound quotes. */
  getInboundQuoteById?(quoteId: string): Promise<InboundQuote | undefined>;
  /** Spend in-app: bonus first, then available. */
  spendInApp?(input: { userId: string; amount: bigint }): Promise<{ spentFromBonus: bigint; spentFromAvailable: bigint; balance: ValueBalance }>;
  /** Reconciliation lookup for credit outcomes. */
  getCreditStatus?(idempotencyKey: string): Promise<{ status: "credited" | "not_found" | "failed" | "unknown"; credit?: ValueCredit }>;
}

export interface OkrwPoolSettler {
  settleFromConversionPool(input: {
    appId: string;
    quoteId: string;
    recipient: `0x${string}`;
    amountOkrwMinor: bigint;
    idempotencyKey: string;
    ownerApproval?: OwnerApprovalEnvelope;
  }): Promise<{ txHash: `0x${string}`; mode: "maroo-local-simulation" | "maroo-viem-rpc" }>;
  payIntoAppPool?(input: {
    appId: string;
    quoteId: string;
    payer: `0x${string}`;
    appPoolAddress: `0x${string}`;
    amountOkrwMinor: bigint;
    idempotencyKey: string;
  }): Promise<{ txHash: `0x${string}`; mode: SettlementMode }>;
  refundFromAppPool?(input: {
    appId: string;
    quoteId: string;
    payer: `0x${string}`;
    appPoolAddress: `0x${string}`;
    amountOkrwMinor: bigint;
    reason: string;
    idempotencyKey: string;
  }): Promise<{ txHash: `0x${string}`; mode: SettlementMode }>;
  getOutboundSettlementStatus?(idempotencyKey: string): Promise<{ status: "settled" | "not_found" | "failed" | "unknown"; txHash?: `0x${string}` }>;
  releaseInbound?(input: { appId: string; quoteId: string; payer: `0x${string}`; idempotencyKey: string }): Promise<{ txHash: `0x${string}`; mode: SettlementMode }>;
  getInboundEscrowStatus?(idempotencyKey: string, payer: `0x${string}`): Promise<{ status: "none" | "escrowed" | "released" | "refunded" | "unknown" }>;
}
