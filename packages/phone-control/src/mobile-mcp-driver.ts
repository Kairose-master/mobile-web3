import { createRequire } from "node:module";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ActionResult, DeviceDriver, DriverStatus, UiNode } from "@mobile-web3/shared";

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

  async getStatus(): Promise<DriverStatus> {
    return { connected: this.connected, platform: this.opts.platform ?? "android", screenLocked: false, stopRequested: this.stopRequested, stopReason: this.stopReason, activeApp: this.activeApp };
  }

  async getAccessibilityTree(): Promise<UiNode> {
    const text = await this.call("mobile_list_elements_on_screen", { format: "json" });
    let items: Array<Record<string, any>> = [];
    try { const p = JSON.parse(text); items = Array.isArray(p) ? p : p.elements ?? []; } catch { items = []; }
    const children: UiNode[] = items.map((e, i) => {
      const r = e.rect ?? e.coordinates ?? {};
      const x = Number(r.x ?? 0), y = Number(r.y ?? 0), w = Number(r.width ?? 0), h = Number(r.height ?? 0);
      return {
        id: String(e.ref ?? e.identifier ?? `n${i}`), role: String(e.type ?? "element"), text: e.text ?? e.label ?? e.name,
        bounds: { left: x, top: y, right: x + w, bottom: y + h }, clickable: true, editable: /text|edit/i.test(String(e.type ?? "")),
        sensitive: /password|secure/i.test(String(e.type ?? "")) || e.secure === true,
      };
    });
    return { id: "root", role: "window", bounds: { left: 0, top: 0, right: 0, bottom: 0 }, clickable: false, editable: false, children };
  }

  tap(t: { nodeId?: string; x?: number; y?: number }): Promise<ActionResult> {
    return this.act("mobile_click_on_screen_at_coordinates", t.nodeId ? { ref: t.nodeId } : { x: t.x, y: t.y }, "tapped");
  }
  async inputText(nodeId: string, text: string): Promise<ActionResult> {
    const r = await this.tap({ nodeId }); if (!r.ok) return r;
    return this.act("mobile_type_keys", { text, submit: false }, "typed");
  }
  scroll(direction: "up" | "down" | "left" | "right"): Promise<ActionResult> {
    return this.act("mobile_swipe_on_screen", { direction }, "scrolled");
  }
  async launchApp(appId: string): Promise<ActionResult> {
    const r = await this.act("mobile_launch_app", { packageName: appId }, "launched");
    if (r.ok) this.activeApp = appId;
    return r;
  }
  async emergencyStop(reason: string): Promise<void> { this.stopRequested = true; this.stopReason = reason; }
  async resetStop(): Promise<void> { this.stopRequested = false; this.stopReason = undefined; }
}
