import type { AgentCard, AgentExtension, AgentSkill } from "@a2a-js/sdk";

export const SKILL_QUOTE = "app2app.quote";
export const SKILL_CONVERT = "app2app.convert";
export type ConversionSkillId = typeof SKILL_QUOTE | typeof SKILL_CONVERT;

export const APP2APP_PROTOCOL_ID = "mobile-web3-app2app/v1";
export const APP2APP_PROTOCOL_VERSION = "1.0";
export const APP2APP_SPEC_URL = "https://github.com/Kairose-master/mobile-web3/blob/main/docs/spec/v1/SPEC.md";

/** Optional ERC-8004 reference. ERC-8004 is a DRAFT Ethereum standard, so the status is always explicit. */
export interface Erc8004DraftMetadata {
  status: "draft";
  registry?: string;
  agentId?: string;
}

/**
 * SDK AgentCard plus App2App protocol metadata.
 *
 * `protocolVersion` is the App2App version, not the A2A version (see `supportedInterfaces` for that).
 * The SDK codec drops these top-level fields when it serializes a card, so the same values are also
 * published in `capabilities.extensions`, which remote clients can read.
 */
export interface ProtocolAgentCard extends AgentCard {
  protocolVersion: string;
  specUrl: string;
  erc8004?: Erc8004DraftMetadata;
}

export interface ConversionAgentCardOptions {
  baseUrl: string;
  version?: string;
  maxOkrwPerConversion?: string;
  /** App2App protocol version. Defaults to "1.0". */
  protocolVersion?: string;
  specUrl?: string;
  /** Omitted from the card unless provided. */
  erc8004?: Erc8004DraftMetadata;
}

function protocolExtension(protocolVersion: string, specUrl: string, erc8004?: Erc8004DraftMetadata): AgentExtension {
  return {
    uri: specUrl,
    description:
      "References the Mobile-Web3 App2App Protocol. Informational: this agent authenticates requests with " +
      "Ed25519 envelopes and does not claim v1 conformance.",
    required: false,
    params: { protocolId: APP2APP_PROTOCOL_ID, protocolVersion, specUrl, ...(erc8004 ? { erc8004: { ...erc8004 } } : {}) },
  };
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
export function buildConversionAgentCard(opts: ConversionAgentCardOptions): ProtocolAgentCard {
  const base = opts.baseUrl.replace(/\/$/, "");
  const limit = opts.maxOkrwPerConversion ? ` Agent-level limit: ${opts.maxOkrwPerConversion} OKRW per request.` : "";
  const protocolVersion = opts.protocolVersion ?? APP2APP_PROTOCOL_VERSION;
  const specUrl = opts.specUrl ?? APP2APP_SPEC_URL;
  return {
    name: "Mobile-Web3 Conversion Agent",
    description:
      "Testnet prototype agent that quotes and converts in-app value to OKRW on a user's behalf. " +
      "All requests must be Ed25519-signed envelopes; conversions require a user one-time approval token." + limit,
    supportedInterfaces: [{ url: `${base}/a2a`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "1.0" },
      { url: `${base}/a2a`, protocolBinding: "JSONRPC", tenant: "", protocolVersion: "0.3" }],
    provider: { organization: "Mobile-Web3 open-source testnet prototype", url: base },
    version: opts.version ?? "0.1.0",
    capabilities: { streaming: false, pushNotifications: false, extensions: [protocolExtension(protocolVersion, specUrl, opts.erc8004)] },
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
    protocolVersion,
    specUrl,
    ...(opts.erc8004 ? { erc8004: { ...opts.erc8004 } } : {}),
  };
}
