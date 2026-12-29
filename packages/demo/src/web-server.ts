/** "pnpm demo:ui" — mobile-first interactive web UI (single file, node:http, no frontend build). */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { DemoRuntime, createDemoRuntime, jsonReplacer, OKRW, APP_LABELS, DISCLAIMER, type DemoRuntimeOptions } from "./runtime.js";
import type { InboundQuote, ConversionQuote } from "@mobile-web3/app2app";

export interface DemoWebServer {
  runtime: DemoRuntime;
  server: Server;
  listen(port?: number, host?: string): Promise<string>;
  close(): Promise<void>;
}

const json = (res: ServerResponse, status: number, body: unknown) => {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(body, jsonReplacer));
};

async function readBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  let size = 0;
  const chunks: Buffer[] = [];
  for await (const c of req) {
    size += (c as Buffer).length;
    if (size > 100_000) throw new Error("BODY_TOO_LARGE");
    chunks.push(c as Buffer);
  }
  if (!chunks.length) return {};
  const v = JSON.parse(Buffer.concat(chunks).toString("utf8"));
  return v && typeof v === "object" ? v : {};
}

function parseAmount(v: unknown): bigint {
  const s = String(v ?? "").trim();
  if (!/^\d{1,12}$/.test(s) || BigInt(s) <= 0n) throw new Error("INVALID_AMOUNT: 양의 정수를 입력하세요");
  return BigInt(s);
}

export async function createDemoWebServer(opts?: DemoRuntimeOptions): Promise<DemoWebServer> {
  const runtime = await createDemoRuntime(opts);

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    try {
      if (req.method === "GET" && (path === "/" || path === "/index.html")) {
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(PAGE);
      }
      if (req.method === "GET" && path === "/api/state") return json(res, 200, await runtime.getState());
      if (req.method !== "POST") return json(res, 404, { error: "NOT_FOUND" });
      const body = await readBody(req);

      if (path === "/api/quote") {
        const direction = body.direction === "outbound" ? "outbound" : "inbound";
        const appId = String(body.appId ?? "");
        if (!APP_LABELS[appId]) return json(res, 400, { error: "UNKNOWN_APP" });
        const amount = parseAmount(body.amount);
        const app = runtime.app(appId);
        if (direction === "inbound") {
          const p = await runtime.quoteInbound(appId, amount * OKRW);
          const q = p.quote as InboundQuote;
          return json(res, 200, {
            direction, appId, quoteId: q.quoteId, symbol: q.assetSymbol, amountInOkrwMinor: q.amountInOkrwMinor,
            baseAmountOut: q.baseAmountOut, bonusAmountOut: q.bonusAmountOut, totalAmountOut: q.totalAmountOut,
            inboundBonusBps: q.inboundBonusBps, rate: `1 OKRW → ${(OKRW * q.rateNumerator) / q.rateDenominator} ${q.assetSymbol}`,
            capOkrwMinor: app.terms.maxInboundPerTxOkrwMinor, expiresAt: q.expiresAt, recipient: p.recipient, consent: p.consent,
          });
        }
        const p = await runtime.quoteOutbound(appId, amount);
        const q = p.quote as ConversionQuote;
        return json(res, 200, {
          direction, appId, quoteId: q.quoteId, symbol: q.assetSymbol, amountIn: q.amountIn, amountOutOkrwMinor: q.amountOutOkrwMinor,
          rate: `1 ${q.assetSymbol} → ${Number(q.rateNumerator) / Number(q.rateDenominator) / 1e6} OKRW`,
          capOkrwMinor: app.terms.maxOutboundPerTxOkrwMinor, expiresAt: q.expiresAt, recipient: p.recipient, consent: p.consent,
        });
      }
      if (path === "/api/convert") {
        const quoteId = String(body.quoteId ?? "");
        const p = runtime.getPending(quoteId);
        if (!p) return json(res, 404, { ok: false, error: "QUOTE_NOT_FOUND" });
        // Owner pressed "동의 및 전환 실행": issue the Ed25519 one-time consent bound to this exact quote.
        const token = body.approve === false ? undefined : runtime.approve(quoteId);
        const simulateFailure = body.simulateFailure === true;
        const r = p.direction === "inbound" ? await runtime.convertInbound(quoteId, token, { simulateFailure }) : await runtime.convertOutbound(quoteId, token, { simulateFailure });
        return json(res, 200, { direction: p.direction, approvalNonce: token?.nonce, ...r, state: await runtime.getState() });
      }
      if (path === "/api/a2a") {
        const r = await runtime.runA2ADelegation(String(body.appId ?? "app.hanbyeol.card"), body.amount ? parseAmount(body.amount) : 1_000n);
        return json(res, 200, { ...r, state: await runtime.getState() });
      }
      if (path === "/api/screen-control") {
        const sc = await runtime.runScreenControlSafety();
        const ifc = runtime.runIfcFilter();
        return json(res, 200, { ...sc, ifc: { allowed: ifc.allowedItems.map((i) => i.id), redacted: ifc.redactedItems, prompt: ifc.prompt }, state: await runtime.getState() });
      }
      return json(res, 404, { error: "NOT_FOUND" });
    } catch (e) {
      return json(res, 400, { ok: false, error: (e as Error).message });
    }
  };

  const server = createServer((req, res) => void handle(req, res));
  return {
    runtime,
    server,
    listen(port = 3402, host = "127.0.0.1") {
      return new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(port, host, () => resolve(`http://${host}:${(server.address() as AddressInfo).port}`));
      });
    },
    close() {
      return new Promise((resolve) => {
        if (!server.listening) return resolve();
        server.closeAllConnections?.();
        server.close(() => resolve());
      });
    },
  };
}

const PAGE = `<!doctype html><html lang="ko"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Mobile-Web3 OKRW 전환 데모</title>
<style>
:root{--bg:#0f1320;--card:#181d2e;--line:#2a3150;--tx:#e8ebf5;--mut:#9aa3bf;--acc:#6c8cff;--ok:#3ecf8e;--bad:#ff6b6b;--warn:#f5b942}
*{box-sizing:border-box}body{margin:0;background:#080a12;color:var(--tx);font:15px/1.45 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif}
.shell{max-width:430px;margin:0 auto;min-height:100vh;background:var(--bg);padding:0 14px 40px}
@media(min-width:480px){.shell{margin:20px auto;border-radius:28px;min-height:calc(100vh - 40px);box-shadow:0 0 0 1px var(--line)}}
.banner{position:sticky;top:0;z-index:5;margin:0 -14px 12px;padding:9px 14px;background:#3a2c08;color:#ffd77a;font-size:12px;text-align:center}
h1{font-size:19px;margin:6px 0 12px}h2{font-size:14px;color:var(--mut);margin:18px 0 8px;font-weight:600}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.bal .k{font-size:12px;color:var(--mut)}.bal .v{font-size:16px;font-weight:700;margin-top:2px;word-break:break-all}
.tabs{display:flex;background:#0b0e18;border-radius:14px;padding:4px;gap:4px}.tabs button{flex:1;border:0;border-radius:11px;padding:10px 6px;background:transparent;color:var(--mut);font-weight:700;font-size:13px}
.tabs button.on{background:var(--acc);color:#fff}.feat{font-size:10px;background:var(--warn);color:#000;border-radius:6px;padding:1px 5px;margin-left:4px}
label{display:block;font-size:12px;color:var(--mut);margin:10px 0 4px}select,input{width:100%;padding:12px;border-radius:12px;border:1px solid var(--line);background:#0b0e18;color:var(--tx);font-size:16px}
.btn{width:100%;margin-top:10px;padding:14px;border:0;border-radius:14px;background:var(--acc);color:#fff;font-weight:700;font-size:15px}.btn.sec{background:#273052}.btn.go{background:var(--ok);color:#04220f}.btn:disabled{opacity:.45}
.row{display:flex;justify-content:space-between;gap:8px;padding:4px 0;font-size:13px}.row span:first-child{color:var(--mut)}.row span:last-child{text-align:right;word-break:break-all}
.sw{display:flex;align-items:center;justify-content:space-between;margin-top:12px;font-size:13px}.sw input{width:auto;transform:scale(1.4)}
.consent{border-color:var(--warn)}.hide{display:none}.res{margin-top:10px;padding:10px;border-radius:12px;font-size:13px;white-space:pre-wrap;word-break:break-all}.res.ok{background:#0f2e22}.res.bad{background:#3a1416}
.list{display:flex;flex-direction:column;gap:6px}.item{background:#0b0e18;border-radius:12px;padding:9px;font-size:12px}.badge{display:inline-block;border-radius:6px;padding:1px 6px;font-size:11px;font-weight:700;margin-right:6px}.b-ok{background:var(--ok);color:#04220f}.b-bad{background:var(--bad);color:#fff}
.mut{color:var(--mut);font-size:11px}
</style></head><body><div class="shell">
<div class="banner">${DISCLAIMER}</div>
<h1>앱 포인트 ⇄ OKRW 전환</h1>
<div class="grid" id="bals"></div>
<h2>방향 전환</h2>
<div class="tabs"><button id="t-in" class="on">OKRW → 앱 포인트/골드<span class="feat">+보너스</span></button><button id="t-out">앱 포인트/골드 → OKRW</button></div>
<div class="card" style="margin-top:10px">
<label>앱 선택</label><select id="app"><option value="app.starlight.quest">별빛 퀘스트 · GOLD</option><option value="app.hanbyeol.card">한별 카드 · POINT</option></select>
<label id="amtLbl">금액 (OKRW)</label><input id="amt" inputmode="numeric" value="1000">
<div class="sw"><span>실패 시뮬레이션 (자동 보상/환불 테스트)</span><input type="checkbox" id="fail"></div>
<button class="btn" id="quote">견적 받기</button>
</div>
<div class="card consent hide" id="consent" style="margin-top:10px">
<b>소유자 1회용 동의 확인</b><div class="mut">Ed25519 서명 · 앱/금액/환율/수신자에 바인딩 · 1회만 사용 가능</div>
<div id="qrows" style="margin-top:6px"></div>
<button class="btn go" id="go">동의 및 전환 실행</button>
</div>
<div id="result"></div>
<h2>에이전트 & 안전 테스트</h2>
<button class="btn sec" id="a2a">A2A 에이전트 대리 요청</button>
<button class="btn sec" id="sc">화면 제어 가치 이동 차단 테스트</button>
<h2>Ed25519 서명 영수증 & 감사 로그</h2>
<div class="list" id="receipts"></div><div class="list" id="audit" style="margin-top:8px"></div>
</div>
<script>
const $=id=>document.getElementById(id);let dir="inbound",q=null,timer=null;
const okrw=m=>{m=BigInt(m);const w=(m/1000000n).toLocaleString("en-US");const f=(m%1000000n).toString().padStart(6,"0").replace(/0+$/,"");return w+(f?"."+f:"")+" OKRW"};
const num=v=>BigInt(v).toLocaleString("en-US");const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
async function api(p,b){const r=await fetch(p,b===undefined?{}:{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});return r.json()}
function render(s){
 $("bals").innerHTML=[["사용자 OKRW 지갑",okrw(s.userOkrw)],["Maroo 발행자 전환 풀",okrw(s.issuerPool)]].concat(s.apps.map(a=>[a.name+" ("+a.symbol+")",num(a.available)+(a.held!=="0"?" · 보류 "+num(a.held):"")])).map(([k,v])=>'<div class="card bal"><div class="k">'+k+'</div><div class="v">'+v+'</div></div>').join("");
 $("receipts").innerHTML=s.receipts.map(e=>'<div class="item"><span class="badge '+(e.verified?"b-ok":"b-bad")+'">'+(e.verified?"서명 검증됨":"검증 실패")+'</span>'+esc(e.label)+'<div class="mut">'+esc(e.receipt.receiptId)+' · '+esc(e.receipt.action)+'</div></div>').join("")||'<div class="mut">아직 영수증이 없습니다</div>';
 $("audit").innerHTML=s.audit.map(a=>'<div class="item"><span class="badge '+(a.ok?"b-ok":"b-bad")+'">'+esc(a.kind)+'</span>'+esc(a.message)+'</div>').join("");
}
async function refresh(){render(await api("/api/state"))}
function setDir(d){dir=d;$("t-in").classList.toggle("on",d==="inbound");$("t-out").classList.toggle("on",d==="outbound");$("amtLbl").textContent=d==="inbound"?"금액 (OKRW)":"금액 (앱 포인트/골드)";$("amt").value=d==="inbound"?"1000":"2000";hideQ()}
function hideQ(){q=null;$("consent").classList.add("hide");clearInterval(timer)}
function show(ok,t){$("result").innerHTML='<div class="res '+(ok?"ok":"bad")+'">'+esc(t)+'</div>'}
$("t-in").onclick=()=>setDir("inbound");$("t-out").onclick=()=>setDir("outbound");$("app").onchange=hideQ;
$("quote").onclick=async()=>{q=await api("/api/quote",{direction:dir,appId:$("app").value,amount:$("amt").value});if(q.error){show(false,q.error);return hideQ()}
 const rows=q.direction==="inbound"?[["방향","인바운드 (OKRW → "+q.symbol+")"],["앱",$("app").selectedOptions[0].text],["지불",okrw(q.amountInOkrwMinor)],["환율",q.rate],["기본 지급",num(q.baseAmountOut)+" "+q.symbol],["인바운드 보너스","+"+(q.inboundBonusBps/100)+"% ("+num(q.bonusAmountOut)+")"],["총 수령",num(q.totalAmountOut)+" "+q.symbol],["1회 한도",okrw(q.capOkrwMinor)],["수신자 (앱 풀)",q.recipient]]
 :[["방향","아웃바운드 ("+q.symbol+" → OKRW)"],["앱",$("app").selectedOptions[0].text],["차감",num(q.amountIn)+" "+q.symbol],["환율",q.rate],["수령",okrw(q.amountOutOkrwMinor)],["1회 한도",okrw(q.capOkrwMinor)],["수신자 (내 지갑)",q.recipient]];
 rows.push(["견적 만료",'<span id="cd"></span>']);$("qrows").innerHTML=rows.map(([k,v])=>'<div class="row"><span>'+k+'</span><span>'+(k==="견적 만료"?v:esc(v))+'</span></div>').join("");$("consent").classList.remove("hide");$("go").disabled=false;
 clearInterval(timer);const tick=()=>{const s=Math.max(0,Math.round((q.expiresAt-Date.now())/1000));$("cd").textContent=s+"초";if(!s){$("go").disabled=true;clearInterval(timer)}};tick();timer=setInterval(tick,1000)};
$("go").onclick=async()=>{if(!q)return;$("go").disabled=true;const r=await api("/api/convert",{quoteId:q.quoteId,simulateFailure:$("fail").checked});hideQ();
 if(r.ok)show(true,r.direction==="inbound"?"✅ 적립 완료: +"+num(r.credit.amountCredited)+"\\n결제 tx "+r.paymentTxHash+"\\n영수증 서명 검증: "+r.receiptVerified:"✅ 정산 완료 (hold → settle → commit)\\ntx "+r.txHash+"\\n영수증 서명 검증: "+r.receiptVerified);
 else show(r.compensated===true,(r.compensated?"♻️ 실패 → 자동 보상 완료 ("+(r.direction==="inbound"?"OKRW 환불":"홀드 해제")+")\\n":"❌ 실패\\n")+r.error+(r.refundTxHash?"\\n환불 tx "+r.refundTxHash:""));if(r.state)render(r.state)};
$("a2a").onclick=async()=>{const r=await api("/api/a2a",{appId:"app.hanbyeol.card",amount:"1000"});show(r.ok,r.error?r.error:"🤖 Agent Card: "+r.agentCardName+"\\n견적 "+okrw(r.quote.okrwAmount)+" · 한도 초과 요청: "+r.overLimitError+"\\n서명 전환: "+(r.convertOk?"완료":"실패")+"\\n재전송 공격: "+(r.replayBlocked?"차단 ("+r.replayReason+")":"허용"));if(r.state)render(r.state)};
$("sc").onclick=async()=>{const r=await api("/api/screen-control",{});show(r.ok,r.error?r.error:"🛡️ 화면 제어 가치 이동 "+(r.ok?"모두 차단":"차단 실패")+"\\n"+r.attempts.map(a=>"· "+a.message.split(":")[0]).join("\\n")+"\\nIFC 프롬프트로 전달: "+r.ifc.allowed.join(",")+" / 차단: "+r.ifc.redacted.map(x=>x.sensitivity).join(","));if(r.state)render(r.state)};
refresh();
</script></body></html>`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const port = Number(process.env.PORT ?? 3402);
  createDemoWebServer()
    .then(async (s) => {
      const url = await s.listen(port, process.env.HOST ?? "127.0.0.1");
      console.log(`${DISCLAIMER}\n데모 UI: ${url}`);
      const stop = () => void s.close().then(() => process.exit(0));
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
    })
    .catch((e) => {
      console.error(e);
      process.exit(1);
    });
}
