/** "pnpm demo:ui" — mobile-first interactive web UI (single file, node:http, no frontend build). */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { pathToFileURL } from "node:url";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DemoRuntime, createDemoRuntime, jsonReplacer, OKRW, APP_LABELS, DISCLAIMER, formatOkrw, type DemoRuntimeOptions } from "./runtime.js";
import type { InboundQuote, ConversionQuote } from "@mobile-web3/app2app";
import {
  createX402NodeMiddleware, SqliteConsumptionStore, X402NativeFacilitator, X402_CONSUMPTION_DB_ENV, type ConsumptionStore, nativePaymentRequirements, type NativeChainReader, type X402Settler,
} from "@mobile-web3/web3-settlement";
import type { Hex } from "viem";
import { ANVIL_CHAIN_ID, connectAnvil } from "./anvil.js";
import { resolveLang } from "./lang.js";

/** Demo x402 defaults (local Anvil-style chain id, fictional pay-to). */
export const DEMO_X402_CHAIN_ID = ANVIL_CHAIN_ID;
export const DEMO_X402_PAY_TO = "0x000000000000000000000000000000000000dEaD" as Hex;
export const DEMO_X402_PRICE_WEI = 10n ** 15n;

export interface DemoX402Options {
  /** viem PublicClient (or compatible reader) used to build an X402NativeFacilitator. */
  publicClient?: NativeChainReader;
  /** Fully custom facilitator; takes precedence over publicClient. */
  facilitator?: X402Settler;
  chainId?: number;
  payTo?: Hex;
  amountWei?: bigint;
  minConfirmations?: number;
  /** Consumption store for the built-in facilitator. Default: durable SQLite at $X402_CONSUMPTION_DB or <os tmpdir>/mobile-web3-demo-x402-consumption.sqlite (created lazily on the first successful claim). */
  store?: ConsumptionStore;
}

/** Demo default store path: outside the repo, under the OS temp dir (override with $X402_CONSUMPTION_DB). */
export function demoConsumptionDbPath(): string {
  return process.env[X402_CONSUMPTION_DB_ENV] || join(tmpdir(), "mobile-web3-demo-x402-consumption.sqlite");
}

export interface DemoServerOptions { x402?: DemoX402Options }

/** Shown in the 402 challenge (resource.description) when no chain is configured. */
export const X402_CHALLENGE_ONLY_HINT =
  "Demo challenge only: do not pay. No RPC is configured, so every payment proof is rejected. "
  + "To accept local Anvil payments, restart with MOBILE_WEB3_X402_RPC_URL=http://127.0.0.1:8545";

/**
 * Optional Anvil-backed x402 mode: MOBILE_WEB3_X402_RPC_URL, else ANVIL_RPC_URL. Returns undefined when neither is set.
 * Throws if the RPC is unreachable or is not a local Anvil chain (the demo pay-to is a burn address).
 */
export async function x402OptionsFromEnv(env: NodeJS.ProcessEnv = process.env): Promise<(DemoX402Options & { rpcUrl: string }) | undefined> {
  const rpcUrl = env.MOBILE_WEB3_X402_RPC_URL || env.ANVIL_RPC_URL;
  if (!rpcUrl) return undefined;
  const { publicClient } = await connectAnvil(rpcUrl);
  // A restarted Anvil can reproduce earlier transaction hashes (same dev key and nonce), which a shared store would
  // reject as replays. Keying the file by genesis hash keeps one durable store per chain instance.
  const genesis = await publicClient.getBlock({ blockNumber: 0n });
  const path = env[X402_CONSUMPTION_DB_ENV] || join(tmpdir(), `mobile-web3-demo-x402-consumption-${genesis.hash.slice(2, 18)}.sqlite`);
  return { rpcUrl, publicClient, store: new SqliteConsumptionStore(path) };
}

/**
 * Default demo chain reader: knows no transactions, so EVERY proof is rejected
 * (invalid_exact_transaction_proof_transaction_not_found). The default demo only serves the 402 challenge;
 * real settlement needs MOBILE_WEB3_X402_RPC_URL / ANVIL_RPC_URL, or an injected publicClient or facilitator.
 */
export const EMPTY_CHAIN_READER: NativeChainReader = {
  getTransaction: (async () => { throw new Error("transaction_not_found"); }) as unknown as NativeChainReader["getTransaction"],
  getTransactionReceipt: (async () => { throw new Error("transaction_not_found"); }) as unknown as NativeChainReader["getTransactionReceipt"],
  getBlockNumber: (async () => 0n) as unknown as NativeChainReader["getBlockNumber"],
  getBlock: (async () => { throw new Error("block_not_found"); }) as unknown as NativeChainReader["getBlock"],
};

type Lang = "ko" | "en";
const EN: Array<[string, string]> = [
  [DISCLAIMER, "Independent open-source testnet prototype · Maroo local simulation mode · NOT real funds"],
  ["Mobile-Web3 OKRW 전환 데모", "Mobile-Web3 OKRW Conversion Demo"],
  ["앱 포인트 ⇄ OKRW 전환", "App Points ⇄ OKRW Conversion"],
  ["Local Simulation (활성)", "Local Simulation (active)"],
  ["Anvil EVM · 테스트 E2E 검증", "Anvil EVM · test E2E verified"],
  ["Maroo Testnet · 읽기 전용", "Maroo Testnet · read-only"],
  ["<h2>전환 방향</h2>", "<h2>Conversion direction</h2>"],
  ["<b>OKRW → 앱</b><span>기본분 전환 가능 + 보너스(앱 내 전용)</span>", "<b>OKRW → App</b><span>Convertible base + bonus (in-app only)</span>"],
  ["<b>앱 → OKRW</b><span>전환 가능 잔액만 출금</span>", "<b>App → OKRW</b><span>Only convertible balance can be withdrawn</span>"],
  [">앱 선택<", ">Select app<"],
  ["별빛 퀘스트 · GOLD", "Starlight Quest · GOLD"], ["한별 카드 · POINT", "Hanbyeol Card · POINT"],
  ["실패 시뮬레이션 (자동 보상/환불 테스트)", "Simulate failure (auto compensation/refund test)"],
  [">견적 받기<", ">Get quote<"],
  ["소유자 1회용 동의 확인", "Owner one-time consent"],
  ["Ed25519 서명 · 앱/금액/환율/수신자에 바인딩 · 1회만 사용 가능", "Ed25519 signed · bound to app/amount/rate/recipient · single use"],
  [">동의 및 전환 실행<", ">Approve and convert<"],
  ["<h2>앱 내 사용</h2>", "<h2>In-app spend</h2>"],
  ["사용 금액 (선택한 앱 단위)", "Spend amount (selected app units)"],
  [">앱 내에서 사용하기<", ">Spend in app<"],
  ["보너스(앱 내 전용)가 먼저 차감되고, 부족분만 전환 가능 잔액에서 차감됩니다.", "Bonus (in-app only) is spent first; any remainder comes from the convertible balance."],
  ["<h2>에이전트 & 안전 테스트</h2>", "<h2>Agent & safety tests</h2>"],
  ["A2A 에이전트 대리 요청", "A2A agent delegated request"],
  ["화면 제어 가치 이동 차단 테스트", "Screen-control value-transfer block test"],
  ["<h2>Ed25519 서명 영수증</h2>", "<h2>Ed25519 signed receipts</h2>"],
  ["<h2>감사 로그</h2>", "<h2>Audit log</h2>"],
  ["'내 OKRW 지갑'", "'My OKRW wallet'"], ['"내 OKRW 지갑"', '"My OKRW wallet"'], ['"발행자 전환 풀"', '"Issuer conversion pool"'],
  ['"아직 영수증이 없습니다"', '"No receipts yet"'], ["아직 영수증이 없습니다", "No receipts yet"],
  ['"서명 검증됨"', '"signature verified"'], ['"검증 실패"', '"verification failed"'],
  ['"금액 (OKRW)"', '"Amount (OKRW)"'], [">금액 (OKRW)<", ">Amount (OKRW)<"], ['"금액 (전환 가능 앱 포인트/골드)"', '"Amount (convertible app points/gold)"'],
  ["'전환 가능'", "'Convertible'"], ["보너스(앱 내 전용)", "Bonus (in-app only)"], ["전환 가능", "Convertible"],
  ['<html lang="ko">', '<html lang="en">'],
];
export function renderPage(lang: Lang): string {
  const toggle = `<div class="topbar" style="display:flex;justify-content:flex-end;gap:6px;margin-bottom:6px"><a href="?lang=ko" style="color:${"${lang==='ko'?'#fff':'#889'}"};font-size:12px;font-weight:700;text-decoration:none">KO</a><span style="color:#556">|</span><a href="?lang=en" style="color:${"${lang==='en'?'#fff':'#889'}"};font-size:12px;font-weight:700;text-decoration:none">EN</a></div>`;
  let page = PAGE.replace('<div class="shell">', '<div class="shell">' + toggle);
  if (lang === "en") for (const [k, v] of EN) page = page.split(k).join(v);
  return page;
}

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

/** e.g. "100 GOLD → 1 OKRW" or "1 POINT → 1 OKRW". */
function outboundRateLabel(sym: string, num: bigint, den: bigint): string {
  const per = (OKRW * den) / num; // asset units per 1 OKRW
  return per >= 1n ? `${per.toLocaleString("en-US")} ${sym} → 1 OKRW` : `1 ${sym} → ${formatOkrw((num) / den)}`;
}

export async function createDemoWebServer(opts?: DemoRuntimeOptions, serverOpts?: DemoServerOptions): Promise<DemoWebServer> {
  return createDemoServer(await createDemoRuntime(opts), serverOpts);
}

export function createDemoServer(runtime: DemoRuntime, opts: DemoServerOptions = {}): DemoWebServer {
  const x = opts.x402 ?? {};
  const challengeOnly = !x.facilitator && !x.publicClient;
  const facilitator: X402Settler = x.facilitator
    ?? new X402NativeFacilitator({ publicClient: x.publicClient ?? EMPTY_CHAIN_READER, minConfirmations: x.minConfirmations,
      store: x.store ?? new SqliteConsumptionStore(demoConsumptionDbPath()) });
  const requirements: ReturnType<typeof nativePaymentRequirements> = nativePaymentRequirements({
    chainId: x.chainId ?? DEMO_X402_CHAIN_ID, payTo: x.payTo ?? DEMO_X402_PAY_TO, amount: x.amountWei ?? DEMO_X402_PRICE_WEI,
    extra: { paymentFlow: "upfront", bindingMode: "signature" },
  });
  const paid = createX402NodeMiddleware({
    facilitator, requirements,
    resource: (req) => ({ url: `http://${req.headers.host ?? "localhost"}/api/x402/quote`, description: challengeOnly ? X402_CHALLENGE_ONLY_HINT : "Live conversion quote snapshot (fictional partner apps)", mimeType: "application/json" }),
  });
  const quoteHandler = paid(async (_req, res, settlement) => {
    const st = await runtime.getState();
    json(res, 200, { paid: true, payer: settlement.payer, transaction: settlement.transaction, generatedAt: Date.now(),
      apps: Object.entries(APP_LABELS).map(([appId, l]) => ({ appId, name: l.en, symbol: l.symbol })), state: { userOkrw: st.userOkrw, issuerPool: st.issuerPool, apps: st.apps } });
  });

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    const path = (req.url ?? "/").split("?")[0];
    try {
      if (req.method === "GET" && (path === "/" || path === "/index.html")) {
        const lang: Lang = new URL(req.url ?? "/", "http://x").searchParams.get("lang") === "en" ? "en" : "ko";
        res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
        return res.end(renderPage(lang));
      }
      if (req.method === "GET" && path === "/api/x402/quote") return await quoteHandler(req, res);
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
            inboundBonusBps: q.inboundBonusBps, rate: `1 OKRW → ${((OKRW * q.rateNumerator) / q.rateDenominator).toLocaleString("en-US")} ${q.assetSymbol} + ${q.inboundBonusBps / 100}% 보너스`,
            amountInFormatted: formatOkrw(q.amountInOkrwMinor),
            capOkrwMinor: app.terms.maxInboundPerTxOkrwMinor, expiresAt: q.expiresAt, recipient: p.recipient, consent: p.consent,
          });
        }
        const p = await runtime.quoteOutbound(appId, amount);
        const q = p.quote as ConversionQuote;
        return json(res, 200, {
          direction, appId, quoteId: q.quoteId, symbol: q.assetSymbol, amountIn: q.amountIn, amountOutOkrwMinor: q.amountOutOkrwMinor,
          rate: outboundRateLabel(q.assetSymbol, q.rateNumerator, q.rateDenominator),
          amountOutFormatted: formatOkrw(q.amountOutOkrwMinor),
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
      if (path === "/api/spend") {
        const appId = String(body.appId ?? "");
        if (!APP_LABELS[appId]) return json(res, 400, { error: "UNKNOWN_APP" });
        const amount = parseAmount(body.amount);
        const r = await runtime.spendInApp(appId, amount);
        return json(res, 200, { ok: true, appId, amount, spentFromBonus: r.spentFromBonus, spentFromAvailable: r.spentFromAvailable, balance: r.balance, state: await runtime.getState() });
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
:root{--bg:#0f1320;--card:#171c2c;--line:#2a3150;--tx:#eef0f7;--mut:#a3abc6;--acc:#6c8cff;--ok:#3ecf8e;--bad:#ff6b6b;--warn:#f5b942;--bonus:#c792ff}
*{box-sizing:border-box;min-width:0}html,body{overflow-x:hidden}body{margin:0;background:#080a12;color:var(--tx);font:15px/1.45 -apple-system,BlinkMacSystemFont,"Apple SD Gothic Neo","Noto Sans KR",sans-serif;-webkit-text-size-adjust:100%}
.shell{max-width:430px;margin:0 auto;min-height:100vh;background:var(--bg);padding:0 14px 40px}
@media(min-width:480px){.shell{margin:20px auto;border-radius:28px;min-height:calc(100vh - 40px);box-shadow:0 0 0 1px var(--line)}}
.banner{position:sticky;top:0;z-index:5;margin:0 -14px 10px;padding:8px 14px;background:#3a2c08;color:#ffd77a;font-size:12px;text-align:center}
h1{font-size:20px;margin:4px 0 8px}h2{font-size:13px;color:var(--mut);margin:18px 0 8px;font-weight:700;letter-spacing:.02em}
.modes{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:12px}.mode{font-size:11px;font-weight:700;border-radius:999px;padding:4px 9px;border:1px solid var(--line);color:var(--mut)}
.mode.on{background:var(--ok);border-color:var(--ok);color:#04220f}.mode.test{border-color:#4d5a8f;color:#b9c5ff}.mode.ro{border-color:#6b5a2a;color:#f5d27a}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:12px}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.k{font-size:12px;color:var(--mut)}.v{font-size:17px;font-weight:800;margin-top:2px;overflow-wrap:anywhere}
.app{margin-top:8px}.app .hd{display:flex;justify-content:space-between;align-items:baseline;gap:8px}.app .nm{font-weight:800}.app .tot{font-size:12px;color:var(--mut)}
.split{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}.pill{border-radius:12px;padding:8px 10px;background:#0b0e18}.pill .v{font-size:16px}
.pill.conv{border-left:3px solid var(--ok)}.pill.bon{border-left:3px solid var(--bonus)}.tag{display:inline-block;font-size:10px;font-weight:800;border-radius:6px;padding:1px 6px}
.tag.conv{background:var(--ok);color:#04220f}.tag.bon{background:var(--bonus);color:#1d0636}
.dirs{display:grid;grid-template-columns:1fr 1fr;gap:8px}.dir{border:1px solid var(--line);background:#0b0e18;color:var(--tx);border-radius:14px;padding:10px;text-align:left;font:inherit}
.dir b{display:block;font-size:14px}.dir span{display:block;font-size:11px;color:var(--mut);margin-top:3px}.dir.on{border-color:var(--acc);background:#1c2550;box-shadow:0 0 0 1px var(--acc) inset}
label{display:block;font-size:12px;color:var(--mut);margin:10px 0 4px}select,input[type=text]{width:100%;padding:12px;border-radius:12px;border:1px solid var(--line);background:#0b0e18;color:var(--tx);font-size:16px}
.btn{width:100%;margin-top:10px;padding:14px;border:0;border-radius:14px;background:var(--acc);color:#fff;font-weight:800;font-size:15px}.btn.sec{background:#273052}.btn.go{background:var(--ok);color:#04220f}.btn.bon{background:var(--bonus);color:#1d0636}.btn:disabled{opacity:.45}
.row{display:flex;justify-content:space-between;gap:10px;padding:5px 0;font-size:13px;border-bottom:1px dashed #262c45}.row:last-child{border:0}.row span:first-child{color:var(--mut);flex:none}.row span:last-child{text-align:right;overflow-wrap:anywhere}
.sw{display:flex;align-items:center;justify-content:space-between;gap:10px;margin-top:12px;font-size:13px}.sw input{transform:scale(1.4)}
.note{font-size:11px;color:var(--mut);margin-top:6px}.consent{border-color:var(--warn)}.hide{display:none}
.res{margin-top:10px;padding:10px;border-radius:12px;font-size:13px;white-space:pre-wrap;overflow-wrap:anywhere}.res.ok{background:#0f2e22}.res.bad{background:#3a1416}
.list{display:flex;flex-direction:column;gap:6px}.item{background:#0b0e18;border-radius:12px;padding:9px;font-size:12px;overflow-wrap:anywhere}.badge{display:inline-block;border-radius:6px;padding:1px 6px;font-size:11px;font-weight:800;margin-right:6px}.b-ok{background:var(--ok);color:#04220f}.b-bad{background:var(--bad);color:#fff}
.mut{color:var(--mut);font-size:11px}
</style></head><body><div class="shell">
<div class="banner">${DISCLAIMER}</div>
<h1>앱 포인트 ⇄ OKRW 전환</h1>
<div class="modes"><span class="mode on" id="m-mode">● Local Simulation (활성)</span><span class="mode test">Anvil EVM · 테스트 E2E 검증</span><span class="mode ro">Maroo Testnet · 읽기 전용</span></div>
<div class="grid" id="wallet"></div>
<div id="apps"></div>
<h2>전환 방향</h2>
<div class="dirs"><button class="dir on" id="t-in"><b>OKRW → 앱</b><span>기본분 전환 가능 + 보너스(앱 내 전용)</span></button><button class="dir" id="t-out"><b>앱 → OKRW</b><span>전환 가능 잔액만 출금</span></button></div>
<div class="card" style="margin-top:10px">
<label for="app">앱 선택</label><select id="app"><option value="app.starlight.quest">별빛 퀘스트 · GOLD (100 GOLD = 1 OKRW)</option><option value="app.hanbyeol.card">한별 카드 · POINT (1 POINT = 1 OKRW)</option></select>
<label for="amt" id="amtLbl">금액 (OKRW)</label><input type="text" id="amt" inputmode="numeric" value="1000">
<div class="sw"><span>실패 시뮬레이션 (자동 보상/환불 테스트)</span><input type="checkbox" id="fail"></div>
<button class="btn" id="quote">견적 받기</button>
</div>
<div class="card consent hide" id="consent" style="margin-top:10px">
<b>소유자 1회용 동의 확인</b><div class="mut">Ed25519 서명 · 앱/금액/환율/수신자에 바인딩 · 1회만 사용 가능</div>
<div id="qrows" style="margin-top:6px"></div>
<button class="btn go" id="go">동의 및 전환 실행</button>
</div>
<div id="result"></div>
<h2>앱 내 사용</h2>
<div class="card"><label for="spendAmt">사용 금액 (선택한 앱 단위)</label><input type="text" id="spendAmt" inputmode="numeric" value="500">
<button class="btn bon" id="spend">앱 내에서 사용하기</button><div class="note">보너스(앱 내 전용)가 먼저 차감되고, 부족분만 전환 가능 잔액에서 차감됩니다.</div></div>
<h2>에이전트 & 안전 테스트</h2>
<button class="btn sec" id="a2a">A2A 에이전트 대리 요청 (@a2a-js/sdk)</button>
<button class="btn sec" id="sc">화면 제어 가치 이동 차단 테스트</button>
<h2>Ed25519 서명 영수증</h2><div class="list" id="receipts"></div>
<h2>감사 로그</h2><div class="list" id="audit"></div>
</div>
<script>
const $=id=>document.getElementById(id);let dir="inbound",q=null,timer=null;const W=10n**18n;
const okrw=m=>{m=BigInt(m);const n=m<0n;if(n)m=-m;const w=(m/W).toLocaleString("en-US");const f=(m%W).toString().padStart(18,"0").slice(0,6).replace(/0+$/,"");return (n?"-":"")+w+(f?"."+f:"")+" OKRW"};
const num=v=>BigInt(v).toLocaleString("en-US");const esc=s=>String(s).replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
async function api(p,b){const r=await fetch(p,b===undefined?{}:{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)});return r.json()}
function render(s){
 $("m-mode").textContent=s.mode==="maroo-local-simulation"?"● Local Simulation (활성)":"● "+s.mode;
 $("wallet").innerHTML=[["내 OKRW 지갑",okrw(s.userOkrw)],["발행자 전환 풀",okrw(s.issuerPool)]].map(([k,v])=>'<div class="card"><div class="k">'+k+'</div><div class="v">'+v+'</div></div>').join("");
 $("apps").innerHTML=s.apps.map(a=>'<div class="card app"><div class="hd"><span class="nm">'+esc(a.name)+' · '+esc(a.symbol)+'</span><span class="tot">총 '+num(a.totalSpendable)+(a.held!=="0"?' · 보류 '+num(a.held):'')+'</span></div><div class="split"><div class="pill conv"><span class="tag conv">전환 가능</span><div class="v">'+num(a.available)+'</div></div><div class="pill bon"><span class="tag bon">보너스(앱 내 전용)</span><div class="v">'+num(a.bonus)+'</div></div></div></div>').join("");
 $("receipts").innerHTML=s.receipts.map(e=>'<div class="item"><span class="badge '+(e.verified?"b-ok":"b-bad")+'">'+(e.verified?"서명 검증됨":"검증 실패")+'</span>'+esc(e.label)+'<div class="mut">'+esc(e.receipt.receiptId)+' · '+esc(e.receipt.action)+'</div></div>').join("")||'<div class="mut">아직 영수증이 없습니다</div>';
 $("audit").innerHTML=s.audit.map(a=>'<div class="item"><span class="badge '+(a.ok?"b-ok":"b-bad")+'">'+esc(a.kind)+'</span>'+esc(a.message)+'</div>').join("");
}
async function refresh(){render(await api("/api/state"))}
function setDir(d){dir=d;$("t-in").classList.toggle("on",d==="inbound");$("t-out").classList.toggle("on",d==="outbound");$("amtLbl").textContent=d==="inbound"?"금액 (OKRW)":"금액 (전환 가능 앱 포인트/골드)";$("amt").value=d==="inbound"?"1000":"2000";hideQ()}
function hideQ(){q=null;$("consent").classList.add("hide");clearInterval(timer)}
function show(ok,t){$("result").innerHTML='<div class="res '+(ok?"ok":"bad")+'">'+esc(t)+'</div>'}
$("t-in").onclick=()=>setDir("inbound");$("t-out").onclick=()=>setDir("outbound");$("app").onchange=hideQ;
$("quote").onclick=async()=>{q=await api("/api/quote",{direction:dir,appId:$("app").value,amount:$("amt").value});if(q.error){show(false,q.error);return hideQ()}
 const rows=q.direction==="inbound"?[["방향","OKRW → "+q.symbol],["지불",okrw(q.amountInOkrwMinor)],["환율",q.rate],["전환 가능 (기본)",num(q.baseAmountOut)+" "+q.symbol],["보너스(앱 내 전용)","+"+num(q.bonusAmountOut)+" "+q.symbol],["총 수령",num(q.totalAmountOut)+" "+q.symbol],["1회 한도",okrw(q.capOkrwMinor)],["수신자 (앱 풀)",q.recipient]]
 :[["방향",q.symbol+" → OKRW"],["차감 (전환 가능)",num(q.amountIn)+" "+q.symbol],["환율",q.rate],["수령",okrw(q.amountOutOkrwMinor)],["1회 한도",okrw(q.capOkrwMinor)],["수신자 (내 지갑)",q.recipient]];
 rows.push(["견적 만료",'<span id="cd"></span>']);$("qrows").innerHTML=rows.map(([k,v])=>'<div class="row"><span>'+k+'</span><span>'+(k==="견적 만료"?v:esc(v))+'</span></div>').join("");$("consent").classList.remove("hide");$("go").disabled=false;
 clearInterval(timer);const tick=()=>{const s=Math.max(0,Math.round((q.expiresAt-Date.now())/1000));$("cd").textContent=s+"초";if(!s){$("go").disabled=true;clearInterval(timer)}};tick();timer=setInterval(tick,1000)};
$("go").onclick=async()=>{if(!q)return;$("go").disabled=true;const r=await api("/api/convert",{quoteId:q.quoteId,simulateFailure:$("fail").checked});hideQ();
 if(r.ok)show(true,r.direction==="inbound"?"적립 완료: +"+num(r.credit.amountCredited)+" (보너스 포함)\\n결제 tx "+r.paymentTxHash+"\\n영수증 서명 검증: "+r.receiptVerified:"정산 완료 (hold → settle → commit)\\ntx "+r.txHash+"\\n영수증 서명 검증: "+r.receiptVerified);
 else show(r.compensated===true,(r.compensated?"실패 → 자동 보상 완료 ("+(r.direction==="inbound"?"OKRW 환불":"홀드 해제")+")\\n":"실패\\n")+r.error+(r.refundTxHash?"\\n환불 tx "+r.refundTxHash:""));if(r.state)render(r.state)};
$("spend").onclick=async()=>{const r=await api("/api/spend",{appId:$("app").value,amount:$("spendAmt").value});if(!r.ok)return show(false,r.error);show(true,"앱 내 사용 완료\\n보너스에서 차감: "+num(r.spentFromBonus)+"\\n전환 가능 잔액에서 차감: "+num(r.spentFromAvailable));render(r.state)};
$("a2a").onclick=async()=>{const r=await api("/api/a2a",{appId:"app.hanbyeol.card",amount:"1000"});show(r.ok,r.error?r.error:"Agent Card: "+r.agentCardName+"\\n견적 "+okrw(r.quote.okrwAmount)+" · 한도 초과 요청: "+r.overLimitError+"\\n서명 전환: "+(r.convertOk?"완료":"실패")+"\\n재전송 공격: "+(r.replayBlocked?"차단 ("+r.replayReason+")":"허용"));if(r.state)render(r.state)};
$("sc").onclick=async()=>{const r=await api("/api/screen-control",{});show(r.ok,r.error?r.error:"화면 제어 가치 이동 "+(r.ok?"모두 차단":"차단 실패")+"\\n"+r.attempts.map(a=>"· "+a.message.split(":")[0]).join("\\n")+"\\nIFC 전달: "+r.ifc.allowed.join(",")+" / 차단: "+r.ifc.redacted.map(x=>x.sensitivity).join(","));if(r.state)render(r.state)};
refresh();
</script></body></html>`;

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const port = Number(process.env.PORT ?? 3402);
  Promise.resolve()
    .then(async () => {
      const lang = resolveLang();
      const x402 = await x402OptionsFromEnv();
      const s = await createDemoWebServer(undefined, { x402 });
      const url = await s.listen(port, process.env.HOST ?? "127.0.0.1");
      if (lang === "ko") {
        console.log(`${DISCLAIMER}\n데모 UI: ${url}/?lang=ko`);
        console.log(x402 ? `x402: ${x402.rpcUrl} 의 Anvil 결제를 검증합니다 (${url}/api/x402/quote)` : "x402: 402 챌린지만 제공. Anvil 결제를 받으려면 MOBILE_WEB3_X402_RPC_URL을 설정하세요.");
      } else {
        console.log(`Independent open-source prototype. Local simulation, no real funds.\nDemo UI: ${url}/?lang=en`);
        console.log(x402 ? `x402: verifying Anvil payments via ${x402.rpcUrl} (${url}/api/x402/quote)` : "x402: challenge only. Set MOBILE_WEB3_X402_RPC_URL to accept local Anvil payments.");
      }
      const stop = () => void s.close().then(() => { void x402?.store?.close?.(); process.exit(0); });
      process.on("SIGINT", stop);
      process.on("SIGTERM", stop);
    })
    .catch((e) => {
      console.error(e instanceof Error ? e.message : e);
      process.exit(1);
    });
}
