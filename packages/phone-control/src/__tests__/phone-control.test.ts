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
