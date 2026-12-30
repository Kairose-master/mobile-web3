// Runs inside App B, in Apple's JavaScriptCore. No network, no timers, no DOM.
import "./polyfill";
import { hashTypedData, recoverAddress, type Hex } from "viem";
import { privateKeyToAddress, sign } from "viem/accounts";

const bytes32 = (name: string) => ({ name, type: "bytes32" }) as const;
const address = (name: string) => ({ name, type: "address" }) as const;
const uint256 = (name: string) => ({ name, type: "uint256" }) as const;

// Field order must match OWNER_APPROVAL_TYPEHASH in OkrwConversionPool.sol.
const types = {
  OwnerApproval: [
    bytes32("conversionId"),
    bytes32("quoteHash"),
    bytes32("partnerIdHash"),
    address("owner"),
    address("agent"),
    bytes32("agentIdHash"),
    { name: "direction", type: "uint8" },
    uint256("amountIn"),
    uint256("amountOut"),
    address("recipient"),
    uint256("nonce"),
    uint256("deadline"),
  ],
} as const;

const lower = (value: string) => value.toLowerCase() as Hex;

function digest(approvalJson: string): Hex {
  const { domain, message: m } = JSON.parse(approvalJson);
  return hashTypedData({
    domain: { ...domain, verifyingContract: lower(domain.verifyingContract) },
    types,
    primaryType: "OwnerApproval",
    message: {
      ...m,
      owner: lower(m.owner),
      agent: lower(m.agent),
      recipient: lower(m.recipient),
      amountIn: BigInt(m.amountIn),
      amountOut: BigInt(m.amountOut),
      nonce: BigInt(m.nonce),
      deadline: BigInt(m.deadline),
    },
  });
}

/** Signs, then recovers the signer from the result before reporting success. */
async function signApproval(privateKey: Hex, approvalJson: string) {
  const owner = privateKeyToAddress(privateKey);
  if (lower(JSON.parse(approvalJson).message.owner) !== lower(owner)) {
    throw new Error("The approval names a different owner");
  }
  const hash = digest(approvalJson);
  const signature = await sign({ hash, privateKey, to: "hex" });
  if ((await recoverAddress({ hash, signature })) !== owner) {
    throw new Error("The new signature does not recover to this wallet");
  }
  return { digest: hash, signature };
}

(globalThis as any).MW3Signer = {
  addressFor: (privateKey: Hex) => privateKeyToAddress(privateKey),
  digest,
  sign(privateKey: Hex, approvalJson: string, done: (result: string) => void) {
    signApproval(privateKey, approvalJson).then(
      (result) => done(JSON.stringify(result)),
      (error) => done(JSON.stringify({ error: String(error?.message ?? error) })),
    );
  },
};
