import type { ActionResult, DeviceDriver, DriverStatus, UiNode } from "@mobile-web3/shared";

export const DENY_ALLOWLIST = "DENY_ALLOWLIST_VIOLATION";

export type AllowlistedAction = "tap" | "inputText" | "scroll" | "launchApp";

export interface AllowedElement {
  /** Exact nodeId / mobile-mcp `ref`. */
  id: string;
  actions: AllowlistedAction[];
}

export interface AllowedAppRule {
  /** Optional screen id/title patterns (exact string or RegExp). If set, the current screen must match one. */
  allowedScreens?: Array<string | RegExp>;
  /** Explicitly permitted elements; tap/inputText on anything else is denied. */
  allowedElements?: AllowedElement[];
  /** App-level (non-element) actions. Defaults to ["launchApp"]. */
  allowedActions?: Array<"scroll" | "launchApp">;
}

/** Default-deny policy: anything not explicitly listed is refused. */
export interface PhoneAllowlistPolicy {
  allowedApps: Record<string, AllowedAppRule>;
  /** Raw x,y taps without an allowlisted nodeId. Default false. */
  allowCoordinateTap?: boolean;
  /** Reading the accessibility tree of unlisted apps. Default false. */
  allowUnlistedReadOnly?: boolean;
}

/** Fail-closed default: no app is allowed. */
export const STRICT_DENY_ALL_POLICY: PhoneAllowlistPolicy = Object.freeze({ allowedApps: {} }) as PhoneAllowlistPolicy;

export interface AllowlistCheck {
  action: AllowlistedAction | "read";
  appId: string;
  /** Target app for launchApp. */
  targetAppId?: string;
  screen?: string;
  nodeId?: string;
  coordinate?: boolean;
}

const violation = (why: string) => new Error(`${DENY_ALLOWLIST}: ${why}`);

export function screenIdOf(tree: UiNode | undefined): string {
  return String(tree?.text ?? tree?.contentDesc ?? tree?.id ?? "");
}

function screenMatches(patterns: Array<string | RegExp>, screen: string | undefined): boolean {
  if (screen === undefined) return false;
  return patterns.some((p) => (typeof p === "string" ? p === screen : p.test(screen)));
}

/** Throws DENY_ALLOWLIST_VIOLATION unless the request is explicitly permitted. */
export function assertAllowed(policy: PhoneAllowlistPolicy, c: AllowlistCheck): void {
  const apps = policy.allowedApps ?? {};
  const has = (id: string) => Object.prototype.hasOwnProperty.call(apps, id);
  if (c.action === "launchApp") {
    const t = c.targetAppId ?? "";
    if (!has(t)) throw violation(`app '${t}' is not allowlisted`);
    if (!(apps[t].allowedActions ?? ["launchApp"]).includes("launchApp")) throw violation(`launchApp not permitted for '${t}'`);
    return;
  }
  if (!has(c.appId)) {
    if (c.action === "read" && policy.allowUnlistedReadOnly === true) return;
    throw violation(`active app '${c.appId}' is not allowlisted`);
  }
  const rule = apps[c.appId];
  if (rule.allowedScreens && !screenMatches(rule.allowedScreens, c.screen)) throw violation(`screen '${c.screen ?? "?"}' of '${c.appId}' is not allowlisted`);
  if (c.action === "read") return;
  if (c.action === "scroll") {
    if (!(rule.allowedActions ?? ["launchApp"]).includes("scroll")) throw violation(`scroll not permitted in '${c.appId}'`);
    return;
  }
  if (!c.nodeId) {
    if (c.action === "tap" && c.coordinate && policy.allowCoordinateTap === true) return;
    throw violation(`raw coordinate ${c.action} without an allowlisted nodeId is denied`);
  }
  const el = (rule.allowedElements ?? []).find((e) => e.id === c.nodeId);
  if (!el) throw violation(`element '${c.nodeId}' in '${c.appId}' is not allowlisted`);
  if (!el.actions.includes(c.action)) throw violation(`action '${c.action}' on '${c.nodeId}' is not allowlisted`);
}

/** DeviceDriver wrapper that enforces the allowlist before delegating. */
export class AllowlistedDeviceDriver implements DeviceDriver {
  constructor(private readonly inner: DeviceDriver, readonly policy: PhoneAllowlistPolicy = STRICT_DENY_ALL_POLICY) {}

  getStatus(): Promise<DriverStatus> { return this.inner.getStatus(); }

  private async ctx(): Promise<{ appId: string; screen?: string }> {
    const st = await this.inner.getStatus();
    const appId = st.activeApp ?? "unknown";
    const rule = this.policy.allowedApps[appId];
    const screen = rule?.allowedScreens ? screenIdOf(await this.inner.getAccessibilityTree()) : undefined;
    return { appId, screen };
  }

  async getAccessibilityTree(): Promise<UiNode> {
    const st = await this.inner.getStatus();
    const appId = st.activeApp ?? "unknown";
    const tree = await this.inner.getAccessibilityTree();
    assertAllowed(this.policy, { action: "read", appId, screen: screenIdOf(tree) });
    return tree;
  }

  async tap(t: { nodeId?: string; x?: number; y?: number }): Promise<ActionResult> {
    assertAllowed(this.policy, { action: "tap", ...(await this.ctx()), nodeId: t.nodeId, coordinate: !t.nodeId });
    return this.inner.tap(t);
  }
  async inputText(nodeId: string, text: string): Promise<ActionResult> {
    assertAllowed(this.policy, { action: "inputText", ...(await this.ctx()), nodeId });
    return this.inner.inputText(nodeId, text);
  }
  async scroll(direction: "up" | "down" | "left" | "right"): Promise<ActionResult> {
    assertAllowed(this.policy, { action: "scroll", ...(await this.ctx()) });
    return this.inner.scroll(direction);
  }
  async launchApp(appId: string): Promise<ActionResult> {
    assertAllowed(this.policy, { action: "launchApp", appId: "", targetAppId: appId });
    return this.inner.launchApp(appId);
  }
  emergencyStop(reason: string): Promise<void> { return this.inner.emergencyStop(reason); }
  resetStop(): Promise<void> { return this.inner.resetStop(); }
}
