import { x402Version } from "@x402/core";
import type { PaymentPayload, PaymentRequired, PaymentRequirements, Network } from "@x402/core/types";
import { encodePaymentRequiredHeader, decodePaymentRequiredHeader, encodePaymentSignatureHeader, decodePaymentSignatureHeader } from "@x402/core/http";
import type { X402Challenge, X402PaymentProof } from "@mobile-web3/shared";

export const X402_VERSION = x402Version;
export const OKRW_SCHEME = "exact";
/** ERC-7528 canonical address for a chain's native coin (native OKRW on Maroo). */
export const ERC7528_NATIVE_ASSET = "0xEeeeeEeeeEeEeeEeEeEeeEEEeeeeEeeeeeeeEEeE" as const;
export const NATIVE_TRANSFER_EXTRA = { assetTransferMethod: "transaction-proof", paymentFlow: "upfront", bindingMode: "signature" } as const;

export function marooCaip2Network(chainId: number): Network {
  return `eip155:${chainId}` as Network;
}

export function challengeToPaymentRequired(ch: X402Challenge): PaymentRequired {
  const req: PaymentRequirements = {
    scheme: OKRW_SCHEME,
    network: marooCaip2Network(ch.chainId),
    asset: ERC7528_NATIVE_ASSET,
    amount: ch.amountMinor,
    payTo: ch.payTo,
    maxTimeoutSeconds: Math.max(1, Math.floor((ch.expiresAt - Date.now()) / 1000)),
    extra: { symbol: "OKRW", ...NATIVE_TRANSFER_EXTRA, challengeId: ch.challengeId, nonce: ch.nonce, expiresAt: ch.expiresAt, networkName: ch.network },
  };
  return { x402Version, resource: { url: ch.resource, description: "OKRW payment on Maroo" }, accepts: [req] };
}

export function proofToPaymentPayload(ch: X402Challenge, proof: X402PaymentProof): PaymentPayload {
  const accepted = challengeToPaymentRequired(ch).accepts[0]!;
  return { x402Version, accepted, payload: { ...proof } };
}

export function encodeChallengeHeader(ch: X402Challenge): string {
  return encodePaymentRequiredHeader(challengeToPaymentRequired(ch));
}
export function decodeChallengeHeader(h: string): PaymentRequired {
  return decodePaymentRequiredHeader(h);
}
export function encodeProofHeader(ch: X402Challenge, proof: X402PaymentProof): string {
  return encodePaymentSignatureHeader(proofToPaymentPayload(ch, proof));
}
export function decodeProofHeader(h: string): PaymentPayload {
  return decodePaymentSignatureHeader(h);
}

/** Builds an HTTP 402 response body/headers for an OKRW challenge. */
export function build402Response(ch: X402Challenge): { status: 402; headers: Record<string, string>; body: PaymentRequired } {
  return { status: 402, headers: { "PAYMENT-REQUIRED": encodeChallengeHeader(ch) }, body: challengeToPaymentRequired(ch) };
}
