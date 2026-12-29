import type { AgentCard, AgentSkill } from "@a2a-js/sdk";

export const SKILL_QUOTE = "app2app.quote";
export const SKILL_CONVERT = "app2app.convert";
export type ConversionSkillId = typeof SKILL_QUOTE | typeof SKILL_CONVERT;

export interface ConversionAgentCardOptions {
  baseUrl: string;
  version?: string;
  maxOkrwPerConversion?: string;
}

function skill(id: string, name: string, description: string, tags: string[], examples: string[]): AgentSkill {
  return {
    id,
    name,
    description,
    tags,
    examples,
    inputModes: ["application/json"],
    outputModes: ["application/json"],
    securityRequirements: [],
  };
}

/** Builds an @a2a-js/sdk AgentCard (A2A v1.0 shape) for the Mobile-Web3 Conversion Agent. */
export function buildConversionAgentCard(opts: ConversionAgentCardOptions): AgentCard {
  const base = opts.baseUrl.replace(/\/$/, "");
  const limit = opts.maxOkrwPerConversion ? ` Agent-level limit: ${opts.maxOkrwPerConversion} OKRW per request.` : "";
  return {
    name: "Mobile-Web3 Conversion Agent",
    description:
      "Testnet prototype agent that quotes and converts in-app value to OKRW on a user's behalf. " +
      "All requests must be Ed25519-signed envelopes; conversions require a user one-time approval token." + limit,
    supportedInterfaces: [{ url: `${base}/a2a`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" },
      { url: `${base}/a2a`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "0.3" }],
    provider: { organization: "Mobile-Web3 open-source testnet prototype", url: base },
    version: opts.version ?? "0.1.0",
    capabilities: { streaming: false, pushNotifications: false, extensions: [] },
    securitySchemes: {},
    securityRequirements: [],
    defaultInputModes: ["application/json"],
    defaultOutputModes: ["application/json"],
    skills: [
      skill(SKILL_QUOTE, "In-app value to OKRW quote",
        "Request a quote converting in-app value (points/credits) to OKRW on the user's behalf.",
        ["app2app", "quote", "okrw"], ['{"skill":"app2app.quote","input":{"appId":"demo","amount":"1000"}}']),
      skill(SKILL_CONVERT, "In-app value to OKRW conversion",
        "Request an OKRW conversion within agent spending limits; requires the user's one-time approval token.",
        ["app2app", "convert", "okrw", "approval-required"],
        ['{"skill":"app2app.convert","input":{"appId":"demo","amount":"1000","approvalToken":{}}}']),
    ],
    signatures: [],
  };
}
