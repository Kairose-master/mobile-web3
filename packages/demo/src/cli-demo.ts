/** "pnpm demo" — single-command E2E CLI demo of all 6 scenarios. */
import { pathToFileURL } from "node:url";
import { createDemoRuntime, runAllScenarios, formatOkrw, jsonReplacer, DISCLAIMER, type ScenarioResult } from "./runtime.js";

export async function runCliDemo(print: (s: string) => void = console.log): Promise<{ results: ScenarioResult[]; allPassed: boolean }> {
  const rt = await createDemoRuntime();
  print("═".repeat(72));
  print(" Mobile-Web3 APP2APP × OKRW 전환 E2E 데모");
  print(` ${DISCLAIMER}`);
  print(" (Independent open-source testnet prototype · not affiliated with Maroo · no real funds)");
  print("═".repeat(72));
  const s0 = await rt.getState();
  print(`초기 상태: 사용자 지갑 ${formatOkrw(s0.userOkrw)} · 발행자 전환 풀 ${formatOkrw(s0.issuerPool)}`);
  for (const a of s0.apps) print(`  - ${a.name}: ${a.available.toLocaleString("en-US")} ${a.symbol} 전환 가능 + ${a.bonus.toLocaleString("en-US")} 보너스(앱 내 전용)`);

  const results = await runAllScenarios(rt);
  for (const r of results) {
    print("");
    print(`${r.pass ? "✅ PASS" : "❌ FAIL"}  시나리오 ${r.id}: ${r.title}`);
    for (const [k, v] of Object.entries(r.details)) {
      if (v === undefined) continue;
      const text = typeof v === "string" ? v : JSON.stringify(v, jsonReplacer);
      print(`     ${k}: ${text.length > 160 ? text.slice(0, 157) + "..." : text}`);
    }
  }

  const s1 = await rt.getState();
  print("");
  print("─".repeat(72));
  print(`최종 상태: 사용자 지갑 ${formatOkrw(s1.userOkrw)} · 발행자 전환 풀 ${formatOkrw(s1.issuerPool)}`);
  for (const a of s1.apps) print(`  - ${a.name}: ${a.available.toLocaleString("en-US")} ${a.symbol} 전환 가능 + ${a.bonus.toLocaleString("en-US")} 보너스(앱 내 전용) (보류 ${a.held})`);
  print(`Ed25519 서명 영수증 ${s1.receipts.length}건 · 모두 검증됨: ${s1.receipts.every((e) => e.verified)}`);
  const allPassed = results.every((r) => r.pass);
  const summary = { allPassed, passed: results.filter((r) => r.pass).length, total: results.length, mode: s1.mode, scenarios: results.map((r) => ({ id: r.id, pass: r.pass })) };
  print(`SUMMARY ${JSON.stringify(summary)}`);
  print(allPassed ? "🎉 모든 시나리오 통과" : "⚠️ 일부 시나리오 실패");
  return { results, allPassed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  runCliDemo()
    .then(({ allPassed }) => process.exit(allPassed ? 0 : 1))
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
