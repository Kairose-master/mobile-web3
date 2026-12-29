import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createDemoRuntime, runAllScenarios, USER_WALLET, OKRW, INITIAL_USER_OKRW } from "../runtime.js";
import { runCliDemo } from "../cli-demo.js";
import { createDemoWebServer, type DemoWebServer } from "../web-server.js";

describe("demo runtime E2E", () => {
  it("runs all 6 scenarios successfully", async () => {
    const rt = await createDemoRuntime();
    expect(await rt.sim.getOkrwBalance(USER_WALLET)).toBe(50_000n * 10n ** 18n);
    const results = await runAllScenarios(rt);
    expect(results).toHaveLength(6);
    for (const r of results) expect(r.pass, `scenario ${r.id}: ${JSON.stringify(r.details, (_k, v) => (typeof v === "bigint" ? v.toString() : v))}`).toBe(true);
    expect(rt.receipts.every((e) => e.verified)).toBe(true);
  });

  it("CLI demo reports all passed", async () => {
    const lines: string[] = [];
    const { allPassed } = await runCliDemo((s) => lines.push(s));
    expect(allPassed).toBe(true);
    expect(lines.join("\n")).toContain('"allPassed":true');
  });

  it("formats 18-decimal OKRW cleanly", async () => {
    const { formatOkrw } = await import("../runtime.js");
    expect(formatOkrw(1000n * OKRW)).toBe("1,000 OKRW");
    expect(formatOkrw(OKRW / 2n)).toBe("0.5 OKRW");
  });

  it("rejects conversion without owner consent and replayed consent", async () => {
    const rt = await createDemoRuntime();
    const p = await rt.quoteInbound("app.starlight.quest", 100n * OKRW);
    const noToken = await rt.convertInbound(p.quote.quoteId, undefined);
    expect(noToken.ok).toBe(false);
    const token = rt.approve(p.quote.quoteId);
    expect((await rt.convertInbound(p.quote.quoteId, token)).ok).toBe(true);
    const p2 = await rt.quoteInbound("app.starlight.quest", 100n * OKRW);
    const reused = await rt.convertInbound(p2.quote.quoteId, token);
    expect(reused.ok).toBe(false);
  });
});

describe("web server HTTP API", () => {
  let s: DemoWebServer;
  let base: string;
  beforeAll(async () => {
    s = await createDemoWebServer();
    base = await s.listen(0);
  });
  afterAll(async () => {
    await s.close();
  });
  const post = async (path: string, body: unknown) => (await fetch(base + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json();

  it("serves HTML and /api/state", async () => {
    const html = await (await fetch(base + "/")).text();
    expect(html).toContain("실제 자금 아님");
    expect(html).toContain("전환 가능");
    expect(html).toContain("보너스(앱 내 전용)");
    expect(html).toContain("Anvil EVM");
    expect(html).toContain("Maroo Testnet");
    const st = await (await fetch(base + "/api/state")).json();
    expect(st.mode).toBe("maroo-local-simulation");
    expect(st.userOkrw).toBe(INITIAL_USER_OKRW.toString());
    expect(st.apps).toHaveLength(2);
  });

  it("quotes and converts inbound with bonus", async () => {
    const q = await post("/api/quote", { direction: "inbound", appId: "app.starlight.quest", amount: "1000" });
    expect(q.baseAmountOut).toBe("100000");
    expect(q.bonusAmountOut).toBe("10000");
    expect(q.totalAmountOut).toBe("110000");
    expect(q.inboundBonusBps).toBe(1000);
    const r = await post("/api/convert", { quoteId: q.quoteId });
    expect(r.ok).toBe(true);
    expect(r.receiptVerified).toBe(true);
    expect(r.state.userOkrw).toBe((INITIAL_USER_OKRW - 1000n * OKRW).toString());
    const gold = r.state.apps.find((a: { appId: string }) => a.appId === "app.starlight.quest");
    expect(gold.available).toBe("150000");
    expect(gold.bonus).toBe("10000");
  });

  it("in-app spend consumes bonus first, then convertible", async () => {
    const r = await post("/api/spend", { appId: "app.starlight.quest", amount: "12000" });
    expect(r.ok).toBe(true);
    expect(r.spentFromBonus).toBe("10000");
    expect(r.spentFromAvailable).toBe("2000");
    const gold = r.state.apps.find((a: { appId: string }) => a.appId === "app.starlight.quest");
    expect(gold.bonus).toBe("0");
    expect(gold.available).toBe("148000");
    expect((await post("/api/spend", { appId: "app.starlight.quest", amount: "99999999" })).error).toMatch(/INSUFFICIENT/);
  });

  it("inbound failure refunds OKRW automatically", async () => {
    const before = (await (await fetch(base + "/api/state")).json()).userOkrw;
    const q = await post("/api/quote", { direction: "inbound", appId: "app.hanbyeol.card", amount: "500" });
    const r = await post("/api/convert", { quoteId: q.quoteId, simulateFailure: true });
    expect(r.ok).toBe(false);
    expect(r.compensated).toBe(true);
    expect(r.state.userOkrw).toBe(before);
  });

  it("outbound converts and outbound failure releases hold", async () => {
    const q = await post("/api/quote", { direction: "outbound", appId: "app.hanbyeol.card", amount: "2000" });
    expect(q.amountOutOkrwMinor).toBe((2000n * OKRW).toString());
    const r = await post("/api/convert", { quoteId: q.quoteId });
    expect(r.ok).toBe(true);
    expect(r.hold.status).toBe("committed");

    const q2 = await post("/api/quote", { direction: "outbound", appId: "app.starlight.quest", amount: "5000" });
    const r2 = await post("/api/convert", { quoteId: q2.quoteId, simulateFailure: true });
    expect(r2.ok).toBe(false);
    expect(r2.compensated).toBe(true);
    expect(r2.hold.status).toBe("released");
    const gold = r2.state.apps.find((a: { appId: string }) => a.appId === "app.starlight.quest");
    expect(gold.held).toBe("0");
  });

  it("A2A delegation and screen-control safety endpoints", async () => {
    const a = await post("/api/a2a", {});
    expect(a.ok).toBe(true);
    expect(a.replayBlocked).toBe(true);
    expect(a.convertOk).toBe(true);
    expect(a.overLimitError).toBe("spending-limit-exceeded");
    const sc = await post("/api/screen-control", {});
    expect(sc.ok).toBe(true);
  });

  it("rejects bad input", async () => {
    expect((await post("/api/quote", { direction: "inbound", appId: "app.starlight.quest", amount: "-5" })).error).toMatch(/INVALID_AMOUNT/);
    expect((await post("/api/convert", { quoteId: "nope" })).error).toBe("QUOTE_NOT_FOUND");
  });
});
