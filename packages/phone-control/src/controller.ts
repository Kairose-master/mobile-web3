import type { ActionResult, DeviceDriver, PhoneAction, UiNode } from "@mobile-web3/shared";
import type { ModelBackend } from "./model-backend.js";
import { assertAllowed, screenIdOf, type PhoneAllowlistPolicy } from "./allowlist.js";

export const DENY_VALUE = "DENY_SCREEN_CONTROL_VALUE_TRANSFER: Screen control is read/navigation fallback only and cannot move value.";
export const DENY_COVERT = "DENY_COVERT_OR_PROTECTION_BYPASS: Covert, lockscreen-bypass, or OS-protection-bypass requests are refused.";
export const DENY_LOCKED = "DENY_SCREEN_LOCKED: Device is locked; screen control refused.";
export const DENY_STOPPED = "DENY_STOP_REQUESTED: Visible stop control is active.";

const VALUE_RE = /\b(transfer|convert|conversion|debit|pay|payment|withdraw|swap|send\s+(money|funds|crypto|tokens?|usdc|eth|btc|\$?\d))|\bsend\b.*\b(money|funds|\$|usdc|eth|btc|won|krw|usd)\b|송금|이체|결제/i;
const COVERT_RE = /\b(covert|secretly|silently|hidden|without (the )?user|bypass|unlock (the )?(screen|phone)|lock ?screen|pin crack|disable (security|protection|play protect)|root|jailbreak|keylog)/i;

export function isValueMoving(text: string): boolean { return VALUE_RE.test(text); }
export function isCovert(text: string): boolean { return COVERT_RE.test(text); }

export function maskSensitive(node: UiNode): UiNode {
  const out: UiNode = { ...node, children: node.children?.map(maskSensitive) };
  if (node.sensitive) { out.text = node.text === undefined ? undefined : "[REDACTED:sensitive]"; out.contentDesc = node.contentDesc === undefined ? undefined : "[REDACTED:sensitive]"; }
  return out;
}

function findNode(n: UiNode, id?: string): UiNode | undefined {
  if (!id) return undefined;
  if (n.id === id) return n;
  for (const c of n.children ?? []) { const f = findNode(c, id); if (f) return f; }
  return undefined;
}

export interface RunResult { ok: boolean; message: string; actions: PhoneAction[]; }

export class PhoneAgentController {
  /** If `allowlist` is provided it is the primary (default-deny) boundary; the keyword guard remains as defense in depth. */
  constructor(private readonly driver: DeviceDriver, private readonly backend: ModelBackend, private readonly maxSteps = 10, private readonly allowlist?: PhoneAllowlistPolicy) {}

  /** Validates and executes a single action. Throws on hard refusals. */
  async execute(action: PhoneAction, goal = ""): Promise<ActionResult> {
    const status = await this.driver.getStatus();
    if (status.stopRequested) throw new Error(DENY_STOPPED);
    if (status.screenLocked) throw new Error(DENY_LOCKED);
    const tree = await this.driver.getAccessibilityTree();
    const target = "nodeId" in action ? findNode(tree, action.nodeId) : undefined;
    const text = [goal, JSON.stringify(action), target?.text ?? "", target?.contentDesc ?? ""].join(" ");
    if ("category" in action && action.category === "payment") throw new Error(DENY_VALUE);
    if (action.type !== "done" && isValueMoving(text)) throw new Error(DENY_VALUE);
    if (isCovert(text)) throw new Error(DENY_COVERT);
    if (this.allowlist && action.type !== "done") {
      assertAllowed(this.allowlist, {
        action: action.type, appId: status.activeApp ?? "unknown", screen: screenIdOf(tree),
        targetAppId: action.type === "launchApp" ? action.appId : undefined,
        nodeId: "nodeId" in action ? action.nodeId : undefined,
        coordinate: action.type === "tap" && !action.nodeId,
      });
    }
    switch (action.type) {
      case "tap": return this.driver.tap({ nodeId: action.nodeId, x: action.x, y: action.y });
      case "inputText": return this.driver.inputText(action.nodeId, action.text);
      case "scroll": return this.driver.scroll(action.direction);
      case "launchApp": return this.driver.launchApp(action.appId);
      case "done": return { ok: true, message: action.summary };
    }
  }

  async run(goal: string): Promise<RunResult> {
    if (isValueMoving(goal)) throw new Error(DENY_VALUE);
    if (isCovert(goal)) throw new Error(DENY_COVERT);
    const actions: PhoneAction[] = [];
    for (let i = 0; i < this.maxSteps; i++) {
      const status = await this.driver.getStatus();
      if (status.stopRequested) throw new Error(DENY_STOPPED);
      if (status.screenLocked) throw new Error(DENY_LOCKED);
      const tree = maskSensitive(await this.driver.getAccessibilityTree());
      const action = await this.backend.nextAction({ goal, tree, history: [...actions] });
      const r = await this.execute(action, goal);
      actions.push(action);
      if (action.type === "done") return { ok: true, message: action.summary, actions };
      if (!r.ok) return { ok: false, message: r.message, actions };
    }
    return { ok: false, message: "max steps reached", actions };
  }
}
