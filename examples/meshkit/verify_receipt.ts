/**
 * Verifies a partner receipt for partner_mesh_server.py with the reference implementation in
 * packages/conformance. Reads {"receipt": ..., "manifest": ...} on stdin and prints
 * "valid" or "invalid". Any other output means that nothing was verified.
 */
import { text } from "node:stream/consumers";
import { verifyReceiptSignature } from "../../packages/conformance/dist/index.js";
import {
  validatePartnerManifest,
  validateReceipt,
  type PartnerManifest,
  type ProtocolReceipt,
} from "../../packages/protocol/dist/index.js";

const { receipt, manifest } = JSON.parse(await text(process.stdin)) as { receipt: ProtocolReceipt; manifest: PartnerManifest };

// The schemas come first because verifyReceiptSignature expects well-formed input.
const valid =
  validatePartnerManifest(manifest).valid &&
  validateReceipt(receipt).valid &&
  receipt.partnerId === manifest.partnerId &&
  verifyReceiptSignature(receipt, manifest);
console.log(valid ? "valid" : "invalid");
