/**
 * @mobile-web3/a2a — security & conversion glue on top of the official
 * A2A JavaScript SDK (@a2a-js/sdk, Apache-2.0). AgentCard/AgentSkill/TaskState
 * types are imported from @a2a-js/sdk; this package adds Ed25519 envelopes,
 * replay protection, spending limits and approval-token enforcement.
 */
export * from "./security.js";
export * from "./agent-card.js";
export * from "./conversion-agent.js";
export type { AgentCard, AgentSkill } from "@a2a-js/sdk";
export { TaskState, AGENT_CARD_PATH, A2A_PROTOCOL_VERSION } from "@a2a-js/sdk";
