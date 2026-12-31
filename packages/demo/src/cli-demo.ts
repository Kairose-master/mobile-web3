/** "pnpm demo": a self-contained simulation of the core story. No Foundry, Anvil or network access needed. */
import { pathToFileURL } from "node:url";
import { ApprovalAuthority } from "@mobile-web3/policy-ifc";
import type { ConversionQuote, InboundQuote, OneTimeApprovalToken } from "@mobile-web3/app2app";
import { createDemoRuntime, formatOkrw, HANBYEOL_ID, OKRW, USER_ID, USER_WALLET } from "./runtime.js";
import { resolveLang, type CliLang } from "./lang.js";

export interface CliCheck { id: string; pass: boolean }
export interface CliDemoOptions { lang?: CliLang }

const RULE = "-".repeat(80);
const OUT_POINTS = 5_000n;
const IN_OKRW = 3_000n;
const n = (v: bigint) => v.toLocaleString("en-US");

/** Terminal columns: Hangul syllables take two. */
const displayWidth = (s: string) => [...s].reduce((w, c) => w + (/[가-힣]/.test(c) ? 2 : 1), 0);

/** Machine-readable part of a policy error, e.g. "POLICY_DENY: DENY_APPROVAL_REPLAYED: ..." -> "DENY_APPROVAL_REPLAYED". */
const code = (error: string) => error.split(": ")[1] ?? error;

export async function runCliDemo(print: (s: string) => void = console.log, opts: CliDemoOptions = {}): Promise<{ results: CliCheck[]; allPassed: boolean }> {
  const lang = opts.lang ?? "en";
  const t = (en: string, ko: string) => (lang === "ko" ? ko : en);
  const results: CliCheck[] = [];
  const check = (id: string, pass: boolean) => { results.push({ id, pass }); return pass; };
  const say = (who: string, text: string) => print(`  ${who}${" ".repeat(Math.max(1, 10 - displayWidth(who)))}${text}`);
  const done = (id: string, pass: boolean, text: string) => print(`  ${check(id, pass) ? "[OK]     " : "[FAILED] "} ${text}`);
  const blocked = (id: string, actual: string | undefined, expected: string, text: string) => {
    print(`  ${check(id, actual === expected) ? "[BLOCKED]" : "[FAILED] "} ${text}`);
    print(`            -> ${actual ?? t("was allowed", "허용됨")}`);
  };
  const section = (title: string) => { print(""); print(RULE); print(title); print(RULE); };

  const rt = await createDemoRuntime();
  const points = () => rt.hanbyeol.getBalance(USER_ID);
  const wallet = () => rt.sim.getOkrwBalance(USER_WALLET);
  const appPool = () => rt.sim.getOkrwBalance(rt.hanbyeol.terms.appPoolAddress);
  const balances = async () => {
    const p = await points();
    return t(
      `${n(p.available)} points + ${n(p.bonus)} bonus | wallet ${formatOkrw(await wallet())}`,
      `${n(p.available)} 포인트 + 보너스 ${n(p.bonus)} | 지갑 ${formatOkrw(await wallet())}`,
    );
  };

  print("Mobile-Web3 | " + t("Agents can only request. Only the owner can approve.", "에이전트는 요청만, 승인은 소유자만"));
  print(t("Fictional Hanbyeol Card points <-> OKRW, a KRW stablecoin", "가상의 한별 카드 포인트 <-> 원화 스테이블코인 OKRW"));
  print(t("Local simulation. No real funds. Not affiliated with Maroo or any card issuer.", "로컬 시뮬레이션, 실제 자금 아님. Maroo 및 카드사와 무관합니다."));
  print("");
  print(`${t("Start:", "시작:")} ${await balances()}`);

  const baseUrl = await rt.a2aServer.listen(0);
  try {
    const agent = rt.createPersonalAgentClient(baseUrl);
    const convertEnvelope = (approvalToken?: OneTimeApprovalToken) => agent.buildEnvelope(rt.conversionAgentId, "tasks/send", {
      skill: "app2app.convert", input: { appId: HANBYEOL_ID, amount: OUT_POINTS.toString(), ...(approvalToken ? { approvalToken } : {}) },
    }) as never;

    // ---------- 1. Outbound ----------
    section(t("1. Card points -> OKRW", "1. 카드 포인트 -> OKRW"));
    const [pointsBefore, walletBefore] = [await points(), await wallet()];
    const quoted = await agent.quote(rt.conversionAgentId, { appId: HANBYEOL_ID, amount: OUT_POINTS.toString() });
    if (!quoted.ok) throw new Error(`QUOTE_FAILED: ${quoted.error.code}`);
    const { quoteId } = quoted.task.result as { quoteId: string };
    const quote = rt.getPending(quoteId)!.quote as ConversionQuote;
    say(t("Agent", "에이전트"), t(`requests ${n(quote.amountIn)} points -> ${formatOkrw(quote.amountOutOkrwMinor)}`, `${n(quote.amountIn)} 포인트 -> ${formatOkrw(quote.amountOutOkrwMinor)} 전환 요청`));

    const unapproved = await agent.postEnvelope(convertEnvelope());
    blocked("agent-without-approval", unapproved.ok ? undefined : unapproved.error.code, "approval-required",
      t("Agent tries to convert without approval", "에이전트가 승인 없이 전환 시도"));

    const pending = rt.getPending(quoteId)!;
    const forged = await new ApprovalAuthority().issueOneTimeApproval({ actionType: "payment", action: "value.convert", callerAgentId: rt.personalAgentId, recipient: pending.recipient, payload: pending.consent, ttlSeconds: 60 });
    const selfSigned = await agent.postEnvelope(convertEnvelope(forged));
    blocked("agent-forged-approval", selfSigned.ok ? undefined : selfSigned.error.code, "approval-untrusted-issuer",
      t("Agent signs an approval with its own key", "에이전트가 자기 키로 승인을 위조"));

    const direct = await rt.convertOutbound(quoteId, undefined, { callerAgentId: rt.personalAgentId });
    blocked("agent-bypasses-a2a", direct.ok ? undefined : code(direct.error), "REQUIRE_OWNER_APPROVAL",
      t("Agent skips the agent API and calls the coordinator directly", "에이전트가 API를 우회해 코디네이터를 직접 호출"));

    const untouched = (await points()).available === pointsBefore.available && (await wallet()) === walletBefore;
    done("blocked-moves-nothing", untouched, t("No points or OKRW moved", "포인트와 OKRW 모두 이동 없음"));

    print("");
    const approval = await rt.approveForAgent(quoteId);
    say(t("Owner", "소유자"), t("signs a one-time approval for this exact quote", "이 견적에만 유효한 1회용 승인에 서명"));
    say("", t("(app, amount, rate, recipient and expiry are all bound)", "(앱, 금액, 환율, 수신자, 만료 시각에 모두 바인딩)"));
    const approvedEnvelope = convertEnvelope(approval);
    const converted = await agent.postEnvelope(approvedEnvelope);
    const [pointsAfter, walletAfter] = [await points(), await wallet()];
    done("outbound-converted", converted.ok && pointsBefore.available - pointsAfter.available === OUT_POINTS && walletAfter - walletBefore === OUT_POINTS * OKRW,
      t(`Converted: -${n(OUT_POINTS)} points, +${formatOkrw(walletAfter - walletBefore)}`, `전환 완료: -${n(OUT_POINTS)} 포인트, +${formatOkrw(walletAfter - walletBefore)}`));
    done("outbound-receipt", rt.receipts[0]?.verified === true, t("Signed receipt verified", "서명 영수증 검증됨"));

    // ---------- 2. Inbound ----------
    section(t("2. OKRW -> card points", "2. OKRW -> 카드 포인트"));
    const [inPoints, inWallet, inPool] = [await points(), await wallet(), await appPool()];
    const inbound = await rt.quoteInbound(HANBYEOL_ID, IN_OKRW * OKRW);
    const iq = inbound.quote as InboundQuote;
    say(t("Agent", "에이전트"), t(`requests ${formatOkrw(iq.amountInOkrwMinor)} -> ${n(iq.baseAmountOut)} points + ${n(iq.bonusAmountOut)} bonus`, `${formatOkrw(iq.amountInOkrwMinor)} -> ${n(iq.baseAmountOut)} 포인트 + 보너스 ${n(iq.bonusAmountOut)} 요청`));
    const inUnapproved = await rt.convertInbound(iq.quoteId, undefined, { callerAgentId: rt.personalAgentId });
    blocked("inbound-without-approval", inUnapproved.ok ? undefined : code(inUnapproved.error), "REQUIRE_OWNER_APPROVAL",
      t("Same rule in this direction: no approval, no conversion", "반대 방향도 동일: 승인이 없으면 전환 불가"));
    const inApproval = await rt.approve(iq.quoteId, 120, rt.personalAgentId);
    say(t("Owner", "소유자"), t("approves this quote", "이 견적을 승인"));
    const inConverted = await rt.convertInbound(iq.quoteId, inApproval, { callerAgentId: rt.personalAgentId });
    const [inPointsAfter, inWalletAfter, inPoolAfter] = [await points(), await wallet(), await appPool()];
    done("inbound-converted", inConverted.ok && inConverted.receiptVerified === true && inPointsAfter.available - inPoints.available === iq.baseAmountOut
      && inPointsAfter.bonus - inPoints.bonus === iq.bonusAmountOut && inWallet - inWalletAfter === IN_OKRW * OKRW,
      t(`Converted: -${formatOkrw(inWallet - inWalletAfter)}, +${n(iq.totalAmountOut)} points incl. bonus`, `전환 완료: -${formatOkrw(inWallet - inWalletAfter)}, +${n(iq.totalAmountOut)} 포인트(보너스 포함)`));

    print("");
    print(t("  Why an issuer wants both directions:", "  발행사에 양방향 전환이 유리한 이유:"));
    done("issuer-pool-funded", inPoolAfter - inPool === IN_OKRW * OKRW,
      t(`New money comes in: the issuer's pool gained ${formatOkrw(inPoolAfter - inPool)}`, `신규 자금 유입: 발행사 풀 +${formatOkrw(inPoolAfter - inPool)}`));
    const everything = inPointsAfter.available + inPointsAfter.bonus;
    const drain = await rt.quoteOutbound(HANBYEOL_ID, everything);
    const drained = await rt.convertOutbound(drain.quote.quoteId, await rt.approve(drain.quote.quoteId));
    blocked("bonus-not-convertible", drained.ok ? undefined : code(drained.error), "INSUFFICIENT_BALANCE",
      t("Bonus stays in the app: even the owner cannot cash it out", "보너스는 앱 안에 남음: 소유자도 현금화 불가"));

    // ---------- 3. Protection ----------
    section(t("3. What a compromised agent still cannot do", "3. 에이전트가 탈취되어도 할 수 없는 일"));
    const [safePoints, safeWallet] = [await points(), await wallet()];
    const replay = await agent.postEnvelope(approvedEnvelope);
    blocked("request-replay", replay.ok ? undefined : replay.error.code, "replayed-nonce", t("Resend the approved request", "승인된 요청을 재전송"));
    const next = await rt.quoteOutbound(HANBYEOL_ID, 9_000n);
    const reused = await rt.convertOutbound(next.quote.quoteId, approval);
    blocked("approval-replay", reused.ok ? undefined : code(reused.error), "DENY_APPROVAL_REPLAYED", t("Reuse a spent approval on a new quote", "사용된 승인을 새 견적에 재사용"));
    const small = await rt.quoteOutbound(HANBYEOL_ID, 100n);
    const swapped = await rt.convertOutbound(next.quote.quoteId, await rt.approve(small.quote.quoteId));
    blocked("approval-swap", swapped.ok ? undefined : code(swapped.error), "DENY_APPROVAL_PAYLOAD_MISMATCH", t("Use a 100-point approval for 9,000 points", "100포인트 승인으로 9,000포인트 전환"));
    const over = await agent.quote(rt.conversionAgentId, { appId: HANBYEOL_ID, amount: "50000" });
    blocked("agent-limit", over.ok ? undefined : over.error.code, "spending-limit-exceeded", t("Request 50,000 points, above the agent's 10,000 OKRW limit", "에이전트 한도 10,000 OKRW를 넘는 50,000포인트 요청"));
    const ifc = rt.runIfcFilter();
    const withheld = ifc.redactedItems.map((i) => i.sensitivity).join(", ");
    const leaked = ["seed:", "130/85", "4111"].some((s) => ifc.prompt.includes(s));
    blocked("ifc-secrets", leaked ? undefined : withheld, "secret, health, payment", t("Read private data (IFC filter withholds it from the model)", "민감 정보 열람(IFC 필터가 모델 전달을 차단)"));
    done("attacks-move-nothing", (await points()).available === safePoints.available && (await wallet()) === safeWallet,
      t("Balances unchanged after every attempt", "모든 시도 후에도 잔액 변화 없음"));
  } finally {
    await rt.a2aServer.close();
  }

  print("");
  print(RULE);
  print(`${t("End:", "종료:")} ${await balances()}`);
  const passed = results.filter((r) => r.pass).length;
  const allPassed = passed === results.length;
  print(t(`${passed}/${results.length} checks passed.`, `검증 ${passed}/${results.length}개 통과.`));
  print(`SUMMARY ${JSON.stringify({ allPassed, passed, total: results.length, mode: rt.sim.mode })}`);
  print("");
  print(t("Next: pnpm demo:ui  (web UI)  |  pnpm --filter @mobile-web3/demo demo:x402-anvil", "다음: pnpm demo:ui (웹 UI)  |  pnpm --filter @mobile-web3/demo demo:x402-anvil"));
  return { results, allPassed };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  Promise.resolve()
    .then(() => runCliDemo(console.log, { lang: resolveLang() }))
    .then(({ allPassed }) => process.exit(allPassed ? 0 : 1))
    .catch((e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    });
}
