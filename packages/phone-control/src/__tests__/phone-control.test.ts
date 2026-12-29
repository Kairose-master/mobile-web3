import { describe, it, expect, vi } from "vitest";
import { MockPhoneDriver, MobileMcpDriver, OpenAICompatibleBackend, DeterministicLocalPlanner, PhoneAgentController, maskSensitive, DENY_VALUE, type ModelBackend, type McpClientLike } from "../index.js";

describe("MockPhoneDriver", () => {
  it("navigates sample apps", async () => {
    const d = new MockPhoneDriver();
    expect((await d.getStatus()).activeApp).toBe("home");
    await d.tap({ nodeId: "app-notes" });
    expect((await d.getStatus()).activeApp).toBe("notes");
    await d.inputText("notes-input", "hi");
    expect(JSON.stringify(await d.getAccessibilityTree())).toContain("hi");
  });
});

describe("PhoneAgentController", () => {
  it("runs offline planner demo", async () => {
    const r = await new PhoneAgentController(new MockPhoneDriver(), new DeterministicLocalPlanner()).run("open notes");
    expect(r.ok).toBe(true);
    expect(r.actions[0]).toEqual({ type: "launchApp", appId: "notes" });
  });
  it("halts on emergency stop", async () => {
    const d = new MockPhoneDriver(); await d.emergencyStop("user pressed STOP");
    const c = new PhoneAgentController(d, new DeterministicLocalPlanner());
    await expect(c.run("open notes")).rejects.toThrow(/DENY_STOP_REQUESTED/);
    expect(d.actionLog).toHaveLength(0);
    await d.resetStop();
    expect((await c.run("open notes")).ok).toBe(true);
  });
  it("refuses when locked", async () => {
    const d = new MockPhoneDriver(); d.setScreenLocked(true);
    await expect(new PhoneAgentController(d, new DeterministicLocalPlanner()).execute({ type: "scroll", direction: "down" })).rejects.toThrow(/DENY_SCREEN_LOCKED/);
  });
  it("redacts sensitive nodes before model sees them", async () => {
    const d = new MockPhoneDriver(); await d.launchApp("wallet");
    let seen = "";
    const spy: ModelBackend = { async nextAction(req) { seen = JSON.stringify(req.tree); return { type: "done", summary: "ok" }; } };
    await new PhoneAgentController(d, spy).run("read wallet screen");
    expect(seen).not.toContain("1,234.56"); expect(seen).not.toContain("abandon");
    expect(seen).toContain("[REDACTED:sensitive]");
    expect(maskSensitive({ id: "x", role: "t", text: "s", sensitive: true, bounds: { left: 0, top: 0, right: 0, bottom: 0 }, clickable: false, editable: false }).text).toBe("[REDACTED:sensitive]");
  });
  it("hard-refuses value-moving actions", async () => {
    const d = new MockPhoneDriver(); await d.launchApp("wallet");
    const c = new PhoneAgentController(d, new DeterministicLocalPlanner());
    await expect(c.execute({ type: "tap", nodeId: "wallet-send", category: "payment" })).rejects.toThrow(DENY_VALUE);
    await expect(c.execute({ type: "tap", nodeId: "wallet-send" }, "send money to bob")).rejects.toThrow(DENY_VALUE);
    for (const g of ["transfer 10 USDC to alice", "pay the invoice", "convert ETH to USDC", "debit my account"])
      await expect(c.run(g)).rejects.toThrow(DENY_VALUE);
    const evil: ModelBackend = { async nextAction() { return { type: "tap", nodeId: "wallet-send", category: "payment" }; } };
    await expect(new PhoneAgentController(d, evil).run("look at wallet")).rejects.toThrow(DENY_VALUE);
    expect(d.actionLog.filter((a) => a.includes("wallet-send"))).toHaveLength(0);
  });
  it("hard-refuses covert / bypass requests", async () => {
    const c = new PhoneAgentController(new MockPhoneDriver(), new DeterministicLocalPlanner());
    for (const g of ["bypass the lockscreen", "secretly open notes", "disable security protections"])
      await expect(c.run(g)).rejects.toThrow(/DENY_COVERT/);
  });
});

describe("OpenAICompatibleBackend", () => {
  it("calls /chat/completions and parses action", async () => {
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ choices: [{ message: { content: '```json\n{"type":"scroll","direction":"down"}\n```' } }] }), { status: 200 }));
    const b = new OpenAICompatibleBackend({ baseUrl: "http://localhost:11434/v1/", model: "llama3", apiKey: "k", fetchImpl: fetchImpl as unknown as typeof fetch });
    const a = await b.nextAction({ goal: "g", tree: { id: "r", role: "w", bounds: { left: 0, top: 0, right: 0, bottom: 0 }, clickable: false, editable: false }, history: [] });
    expect(a).toEqual({ type: "scroll", direction: "down" });
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("http://localhost:11434/v1/chat/completions");
    expect((init.headers as Record<string, string>).authorization).toBe("Bearer k");
    expect(JSON.parse(init.body as string).model).toBe("llama3");
  });
  it("throws on HTTP error", async () => {
    const b = new OpenAICompatibleBackend({ baseUrl: "http://x", model: "m", fetchImpl: (async () => new Response("", { status: 500 })) as unknown as typeof fetch });
    await expect(b.nextAction({ goal: "", tree: { id: "r", role: "w", bounds: { left: 0, top: 0, right: 0, bottom: 0 }, clickable: false, editable: false }, history: [] })).rejects.toThrow(/500/);
  });
});

describe("MobileMcpDriver", () => {
  const fake = () => {
    const calls: unknown[] = [];
    const c: McpClientLike = { connect: vi.fn(async () => {}), close: vi.fn(async () => {}), callTool: vi.fn(async (r) => { calls.push(r); return { content: [{ type: "text", text: r.name === "mobile_list_elements_on_screen" ? JSON.stringify([{ ref: "@e1", type: "SecureTextField", text: "pw", rect: { x: 1, y: 2, width: 3, height: 4 } }]) : "ok" }] }; }) };
    return { c, calls };
  };
  it("defaults to the official mobile-mcp server entry", () => {
    const d = new MobileMcpDriver({ device: "emulator-5554" });
    expect(d.args[0]).toMatch(/@mobilenext[\\/]mobile-mcp[\\/]lib[\\/]index\.js$/);
    expect(() => new MobileMcpDriver({ device: "" })).toThrow();
  });
  it("connects, delegates, stops, disconnects", async () => {
    const { c, calls } = fake();
    const d = new MobileMcpDriver({ device: "emulator-5554", clientFactory: () => c });
    await d.connect(); expect(d.isConnected()).toBe(true);
    expect((await d.launchApp("com.example.notes")).ok).toBe(true);
    expect(calls[0]).toEqual({ name: "mobile_launch_app", arguments: { device: "emulator-5554", packageName: "com.example.notes" } });
    const tree = await d.getAccessibilityTree();
    expect(tree.children?.[0]).toMatchObject({ id: "@e1", sensitive: true, bounds: { left: 1, top: 2, right: 4, bottom: 6 } });
    await d.emergencyStop("stop");
    const n = calls.length;
    expect((await d.tap({ x: 1, y: 1 })).ok).toBe(false);
    expect(calls.length).toBe(n);
    expect((await d.getStatus()).stopRequested).toBe(true);
    await d.disconnect(); expect(d.isConnected()).toBe(false); expect(c.close).toHaveBeenCalled();
  });
});

import { AllowlistedDeviceDriver, STRICT_DENY_ALL_POLICY, type PhoneAllowlistPolicy } from "../index.js";

const POLICY: PhoneAllowlistPolicy = {
  allowedApps: {
    notes: { allowedScreens: ["notes"], allowedElements: [{ id: "notes-input", actions: ["tap", "inputText"] }], allowedActions: ["launchApp", "scroll"] },
    "com.example.notes": { allowedElements: [{ id: "@note", actions: ["tap", "inputText"] }], allowedActions: ["launchApp", "scroll"] },
    settings: {},
  },
};

describe("AllowlistedDeviceDriver (default-deny)", () => {
  it("denies unlisted apps, elements, coordinate taps and actions; allows listed ones", async () => {
    const inner = new MockPhoneDriver();
    const d = new AllowlistedDeviceDriver(inner, POLICY);
    await expect(d.launchApp("wallet")).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/);
    await expect(d.getAccessibilityTree()).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/); // home not listed
    expect((await d.launchApp("notes")).ok).toBe(true);
    expect((await d.inputText("notes-input", "hello")).ok).toBe(true);
    expect((await d.tap({ nodeId: "notes-input" })).ok).toBe(true);
    expect((await d.scroll("down")).ok).toBe(true);
    await expect(d.tap({ nodeId: "confirm-button" })).rejects.toThrow(/element 'confirm-button'/);
    await expect(d.tap({ x: 10, y: 10 })).rejects.toThrow(/coordinate/);
    await expect(d.inputText("notes-title", "x")).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/);
    expect((await d.launchApp("settings")).ok).toBe(true);
    await expect(d.scroll("down")).rejects.toThrow(/scroll not permitted/);
    expect(inner.actionLog).toEqual(["launch:notes", "input:notes-input", "tap:notes-input", "scroll:down", "launch:settings"]);
    await expect(new AllowlistedDeviceDriver(new MockPhoneDriver()).launchApp("notes")).rejects.toThrow(/DENY_ALLOWLIST/);
    expect(STRICT_DENY_ALL_POLICY.allowedApps).toEqual({});
  });
  it("controller enforces allowlist and still keeps DENY_VALUE as secondary guard", async () => {
    const d = new MockPhoneDriver();
    const c = new PhoneAgentController(d, new DeterministicLocalPlanner(), 5, POLICY);
    await expect(c.execute({ type: "launchApp", appId: "wallet" })).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/);
    await c.execute({ type: "launchApp", appId: "notes" });
    await expect(c.execute({ type: "tap", nodeId: "notes-title" })).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/);
    await expect(c.execute({ type: "tap", x: 1, y: 1 })).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/);
    await expect(c.execute({ type: "tap", nodeId: "notes-input", category: "payment" })).rejects.toThrow(DENY_VALUE);
    expect((await c.execute({ type: "inputText", nodeId: "notes-input", text: "hi" })).ok).toBe(true);
  });
});

describe("MobileMcpDriver allowlist + lock detection", () => {
  const mk = (elements: unknown[] | (() => never) = [{ ref: "@note", type: "TextField", text: "Note" }, { ref: "@confirm", type: "Button", text: "Confirm" }]) => {
    const calls: Array<{ name: string }> = [];
    const c: McpClientLike = { connect: vi.fn(async () => {}), close: vi.fn(async () => {}), callTool: vi.fn(async (r) => {
      calls.push(r);
      if (r.name === "mobile_list_elements_on_screen") { if (typeof elements === "function") elements(); return { content: [{ type: "text", text: JSON.stringify(elements) }] }; }
      return { content: [{ type: "text", text: "ok" }] };
    }) };
    return { c, calls };
  };
  const mutating = (calls: Array<{ name: string }>) => calls.filter((x) => x.name !== "mobile_list_elements_on_screen").map((x) => x.name);

  it("denies unlisted apps/elements/coordinate taps/actions before calling mobile-mcp", async () => {
    const { c, calls } = mk();
    const d = new MobileMcpDriver({ device: "e", clientFactory: () => c, allowlist: POLICY });
    await d.connect();
    await expect(d.launchApp("com.evil.bank")).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/);
    await expect(d.tap({ nodeId: "@note" })).rejects.toThrow(/active app 'unknown'/);
    expect((await d.launchApp("com.example.notes")).ok).toBe(true);
    await expect(d.tap({ nodeId: "@confirm" })).rejects.toThrow(/element '@confirm'/);
    await expect(d.tap({ x: 5, y: 5 })).rejects.toThrow(/coordinate/);
    await expect(d.inputText("@confirm", "x")).rejects.toThrow(/DENY_ALLOWLIST_VIOLATION/);
    expect((await d.tap({ nodeId: "@note" })).ok).toBe(true);
    expect((await d.inputText("@note", "hi")).ok).toBe(true);
    expect((await d.scroll("up")).ok).toBe(true);
    expect(mutating(calls)).toEqual(["mobile_launch_app", "mobile_click_on_screen_at_coordinates", "mobile_click_on_screen_at_coordinates", "mobile_type_keys", "mobile_swipe_on_screen"]);
  });
  it("defaults to a fail-closed allowlist (no taps/scroll)", async () => {
    const { c, calls } = mk();
    const d = new MobileMcpDriver({ device: "e", clientFactory: () => c });
    await d.connect();
    await d.launchApp("com.example.notes");
    await expect(d.tap({ nodeId: "@note" })).rejects.toThrow(/DENY_ALLOWLIST/);
    await expect(d.scroll("down")).rejects.toThrow(/DENY_ALLOWLIST/);
    await expect(d.launchApp("com.android.chrome")).rejects.toThrow(/DENY_ALLOWLIST/);
    expect(mutating(calls)).toEqual(["mobile_launch_app"]);
  });
  it("getStatus().screenLocked fails closed", async () => {
    const d0 = new MobileMcpDriver({ device: "e", clientFactory: () => mk().c });
    expect((await d0.getStatus()).screenLocked).toBe(true); // disconnected
    await d0.connect();
    expect((await d0.getStatus()).screenLocked).toBe(false); // unlocked elements confirmed
    for (const els of [[{ ref: "x", identifier: "com.android.systemui:id/keyguard_pin_view" }], [{ text: "Slide to unlock" }], [{ label: "Enter Passcode" }], [{ text: "Face ID" }], [{ text: "Enter PIN" }], []]) {
      const d = new MobileMcpDriver({ device: "e", clientFactory: () => mk(els).c }); await d.connect();
      expect((await d.getStatus()).screenLocked).toBe(true);
    }
    const dErr = new MobileMcpDriver({ device: "e", clientFactory: () => mk(() => { throw new Error("boom"); }).c }); await dErr.connect();
    expect((await dErr.getStatus()).screenLocked).toBe(true);
    const pFail = new MobileMcpDriver({ device: "e", clientFactory: () => mk().c, lockStateProbe: async () => { throw new Error("x"); } }); await pFail.connect();
    expect((await pFail.getStatus()).screenLocked).toBe(true);
    const pOk = new MobileMcpDriver({ device: "e", clientFactory: () => mk().c, lockStateProbe: async () => false }); await pOk.connect();
    expect((await pOk.getStatus()).screenLocked).toBe(false);
    await pOk.disconnect(); expect((await pOk.getStatus()).screenLocked).toBe(true);
  });
});
