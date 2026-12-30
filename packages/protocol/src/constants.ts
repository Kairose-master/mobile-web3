export const PROTOCOL_ID = "mobile-web3-app2app/v1";
export const PROTOCOL_VERSION = "1.0";
export const EIP712_DOMAIN_NAME = "MobileWeb3App2App";
export const EIP712_DOMAIN_VERSION = "1";

export interface ErrorCodeMetadata {
  readonly status: number;
  readonly retryable: boolean;
  readonly title: string;
}

export const MW3_ERROR_CODES = {
  MW3_INVALID_SCHEMA: { status: 400, retryable: false, title: "Invalid schema" },
  MW3_INVALID_SIGNATURE: { status: 401, retryable: false, title: "Invalid signature" },
  MW3_DOMAIN_MISMATCH: { status: 401, retryable: false, title: "Signing domain mismatch" },
  MW3_UNAUTHORIZED_PARTNER: { status: 403, retryable: false, title: "Unauthorized partner" },
  MW3_OWNER_APPROVAL_REQUIRED: { status: 403, retryable: false, title: "Owner approval required" },
  MW3_MANDATE_REVOKED: { status: 403, retryable: false, title: "Mandate revoked" },
  MW3_LIMIT_EXCEEDED: { status: 422, retryable: false, title: "Limit exceeded" },
  MW3_INSUFFICIENT_BALANCE: { status: 422, retryable: false, title: "Insufficient balance" },
  MW3_INSUFFICIENT_LIQUIDITY: { status: 503, retryable: true, title: "Insufficient liquidity" },
  MW3_QUOTE_EXPIRED: { status: 410, retryable: false, title: "Quote expired" },
  MW3_APPROVAL_EXPIRED: { status: 410, retryable: false, title: "Approval expired" },
  MW3_NONCE_REPLAY: { status: 409, retryable: false, title: "Nonce replay" },
  MW3_IDEMPOTENCY_CONFLICT: { status: 409, retryable: false, title: "Idempotency conflict" },
  MW3_INVALID_STATE_TRANSITION: { status: 409, retryable: false, title: "Invalid state transition" },
  MW3_NOT_FOUND: { status: 404, retryable: false, title: "Not found" },
  MW3_RATE_LIMITED: { status: 429, retryable: true, title: "Rate limited" },
  MW3_SETTLEMENT_FAILED: { status: 502, retryable: true, title: "Settlement failed" },
  MW3_PAYMENT_REQUIRED: { status: 402, retryable: true, title: "Payment required" },
} as const satisfies Record<string, ErrorCodeMetadata>;

export type Mw3ErrorCode = keyof typeof MW3_ERROR_CODES;

export type NonTerminalConversionState =
  | "QUOTED"
  | "REQUESTED"
  | "AWAITING_OWNER_APPROVAL"
  | "APPROVED"
  | "HELD"
  | "ESCROWED"
  | "SETTLING"
  | "REVERSAL_PENDING";

/** SETTLED is terminal for settlement, but can still enter the reversal flow. */
export type TerminalConversionState =
  | "SETTLED"
  | "EXPIRED"
  | "REJECTED"
  | "CANCELED"
  | "RELEASED"
  | "REFUNDED"
  | "REVERSED";

export type ConversionState = NonTerminalConversionState | TerminalConversionState;

export const ALLOWED_TRANSITIONS: Readonly<Record<ConversionState, readonly ConversionState[]>> = {
  QUOTED: ["REQUESTED", "EXPIRED"],
  REQUESTED: ["AWAITING_OWNER_APPROVAL", "APPROVED", "REJECTED", "EXPIRED", "CANCELED"],
  AWAITING_OWNER_APPROVAL: ["APPROVED", "REJECTED", "EXPIRED", "CANCELED"],
  APPROVED: ["HELD", "ESCROWED", "CANCELED", "EXPIRED"],
  HELD: ["SETTLING", "RELEASED"],
  ESCROWED: ["SETTLING", "REFUNDED"],
  SETTLING: ["SETTLED", "RELEASED", "REFUNDED"],
  SETTLED: ["REVERSAL_PENDING"],
  REVERSAL_PENDING: ["REVERSED"],
  EXPIRED: [],
  REJECTED: [],
  CANCELED: [],
  RELEASED: [],
  REFUNDED: [],
  REVERSED: [],
};

export const TERMINAL_STATES: ReadonlySet<ConversionState> = new Set<ConversionState>([
  "SETTLED",
  "EXPIRED",
  "REJECTED",
  "CANCELED",
  "RELEASED",
  "REFUNDED",
  "REVERSED",
]);

export const DIRECTION_CODE = { outbound: 0, inbound: 1 } as const;
export const DIRECTION_MASK = { outbound: 1, inbound: 2, both: 3 } as const;
export const REVOCATION_TARGET_KIND = { mandate: 0, approval: 1, partner_key: 2 } as const;

export const WEBHOOK_SIGNATURE_HEADER = "X-MW3-Signature";
export const WEBHOOK_EVENT_ID_HEADER = "X-MW3-Event-Id";
export const WEBHOOK_PARTNER_ID_HEADER = "X-MW3-Partner-Id";
export const WEBHOOK_TOLERANCE_SECONDS = 300;
