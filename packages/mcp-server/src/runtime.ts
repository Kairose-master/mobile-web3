import { ConversionCoordinator, ReceiptIssuer, createHanbyeolCardApp, createStarlightQuestApp, ONE_OKRW_WEI, type OkrwPoolSettler, type PartnerValueApp } from "@mobile-web3/app2app";
import { ApprovalAuthority, PolicyEngine, type SpendingLimits } from "@mobile-web3/policy-ifc";
import { randomBytes } from "node:crypto";
import { OwnerApprovalVerifier } from "./owner-keys.js";

type Addr = `0x${string}`;
const hash = (): Addr => `0x${randomBytes(32).toString("hex")}`;

/** Minimal in-memory OKRW ledger (local simulation only, not real funds). Idempotent per key. */
export class LocalOkrwSimulatorSettler implements OkrwPoolSettler {
  readonly mode = "maroo-local-simulation" as const;
  private readonly bal = new Map<string, bigint>();
  private pool = 0n;
  private readonly done = new Map<string, { sig: string; txHash: Addr }>();

  mint(to: Addr, amt: bigint): void { this.bal.set(to.toLowerCase(), this.balanceOf(to) + amt); }
  fundPool(amt: bigint): void { this.pool += amt; }
  balanceOf(a: Addr): bigint { return this.bal.get(a.toLowerCase()) ?? 0n; }
  poolBalance(): bigint { return this.pool; }

  private once(key: string, sig: string, run: () => void) {
    const prev = this.done.get(key);
    if (prev) { if (prev.sig !== sig) throw new Error("IDEMPOTENCY_KEY_CONFLICT"); return { txHash: prev.txHash, mode: this.mode }; }
    run();
    const txHash = hash();
    this.done.set(key, { sig, txHash });
    return { txHash, mode: this.mode };
  }
  private move(from: Addr, to: Addr, amt: bigint) {
    if (this.balanceOf(from) < amt) throw new Error("INSUFFICIENT_OKRW");
    this.bal.set(from.toLowerCase(), this.balanceOf(from) - amt);
    this.mint(to, amt);
  }

  async settleFromConversionPool(i: { appId: string; quoteId: string; recipient: Addr; amountOkrwMinor: bigint; idempotencyKey: string }) {
    return this.once(i.idempotencyKey, `settle|${i.quoteId}|${i.recipient}|${i.amountOkrwMinor}`, () => {
      if (this.pool < i.amountOkrwMinor) throw new Error("POOL_INSUFFICIENT");
      this.pool -= i.amountOkrwMinor; this.mint(i.recipient, i.amountOkrwMinor);
    });
  }
  async getOutboundSettlementStatus(key: string) {
    const d = this.done.get(key);
    return d ? { status: "settled" as const, txHash: d.txHash } : { status: "not_found" as const };
  }
  async payIntoAppPool(i: { quoteId: string; payer: Addr; appPoolAddress: Addr; amountOkrwMinor: bigint; idempotencyKey: string }) {
    return this.once(i.idempotencyKey, `pay|${i.quoteId}|${i.payer}|${i.amountOkrwMinor}`, () => this.move(i.payer, i.appPoolAddress, i.amountOkrwMinor));
  }
  async refundFromAppPool(i: { quoteId: string; payer: Addr; appPoolAddress: Addr; amountOkrwMinor: bigint; idempotencyKey: string }) {
    return this.once(i.idempotencyKey, `refund|${i.quoteId}|${i.payer}|${i.amountOkrwMinor}`, () => this.move(i.appPoolAddress, i.payer, i.amountOkrwMinor));
  }
}

/** Long enough for an owner to review and sign by hand. */
export const DEFAULT_QUOTE_TTL_SEC = 300;
export const MAX_QUOTE_TTL_SEC = 3600;

export interface LocalSimulationOptions {
  spendingLimits?: SpendingLimits;
  userWallet?: Addr;
  initialUserOkrw?: bigint;
  initialPoolOkrw?: bigint;
  /** Owner's Ed25519 public key (SPKI PEM or base64). When omitted, an in-process owner key is generated (tests/demos only). */
  ownerPublicKeyPem?: string;
  /** Quote lifetime in seconds, 1..MAX_QUOTE_TTL_SEC. Defaults to DEFAULT_QUOTE_TTL_SEC. */
  quoteTtlSec?: number;
}

export interface LocalSimulationRuntime {
  coordinator: ConversionCoordinator;
  apps: PartnerValueApp[];
  settler: LocalOkrwSimulatorSettler;
  policy: PolicyEngine;
  /**
   * Authority used by the policy engine. With `ownerPublicKeyPem` it is verify-only and cannot issue approvals.
   * Without it, it also holds a generated OWNER-SIDE private key so tests can act as the owner; never pass that
   * authority to the MCP server.
   */
  ownerAuthority: ApprovalAuthority;
  userWallet: Addr;
}

/** The sample-app factories take no options, so set the TTL on the config the app reads for each quote. */
function setQuoteTtl(app: PartnerValueApp, ttlSec: number): void {
  const { cfg } = app as unknown as { cfg?: { quoteTtlMs?: number } };
  if (!cfg) throw new Error("sample app has no quote TTL configuration");
  cfg.quoteTtlMs = ttlSec * 1000;
}

/** Fictional apps + local OKRW simulator + coordinator + fail-closed policy engine. */
export function createLocalSimulationRuntime(opts: LocalSimulationOptions = {}): LocalSimulationRuntime {
  const quoteTtlSec = opts.quoteTtlSec ?? DEFAULT_QUOTE_TTL_SEC;
  if (!Number.isInteger(quoteTtlSec) || quoteTtlSec < 1 || quoteTtlSec > MAX_QUOTE_TTL_SEC) throw new Error(`quoteTtlSec must be an integer from 1 to ${MAX_QUOTE_TTL_SEC}`);
  const ownerAuthority = opts.ownerPublicKeyPem === undefined ? new ApprovalAuthority() : new OwnerApprovalVerifier(opts.ownerPublicKeyPem);
  const policy = new PolicyEngine({ authority: ownerAuthority, spendingLimits: opts.spendingLimits ?? { maxPerTxOkrwMinor: 100_000n * ONE_OKRW_WEI, maxPerPeriodOkrwMinor: 500_000n * ONE_OKRW_WEI } });
  const settler = new LocalOkrwSimulatorSettler();
  const userWallet = opts.userWallet ?? (`0x${"a1".repeat(20)}` as Addr);
  settler.mint(userWallet, opts.initialUserOkrw ?? 50_000n * ONE_OKRW_WEI);
  settler.fundPool(opts.initialPoolOkrw ?? 1_000_000n * ONE_OKRW_WEI);
  const coordinator = new ConversionCoordinator({ receiptIssuer: new ReceiptIssuer(), policyEvaluator: { evaluate: (r) => policy.evaluateActionPolicy(r) }, settler });
  const apps = [createStarlightQuestApp(), createHanbyeolCardApp()];
  for (const a of apps) { setQuoteTtl(a, quoteTtlSec); coordinator.registerApp(a); }
  return { coordinator, apps, settler, policy, ownerAuthority, userWallet };
}
