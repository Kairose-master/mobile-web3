import { ApprovalAuthority, ApprovalVerifier, PolicyEngine } from "@mobile-web3/policy-ifc";
import type { ConsentPayload, InboundConsentPayload } from "../index.js";

export function ownerPolicy() {
  const owner = new ApprovalAuthority();
  const engine = new PolicyEngine({
    authority: new ApprovalVerifier({ ownerAddress: owner.ownerAddress, deployment: owner.deployment }),
  });
  return {
    owner,
    policy: { evaluate: engine.evaluateActionPolicy.bind(engine) },
    approveConversion(payload: ConsentPayload | InboundConsentPayload, callerAgentId: string, now?: number) {
      return owner.issueOneTimeApproval({
        actionType: "payment",
        action: payload.direction === "inbound" ? "value.convert.inbound" : "value.convert",
        recipient: payload.direction === "inbound" ? payload.appPoolAddress : payload.recipient,
        callerAgentId,
        payload,
        ttlSeconds: 60,
        now,
      });
    },
  };
}