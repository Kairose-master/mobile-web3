import { createHash } from "node:crypto";

// ============================================================================
// 1. Policy & Information Flow Control (IFC) Shared Types
// ============================================================================

export type DataSensitivity =
  | "public"
  | "internal"
  | "private"
  | "secret"
  | "health"
  | "payment"
  | "credentials";

export type ActionCategory =
  | "read"
  | "navigate"
  | "input"
  | "send"
  | "payment"
  | "delete"
  | "system";

export interface ContextItem {
  id: string;
  source: string;
  sensitivity: DataSensitivity;
  content: string;
  metadata?: Record<string, unknown>;
}

export interface Eip712Domain {
  name: "MobileWeb3App2App";
  version: "1";
  chainId: number;
  verifyingContract: `0x${string}`;
  salt: `0x${string}`;
}

export interface OwnerApprovalMessage {
  conversionId: `0x${string}`;
  quoteHash: `0x${string}`;
  partnerIdHash: `0x${string}`;
  owner: `0x${string}`;
  agent: `0x${string}`;
  agentIdHash: `0x${string}`;
  direction: 0 | 1;
  amountIn: string;
  amountOut: string;
  recipient: `0x${string}`;
  nonce: string;
  deadline: number;
}

export interface OwnerApprovalEnvelope {
  protocolVersion: "1.0";
  scheme: "eip712";
  domain: Eip712Domain;
  message: OwnerApprovalMessage;
  signature: `0x${string}`;
}

/** The SDK's one-time approval is the protocol v1 envelope. */
export type OneTimeApprovalToken = OwnerApprovalEnvelope;

export interface PolicyEvaluationRequest {
  actionType: ActionCategory;
  callerAgentId?: string;
  appId?: string;
  action?: string;
  now?: number;
  recipient: string;
  payload: unknown;
  amountOkrwMinor?: bigint;
  covert?: boolean;
  bypassLockscreen?: boolean;
  bypassOsProtection?: boolean;
  approvalToken?: OneTimeApprovalToken;
}

export interface PolicyEvaluationResult {
  decision: "allow" | "deny" | "require-owner-approval";
  reasonCode: string;
  reason: string;
  consumedNonce?: string;
}

// ============================================================================
// 2. APP2APP Shared Types
// ============================================================================

export interface AppCapability {
  action: string;
  description: string;
  category: ActionCategory;
  sensitivity: DataSensitivity;
  requiresOwnerApproval: boolean;
  requiredFields?: string[];
}

export interface AppCapabilityManifest {
  manifestVersion: "1.0";
  appId: string;
  name: string;
  version: string;
  publicKeyPem: string;
  capabilities: AppCapability[];
}

export interface AppCallRequest {
  appId: string;
  action: string;
  callerAgentId: string;
  recipient: string;
  payload: Record<string, unknown>;
  approvalToken?: OneTimeApprovalToken;
  covert?: boolean;
  bypassLockscreen?: boolean;
  bypassOsProtection?: boolean;
}

export interface SignedReceipt {
  receiptId: string;
  appId: string;
  action: string;
  callerAgentId: string;
  executionPath: "app2app-structured" | "phone-control-fallback";
  requestHash: string;
  responseHash: string;
  approvalNonce?: string;
  timestamp: number;
  signerPublicKeyPem: string;
  signature: string;
}

export interface AppCallResult {
  ok: boolean;
  executionPath: "app2app-structured" | "phone-control-fallback";
  data?: unknown;
  error?: string;
  receipt?: SignedReceipt;
}

// ============================================================================
// 3. A2A (Agent-to-Agent) Shared Types
// ============================================================================

export interface AgentSkill {
  id: string;
  name: string;
  description: string;
  tags?: string[];
}

export interface AgentCard {
  name: string;
  description: string;
  url: string;
  version: string;
  publicKeyPem: string;
  capabilities: {
    streaming?: boolean;
    pushNotifications?: boolean;
    stateTransitionHistory?: boolean;
  };
  skills: AgentSkill[];
  authentication?: {
    schemes: string[];
  };
}

export type A2ATaskState =
  | "submitted"
  | "working"
  | "input-required"
  | "completed"
  | "failed"
  | "canceled";

export interface A2ATask {
  id: string;
  state: A2ATaskState;
  senderAgentId: string;
  recipientAgentId: string;
  skillId?: string;
  input: Record<string, unknown>;
  output?: Record<string, unknown>;
  error?: string;
  createdAt: number;
  updatedAt: number;
}

export interface SignedA2AEnvelope<T = unknown> {
  messageId: string;
  method: "tasks/send" | "tasks/get" | "tasks/cancel";
  senderAgentId: string;
  recipientAgentId: string;
  timestamp: number;
  nonce: string;
  payload: T;
  senderPublicKeyPem: string;
  signature: string;
}

// ============================================================================
// 4. Phone Control Shared Types
// ============================================================================

export interface UiBounds {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export interface UiNode {
  id: string;
  role: string;
  text?: string;
  contentDesc?: string;
  bounds: UiBounds;
  clickable: boolean;
  editable: boolean;
  sensitive?: boolean;
  children?: UiNode[];
}

export interface DriverStatus {
  connected: boolean;
  platform: "android" | "ios" | "mock";
  screenLocked: boolean;
  stopRequested: boolean;
  stopReason?: string;
  activeApp: string;
}

export type PhoneAction =
  | { type: "tap"; nodeId?: string; x?: number; y?: number; category?: ActionCategory }
  | { type: "inputText"; nodeId: string; text: string; category?: ActionCategory }
  | { type: "scroll"; direction: "up" | "down" | "left" | "right" }
  | { type: "launchApp"; appId: string }
  | { type: "done"; summary: string };

export interface ActionResult {
  ok: boolean;
  message: string;
  tree?: UiNode;
}

export interface DeviceDriver {
  getStatus(): Promise<DriverStatus>;
  getAccessibilityTree(): Promise<UiNode>;
  tap(target: { nodeId?: string; x?: number; y?: number }): Promise<ActionResult>;
  inputText(nodeId: string, text: string): Promise<ActionResult>;
  scroll(direction: "up" | "down" | "left" | "right"): Promise<ActionResult>;
  launchApp(appId: string): Promise<ActionResult>;
  emergencyStop(reason: string): Promise<void>;
  resetStop(): Promise<void>;
}

// ============================================================================
// 5. Web3 Settlement (Maroo L1 Primary, Chain-Agnostic Interface)
// ============================================================================

export interface MarooNetworkConfig {
  networkName: string;
  chainId: number;
  rpcUrl: string;
  okrwAddress: `0x${string}`;
  pclAddress: `0x${string}`;
  identityRegistryAddress: `0x${string}`;
  reputationRegistryAddress: `0x${string}`;
  escrowAddress?: `0x${string}`;
  testnetResetNotice?: string;
}

export interface PclSpendingPolicy {
  agentAddress: `0x${string}`;
  maxPerTxOkrwMinor: bigint;
  maxPerPeriodOkrwMinor: bigint;
  periodSeconds: number;
  allowedRecipients?: `0x${string}`[];
}

export interface AgentIdentityRecord {
  agentId: string;
  ownerAddress: `0x${string}`;
  agentUri: string;
  metadata?: Record<string, string>;
  registeredAt: number;
}

export interface ReputationSummary {
  agentId: string;
  feedbackCount: number;
  averageScore: number;
  scores: Array<{ from: `0x${string}`; score: number; tag?: string; comment?: string; timestamp: number }>;
}

export interface X402Challenge {
  version: "x402-maroo-1";
  challengeId: string;
  network: string;
  chainId: number;
  asset: "OKRW";
  tokenAddress: `0x${string}`;
  payTo: `0x${string}`;
  amountMinor: string;
  resource: string;
  expiresAt: number;
  nonce: string;
}

export interface X402PaymentProof {
  challengeId: string;
  payer: `0x${string}`;
  txHash: `0x${string}`;
  amountMinor: string;
  timestamp: number;
  mode: "maroo-local-simulation" | "maroo-viem-rpc";
}

export interface EscrowRecord {
  escrowId: string;
  payer: `0x${string}`;
  worker: `0x${string}`;
  evaluator: `0x${string}`;
  amountOkrwMinor: bigint;
  taskDescription: string;
  deliverableHash?: string;
  state: "funded" | "submitted" | "released" | "refunded";
  createdAt: number;
  settledAt?: number;
}

export interface SettlementAdapter {
  readonly mode: "maroo-local-simulation" | "maroo-viem-rpc";
  readonly config: MarooNetworkConfig;

  registerAgent(input: { ownerAddress: `0x${string}`; agentUri: string; metadata?: Record<string, string> }): Promise<AgentIdentityRecord>;
  getAgent(agentId: string): Promise<AgentIdentityRecord | null>;
  submitReputationFeedback(input: { agentId: string; from: `0x${string}`; score: number; tag?: string; comment?: string }): Promise<ReputationSummary>;
  getReputationSummary(agentId: string): Promise<ReputationSummary>;

  mintDevOkrw(to: `0x${string}`, amountMinor: bigint): Promise<bigint>;
  getOkrwBalance(address: `0x${string}`): Promise<bigint>;
  setSpendingPolicy(policy: PclSpendingPolicy): Promise<void>;
  transferOkrw(input: { from: `0x${string}`; to: `0x${string}`; amountMinor: bigint; memo?: string }): Promise<{ txHash: `0x${string}` }>;

  createPaymentChallenge(input: { payTo: `0x${string}`; amountMinor: bigint; resource: string; ttlSeconds?: number }): Promise<X402Challenge>;
  fulfillPaymentChallenge(input: { challenge: X402Challenge; payer: `0x${string}` }): Promise<X402PaymentProof>;
  verifyPaymentProof(challenge: X402Challenge, proof: X402PaymentProof): Promise<{ valid: boolean; reason?: string }>;

  createEscrow(input: { payer: `0x${string}`; worker: `0x${string}`; evaluator: `0x${string}`; amountOkrwMinor: bigint; taskDescription: string }): Promise<EscrowRecord>;
  submitWork(input: { escrowId: string; worker: `0x${string}`; deliverableHash: string }): Promise<EscrowRecord>;
  evaluateEscrow(input: { escrowId: string; evaluator: `0x${string}`; approve: boolean; note?: string }): Promise<EscrowRecord>;
  getEscrow(escrowId: string): Promise<EscrowRecord | null>;
}

// ============================================================================
// Canonical JSON & SHA-256 Helper (deterministic hashing across all modules)
// ============================================================================

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== "object") {
    return JSON.stringify(value, (_k, v) => (typeof v === "bigint" ? v.toString() : v));
  }
  if (Array.isArray(value)) {
    return "[" + value.map((item) => canonicalJson(item)).join(",") + "]";
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return "{" + keys.map((k) => JSON.stringify(k) + ":" + canonicalJson(obj[k])).join(",") + "}";
}

export function sha256Hex(input: unknown): string {
  const str = typeof input === "string" ? input : canonicalJson(input);
  return createHash("sha256").update(str).digest("hex");
}
