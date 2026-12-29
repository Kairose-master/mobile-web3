import {
  sha256Hex,
  type ActionCategory,
  type AppCallRequest,
  type AppCallResult,
  type AppCapabilityManifest,
  type PolicyEvaluationRequest,
  type PolicyEvaluationResult,
} from "@mobile-web3/shared";
import { ManifestRegistry } from "./manifest.js";
import { ReceiptIssuer } from "./receipt.js";

/** Structurally compatible with @mobile-web3/policy-ifc evaluators. */
export interface PolicyEvaluator {
  evaluate(req: PolicyEvaluationRequest): PolicyEvaluationResult | Promise<PolicyEvaluationResult>;
}

export type StructuredHandler = (payload: Record<string, unknown>) => Promise<unknown>;
export type ScreenControlFallback = (req: AppCallRequest) => Promise<unknown>;

const HIGH_RISK: ReadonlySet<ActionCategory> = new Set(["payment", "send", "delete"]);

/**
 * Minimal built-in fail-closed evaluator. Denies covert / lockscreen / OS-protection
 * bypass, and requires a present, unexpired, single-use approval token bound to the
 * action and recipient for high-risk categories. It does NOT verify token signatures;
 * inject a full evaluator (e.g. @mobile-web3/policy-ifc) for production use.
 */
export class DefaultFailClosedEvaluator implements PolicyEvaluator {
  private readonly usedNonces = new Set<string>();
  constructor(private readonly now: () => number = Date.now) {}

  evaluate(req: PolicyEvaluationRequest): PolicyEvaluationResult {
    if (req.covert) return { decision: "deny", reasonCode: "COVERT_DENIED", reason: "Covert actions are never permitted" };
    if (req.bypassLockscreen) return { decision: "deny", reasonCode: "LOCKSCREEN_BYPASS_DENIED", reason: "Lockscreen bypass is never permitted" };
    if (req.bypassOsProtection) return { decision: "deny", reasonCode: "OS_BYPASS_DENIED", reason: "OS protection bypass is never permitted" };
    if (!HIGH_RISK.has(req.actionType)) return { decision: "allow", reasonCode: "LOW_RISK", reason: "Low-risk action" };
    const t = req.approvalToken;
    if (!t) return { decision: "require-owner-approval", reasonCode: "APPROVAL_REQUIRED", reason: "Owner approval token required" };
    if (t.actionType !== req.actionType || t.recipient !== req.recipient)
      return { decision: "deny", reasonCode: "TOKEN_SCOPE_MISMATCH", reason: "Approval token does not match action/recipient" };
    if (t.payloadHash && t.payloadHash !== sha256Hex(req.payload))
      return { decision: "deny", reasonCode: "TOKEN_PAYLOAD_MISMATCH", reason: "Approval token payload hash mismatch" };
    if (this.now() > t.expiresAt) return { decision: "deny", reasonCode: "TOKEN_EXPIRED", reason: "Approval token expired" };
    if (this.usedNonces.has(t.nonce)) return { decision: "deny", reasonCode: "TOKEN_REPLAY", reason: "Approval token already used" };
    this.usedNonces.add(t.nonce);
    return { decision: "allow", reasonCode: "OWNER_APPROVED", reason: "Owner approval verified", consumedNonce: t.nonce };
  }
}

export interface App2AppRouterOptions {
  policy?: PolicyEvaluator;
  issuer?: ReceiptIssuer;
  registry?: ManifestRegistry;
}

/** Infers an action category for calls not described by any manifest (fallback path). */
export function inferCategory(action: string): ActionCategory {
  const a = action.toLowerCase();
  if (/(pay|purchase|buy|transfer|checkout)/.test(a)) return "payment";
  if (/(delete|remove|erase|wipe)/.test(a)) return "delete";
  if (/(send|post|share|message|email|reply)/.test(a)) return "send";
  if (/(setting|system|install|permission)/.test(a)) return "system";
  if (/(input|type|fill|write)/.test(a)) return "input";
  if (/(open|navigate|launch|go)/.test(a)) return "navigate";
  return "send"; // unknown: treat conservatively as high-risk
}

const VALUE_MOVING_RE = /(convert|debit|transfer|pay|withdraw)/i;

/** True if an action moves value and must never run through screen-control fallback. */
export function isValueMovingAction(action: string, category?: ActionCategory): boolean {
  return category === "payment" || VALUE_MOVING_RE.test(action);
}

export class App2AppRouter {
  readonly registry: ManifestRegistry;
  readonly issuer: ReceiptIssuer;
  private readonly policy: PolicyEvaluator;
  private readonly handlers = new Map<string, Map<string, StructuredHandler>>();
  private fallback?: ScreenControlFallback;

  constructor(opts: App2AppRouterOptions = {}) {
    this.policy = opts.policy ?? new DefaultFailClosedEvaluator();
    this.issuer = opts.issuer ?? new ReceiptIssuer();
    this.registry = opts.registry ?? new ManifestRegistry();
  }

  registerApp(manifest: AppCapabilityManifest, handlers: Record<string, StructuredHandler>): void {
    this.registry.register(manifest);
    const declared = new Set(manifest.capabilities.map((c) => c.action));
    for (const name of Object.keys(handlers)) {
      if (!declared.has(name)) throw new Error(`Handler "${name}" is not declared in manifest ${manifest.appId}`);
    }
    this.handlers.set(manifest.appId, new Map(Object.entries(handlers)));
  }

  setScreenControlFallback(fallback: ScreenControlFallback): void {
    this.fallback = fallback;
  }

  async invoke(req: AppCallRequest): Promise<AppCallResult> {
    const capability = this.registry.findCapability(req.appId, req.action);
    const handler = capability ? this.handlers.get(req.appId)?.get(req.action) : undefined;
    const structured = !!(capability && handler);
    const path: AppCallResult["executionPath"] = structured ? "app2app-structured" : "phone-control-fallback";

    const actionType = capability?.category ?? inferCategory(req.action);

    // 0. Hard rule: screen-control fallback never moves value.
    if (!structured && isValueMovingAction(req.action, actionType)) {
      return { ok: false, executionPath: path, error: "DENY_SCREEN_CONTROL_VALUE_TRANSFER: value-moving actions require a structured App2App value interface" };
    }

    // 1. Fail-closed policy check FIRST.
    let decision: PolicyEvaluationResult;
    try {
      decision = await this.policy.evaluate({
        actionType,
        recipient: req.recipient,
        payload: req.payload,
        covert: req.covert,
        bypassLockscreen: req.bypassLockscreen,
        bypassOsProtection: req.bypassOsProtection,
        approvalToken: req.approvalToken,
      });
    } catch (e) {
      return { ok: false, executionPath: path, error: `POLICY_ERROR: ${(e as Error).message}` };
    }
    if (decision.decision !== "allow") {
      return { ok: false, executionPath: path, error: `${decision.reasonCode}: ${decision.reason}` };
    }
    if (capability?.requiresOwnerApproval && !decision.consumedNonce) {
      if (!req.approvalToken) {
        return { ok: false, executionPath: path, error: "APPROVAL_REQUIRED: capability requires owner approval" };
      }
    }
    const approvalNonce = decision.consumedNonce ?? (capability?.requiresOwnerApproval ? req.approvalToken?.nonce : undefined);

    const requestBody = { appId: req.appId, action: req.action, callerAgentId: req.callerAgentId, recipient: req.recipient, payload: req.payload };

    // 2. Structured path.
    if (structured) {
      const missing = (capability!.requiredFields ?? []).filter((f) => req.payload?.[f] === undefined || req.payload?.[f] === null);
      if (missing.length) return { ok: false, executionPath: path, error: `MISSING_FIELDS: ${missing.join(", ")}` };
      try {
        const data = await handler!(req.payload);
        const receipt = this.issuer.issue({ appId: req.appId, action: req.action, callerAgentId: req.callerAgentId, executionPath: path, request: requestBody, response: data, approvalNonce });
        return { ok: true, executionPath: path, data, receipt };
      } catch (e) {
        return { ok: false, executionPath: path, error: `HANDLER_ERROR: ${(e as Error).message}` };
      }
    }

    // 3. Screen-control fallback.
    if (this.fallback) {
      try {
        const data = await this.fallback(req);
        const receipt = this.issuer.issue({ appId: req.appId, action: req.action, callerAgentId: req.callerAgentId, executionPath: path, request: requestBody, response: data, approvalNonce });
        return { ok: true, executionPath: path, data, receipt };
      } catch (e) {
        return { ok: false, executionPath: path, error: `FALLBACK_ERROR: ${(e as Error).message}` };
      }
    }

    // 4. Fail closed.
    return { ok: false, executionPath: path, error: "NO_ROUTE: no structured capability and no screen-control fallback" };
  }
}
