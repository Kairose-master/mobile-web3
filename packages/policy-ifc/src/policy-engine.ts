import type { ActionCategory, PolicyEvaluationRequest, PolicyEvaluationResult } from "@mobile-web3/shared";
import type { ApprovalVerifier } from "./approval-authority.js";

export const APPROVAL_REQUIRED_ACTIONS: readonly ActionCategory[] = Object.freeze(["payment", "send", "delete"]);
export const AUTO_ALLOWED_ACTIONS: readonly ActionCategory[] = Object.freeze(["read", "navigate", "input"]);

export interface SpendingLimits {
  maxPerTxOkrwMinor?: bigint;
  maxPerPeriodOkrwMinor?: bigint;
  /** Rolling window length; defaults to 86400 (24h). */
  periodSeconds?: number;
}

export interface PolicyEngineOptions {
  authority?: ApprovalVerifier;
  spendingLimits?: SpendingLimits;
  now?: () => number;
}

export class PolicyEngine {
  readonly authority?: ApprovalVerifier;
  private readonly limits: SpendingLimits;
  private readonly clock: () => number;
  private readonly spendLedger: Array<{ at: number; amount: bigint }> = [];

  constructor(opts: PolicyEngineOptions = {}) {
    this.authority = opts.authority;
    this.limits = opts.spendingLimits ?? {};
    this.clock = opts.now ?? (() => Date.now());
  }

  spentInCurrentPeriod(now = this.clock()): bigint {
    const windowMs = (this.limits.periodSeconds ?? 86400) * 1000;
    return this.spendLedger.filter((e) => now - e.at < windowMs).reduce((a, e) => a + e.amount, 0n);
  }

  async evaluateActionPolicy(req: PolicyEvaluationRequest): Promise<PolicyEvaluationResult> {
    const deny = (reasonCode: string, reason: string): PolicyEvaluationResult => ({ decision: "deny", reasonCode, reason });
    if (req.covert === true) return deny("DENY_COVERT_OPERATION", "covert operations are never permitted");
    if (req.bypassLockscreen === true) return deny("DENY_LOCKSCREEN_BYPASS", "lockscreen bypass is never permitted");
    if (req.bypassOsProtection === true) return deny("DENY_OS_PROTECTION_BYPASS", "OS protection bypass is never permitted");

    const now = req.now ?? this.clock();
    if (APPROVAL_REQUIRED_ACTIONS.includes(req.actionType)) {
      let amount: bigint | undefined;
      if (req.actionType === "payment") {
        amount = req.amountOkrwMinor;
        if (typeof amount !== "bigint" || amount <= 0n) return deny("DENY_INVALID_AMOUNT", "payment requires a positive bigint amountOkrwMinor");
        const { maxPerTxOkrwMinor, maxPerPeriodOkrwMinor } = this.limits;
        if (maxPerTxOkrwMinor !== undefined && amount > maxPerTxOkrwMinor) return deny("DENY_PER_TX_LIMIT", `amount exceeds per-transaction limit ${maxPerTxOkrwMinor}`);
        if (maxPerPeriodOkrwMinor !== undefined && this.spentInCurrentPeriod(now) + amount > maxPerPeriodOkrwMinor) return deny("DENY_PER_PERIOD_LIMIT", `amount exceeds per-period limit ${maxPerPeriodOkrwMinor}`);
      }
      if (!req.approvalToken) {
        return { decision: "require-owner-approval", reasonCode: "REQUIRE_OWNER_APPROVAL", reason: `${req.actionType} requires a one-time owner approval bound to recipient and payload` };
      }
      if (!this.authority) return deny("DENY_APPROVAL_VERIFIER_NOT_CONFIGURED", "no trusted owner configured");
      const res = await this.authority.consumeApproval(req.approvalToken, { ...req, now }, () => {
        if (amount === undefined) return true;
        const at = req.now ?? this.clock();
        const cap = this.limits.maxPerPeriodOkrwMinor;
        if (cap !== undefined && this.spentInCurrentPeriod(at) + amount > cap) return false;
        this.spendLedger.push({ at, amount });
        return true;
      });
      if (!res) return deny("DENY_PER_PERIOD_LIMIT", "amount exceeds per-period limit");
      if (!res.ok) return deny(`DENY_${res.code}`, res.reason);
      return { decision: "allow", reasonCode: "ALLOW_APPROVED", reason: "valid one-time approval consumed", consumedNonce: res.nonce };
    }
    if (AUTO_ALLOWED_ACTIONS.includes(req.actionType)) {
      return { decision: "allow", reasonCode: "ALLOW_LOW_RISK", reason: `${req.actionType} is a low-risk action` };
    }
    return { decision: "require-owner-approval", reasonCode: "REQUIRE_OWNER_APPROVAL_UNKNOWN", reason: `action '${req.actionType}' is not auto-allowed` };
  }
}
