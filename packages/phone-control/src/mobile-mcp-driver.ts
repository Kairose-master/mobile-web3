import { createRequire } from "node:module";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ActionResult, DeviceDriver, DriverStatus, UiNode } from "@mobile-web3/shared";
import { assertAllowed, screenIdOf, type PhoneAllowlistPolicy } from "./allowlist.js";

/** Fail-closed default for MobileMcpDriver: launch of a few benign apps only; no taps, typing, or scrolling. */
export const DEFAULT_MOBILE_MCP_ALLOWLIST: PhoneAllowlistPolicy = {
  allowedApps: { notes: {}, "com.example.notes": {}, settings: {} },
  allowCoordinateTap: false,
  allowUnlistedReadOnly: false,
};

/** Lock-screen indicators searched for in on-screen elements. */
export const LOCK_SCREEN_INDICATORS: RegExp[] = [
  /keyguard/i, /lock_?screen/i, /lock_icon/i, /com\.android\.systemui:id\/keyguard/i, /passcode/i,
  /slide to unlock/i, /swipe up to unlock/i, /face ?id/i, /\bPIN\b/, /enter pin/i,
];

export interface MobileMcpDriverOptions {
  /** Device identifier (from mobile_list_available_devices). */
  device: string;
  platform?: "android" | "ios";
  /** Override server command; defaults to `node <@mobilenext/mobile-mcp>/lib/index.js`. */
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  /** Injected for tests: anything with callTool/connect/close. */
  clientFactory?: () => McpClientLike;
  /** Default-deny allowlist enforced at the driver boundary. Defaults to DEFAULT_MOBILE_MCP_ALLOWLIST. */
  allowlist?: PhoneAllowlistPolicy;
  /** Returns true when the device is locked. Errors are treated as locked (fail closed). */
  lockStateProbe?: () => Promise<boolean>;
}

export interface McpClientLike {
  connect(transport: unknown): Promise<void>;
  callTool(req: { name: string; arguments?: Record<string, unknown> }): Promise<unknown>;
  close(): Promise<void>;
}

export function defaultServerCommand(): { command: string; args: string[] } {
  const require = createRequire(import.meta.url);
  const pkg = require.resolve("@mobilenext/mobile-mcp/package.json");
  return { command: process.execPath, args: [pkg.replace(/package\.json$/, "lib/index.js")] };
}

/** DeviceDriver delegating to the official mobile-mcp server over stdio. Read/navigation fallback only. */
export class MobileMcpDriver implements DeviceDriver {
  readonly command: string;
  readonly args: string[];
  private client?: McpClientLike;
  private connected = false;
  private stopRequested = false;
  private stopReason?: string;
  private activeApp = "unknown";

  constructor(private readonly opts: MobileMcpDriverOptions) {
    if (!opts.device) throw new Error("MobileMcpDriver requires a device id");
    const d = opts.command ? { command: opts.command, args: opts.args ?? [] } : defaultServerCommand();
    this.command = d.command; this.args = d.args;
  }

  isConnected(): boolean { return this.connected; }

  async connect(): Promise<void> {
    if (this.connected) return;
    const client = this.opts.clientFactory ? this.opts.clientFactory() : (new Client({ name: "mobile-web3-phone-control", version: "0.1.0" }) as unknown as McpClientLike);
    const transport = this.opts.clientFactory ? undefined : new StdioClientTransport({ command: this.command, args: this.args, env: this.opts.env });
    await client.connect(transport);
    this.client = client; this.connected = true;
  }

  async disconnect(): Promise<void> {
    const c = this.client; this.client = undefined; this.connected = false;
    if (c) await c.close();
  }

  private async call(name: string, args: Record<string, unknown>): Promise<string> {
    if (this.stopRequested) throw new Error(`STOPPED: ${this.stopReason ?? "emergency stop"}`);
    if (!this.client) throw new Error("MobileMcpDriver not connected");
    const res = (await this.client.callTool({ name, arguments: { device: this.opts.device, ...args } })) as { content?: { type: string; text?: string }[]; isError?: boolean };
    const text = (res.content ?? []).map((c) => c.text ?? "").join("\n");
    if (res.isError) throw new Error(text || `${name} failed`);
    return text;
  }

  private async act(name: string, args: Record<string, unknown>, msg: string): Promise<ActionResult> {
    try { await this.call(name, args); return { ok: true, message: msg }; }
    catch (e) { return { ok: false, message: (e as Error).message }; }
  }

  get allowlist(): PhoneAllowlistPolicy { return this.opts.allowlist ?? DEFAULT_MOBILE_MCP_ALLOWLIST; }

  private async listElements(): Promise<Array<Record<string, any>>> {
    const text = await this.call("mobile_list_elements_on_screen", { format: "json" });
    const p = JSON.parse(text);
    const items = Array.isArray(p) ? p : p?.elements;
    if (!Array.isArray(items)) throw new Error("unparseable element list");
    return items;
  }

  /** Default probe: locked unless the element list is readable, non-empty, and free of lock-screen indicators. */
  private async defaultLockProbe(): Promise<boolean> {
    if (LOCK_SCREEN_INDICATORS.some((r) => r.test(this.activeApp))) return true;
    const items = await this.listElements();
    if (items.length === 0) return true;
    return items.some((e) => { const s = JSON.stringify(e); return LOCK_SCREEN_INDICATORS.some((r) => r.test(s)); });
  }

  async isScreenLocked(): Promise<boolean> {
    if (!this.connected || !this.client) return true;
    try { return (await (this.opts.lockStateProbe ?? (() => this.defaultLockProbe()))()) !== false; }
    catch { return true; }
  }

  async getStatus(): Promise<DriverStatus> {
    const screenLocked = await this.isScreenLocked();
    return { connected: this.connected, platform: this.opts.platform ?? "android", screenLocked, stopRequested: this.stopRequested, stopReason: this.stopReason, activeApp: this.activeApp };
  }

  private async rawTree(): Promise<UiNode> {
    let items: Array<Record<string, any>> = [];
    try { items = await this.listElements(); } catch (e) { if (/STOPPED|not connected/.test((e as Error).message)) throw e; items = []; }
    const children: UiNode[] = items.map((e, i) => {
      const r = e.rect ?? e.coordinates ?? {};
      const x = Number(r.x ?? 0), y = Number(r.y ?? 0), w = Number(r.width ?? 0), h = Number(r.height ?? 0);
      return {
        id: String(e.ref ?? e.identifier ?? `n${i}`), role: String(e.type ?? "element"), text: e.text ?? e.label ?? e.name,
        bounds: { left: x, top: y, right: x + w, bottom: y + h }, clickable: true, editable: /text|edit/i.test(String(e.type ?? "")),
        sensitive: /password|secure/i.test(String(e.type ?? "")) || e.secure === true,
      };
    });
    return { id: "root", role: "window", text: this.activeApp, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, clickable: false, editable: false, children };
  }

  async getAccessibilityTree(): Promise<UiNode> {
    const tree = await this.rawTree();
    assertAllowed(this.allowlist, { action: "read", appId: this.activeApp, screen: screenIdOf(tree) });
    return tree;
  }

  private async screen(): Promise<string | undefined> {
    return this.allowlist.allowedApps[this.activeApp]?.allowedScreens ? screenIdOf(await this.rawTree()) : undefined;
  }

  private stopped(): ActionResult | undefined {
    return this.stopRequested ? { ok: false, message: `STOPPED: ${this.stopReason ?? "emergency stop"}` } : undefined;
  }

  /** Enforces the allowlist BEFORE any mobile-mcp tool is called. Throws DENY_ALLOWLIST_VIOLATION. */
  async tap(t: { nodeId?: string; x?: number; y?: number }): Promise<ActionResult> {
    const s = this.stopped(); if (s) return s;
    assertAllowed(this.allowlist, { action: "tap", appId: this.activeApp, screen: await this.screen(), nodeId: t.nodeId, coordinate: !t.nodeId });
    return this.act("mobile_click_on_screen_at_coordinates", t.nodeId ? { ref: t.nodeId } : { x: t.x, y: t.y }, "tapped");
  }
  async inputText(nodeId: string, text: string): Promise<ActionResult> {
    const s = this.stopped(); if (s) return s;
    assertAllowed(this.allowlist, { action: "inputText", appId: this.activeApp, screen: await this.screen(), nodeId });
    const r = await this.act("mobile_click_on_screen_at_coordinates", { ref: nodeId }, "tapped"); if (!r.ok) return r;
    return this.act("mobile_type_keys", { text, submit: false }, "typed");
  }
  async scroll(direction: "up" | "down" | "left" | "right"): Promise<ActionResult> {
    const s = this.stopped(); if (s) return s;
    assertAllowed(this.allowlist, { action: "scroll", appId: this.activeApp, screen: await this.screen() });
    return this.act("mobile_swipe_on_screen", { direction }, "scrolled");
  }
  async launchApp(appId: string): Promise<ActionResult> {
    const s = this.stopped(); if (s) return s;
    assertAllowed(this.allowlist, { action: "launchApp", appId: this.activeApp, targetAppId: appId });
    const r = await this.act("mobile_launch_app", { packageName: appId }, "launched");
    if (r.ok) this.activeApp = appId;
    return r;
  }
  async emergencyStop(reason: string): Promise<void> { this.stopRequested = true; this.stopReason = reason; }
  async resetStop(): Promise<void> { this.stopRequested = false; this.stopReason = undefined; }
}
