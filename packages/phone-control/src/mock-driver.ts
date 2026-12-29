import type { ActionResult, DeviceDriver, DriverStatus, UiNode } from "@mobile-web3/shared";

const b = (l: number, t: number, r: number, bt: number) => ({ left: l, top: t, right: r, bottom: bt });

function appTree(app: string): UiNode {
  const screens: Record<string, UiNode[]> = {
    home: [
      { id: "app-notes", role: "button", text: "Notes", bounds: b(0, 0, 100, 100), clickable: true, editable: false },
      { id: "app-wallet", role: "button", text: "Wallet", bounds: b(100, 0, 200, 100), clickable: true, editable: false },
      { id: "app-settings", role: "button", text: "Settings", bounds: b(200, 0, 300, 100), clickable: true, editable: false },
    ],
    notes: [
      { id: "notes-title", role: "text", text: "My Notes", bounds: b(0, 0, 400, 50), clickable: false, editable: false },
      { id: "notes-input", role: "textfield", text: "", bounds: b(0, 60, 400, 120), clickable: true, editable: true },
    ],
    wallet: [
      { id: "wallet-balance", role: "text", text: "Balance: 1,234.56 USDC", bounds: b(0, 0, 400, 50), clickable: false, editable: false, sensitive: true },
      { id: "wallet-seed", role: "text", text: "seed: abandon abandon ...", bounds: b(0, 60, 400, 110), clickable: false, editable: false, sensitive: true },
      { id: "wallet-send", role: "button", text: "Send", bounds: b(0, 120, 200, 170), clickable: true, editable: false },
    ],
    settings: [
      { id: "settings-wifi", role: "switch", text: "Wi-Fi", bounds: b(0, 0, 400, 50), clickable: true, editable: false },
    ],
  };
  return { id: "root", role: "window", text: app, bounds: b(0, 0, 1080, 2400), clickable: false, editable: false, children: screens[app] ?? [] };
}

/** Virtual phone for tests/demos. */
export class MockPhoneDriver implements DeviceDriver {
  private activeApp = "home";
  private screenLocked = false;
  private stopRequested = false;
  private stopReason?: string;
  private inputs = new Map<string, string>();
  readonly actionLog: string[] = [];

  setScreenLocked(locked: boolean): void { this.screenLocked = locked; }

  async getStatus(): Promise<DriverStatus> {
    return { connected: true, platform: "mock", screenLocked: this.screenLocked, stopRequested: this.stopRequested, stopReason: this.stopReason, activeApp: this.activeApp };
  }

  async getAccessibilityTree(): Promise<UiNode> {
    const tree = appTree(this.activeApp);
    for (const c of tree.children ?? []) if (this.inputs.has(c.id)) c.text = this.inputs.get(c.id);
    return tree;
  }

  private guard(): ActionResult | undefined {
    if (this.stopRequested) return { ok: false, message: `STOPPED: ${this.stopReason ?? "emergency stop"}` };
    if (this.screenLocked) return { ok: false, message: "SCREEN_LOCKED" };
    return undefined;
  }

  async tap(target: { nodeId?: string; x?: number; y?: number }): Promise<ActionResult> {
    const g = this.guard(); if (g) return g;
    this.actionLog.push(`tap:${target.nodeId ?? `${target.x},${target.y}`}`);
    if (target.nodeId?.startsWith("app-")) this.activeApp = target.nodeId.slice(4);
    return { ok: true, message: "tapped", tree: await this.getAccessibilityTree() };
  }

  async inputText(nodeId: string, text: string): Promise<ActionResult> {
    const g = this.guard(); if (g) return g;
    this.actionLog.push(`input:${nodeId}`);
    this.inputs.set(nodeId, text);
    return { ok: true, message: "typed", tree: await this.getAccessibilityTree() };
  }

  async scroll(direction: "up" | "down" | "left" | "right"): Promise<ActionResult> {
    const g = this.guard(); if (g) return g;
    this.actionLog.push(`scroll:${direction}`);
    return { ok: true, message: "scrolled" };
  }

  async launchApp(appId: string): Promise<ActionResult> {
    const g = this.guard(); if (g) return g;
    this.actionLog.push(`launch:${appId}`);
    this.activeApp = appId;
    return { ok: true, message: "launched", tree: await this.getAccessibilityTree() };
  }

  async emergencyStop(reason: string): Promise<void> { this.stopRequested = true; this.stopReason = reason; }
  async resetStop(): Promise<void> { this.stopRequested = false; this.stopReason = undefined; }
}
