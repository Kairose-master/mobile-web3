import { describe, it, expect } from "vitest";
import { InMemoryValueApp, ONE_OKRW_WEI, OKRW_DECIMALS, createHanbyeolCardApp, createStarlightQuestApp, validateConversionTerms, type AppConversionTerms } from "../index.js";

const OKRW = ONE_OKRW_WEI;
const TX = "0x" + "aa".repeat(32);

/** Deterministic mulberry32 PRNG. */
function prng(seed: number) {
  return () => {
    seed |= 0; seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let seq = 0;
async function inbound(app: InMemoryValueApp, user: string, okrw: bigint) {
  const q = await app.getInboundQuote({ userId: user, amountInOkrwMinor: okrw });
  await app.credit({ quoteId: q.quoteId, paymentTxHash: TX, idempotencyKey: `in-${seq++}` });
}
/** Converts ALL convertible balance back out; returns OKRW received. */
async function outboundAll(app: InMemoryValueApp, user: string): Promise<bigint> {
  const { available } = await app.getBalance(user);
  if (available === 0n) return 0n;
  const q = await app.getQuote({ userId: user, amountIn: available });
  const h = await app.hold({ quoteId: q.quoteId, idempotencyKey: `h-${seq++}` });
  await app.commit({ holdId: h.holdId, settlementTxHash: TX, idempotencyKey: `c-${seq++}` });
  return q.amountOutOkrwMinor;
}

describe("arbitrage prevention", () => {
  it("exports 18-decimal OKRW constants", () => {
    expect(OKRW_DECIMALS).toBe(18);
    expect(ONE_OKRW_WEI).toBe(10n ** 18n);
    expect(createStarlightQuestApp().manifest.okrwDecimals).toBe(18);
  });

  it("property: 240 random single-app and cross-app round trips never gain OKRW or drain the pool", async () => {
    const rnd = prng(0xc0ffee);
    for (let i = 0; i < 240; i++) {
      const gold = createStarlightQuestApp();
      const card = createHanbyeolCardApp();
      const user = `u-${i}`;
      const initialOkrw = BigInt(1 + Math.floor(rnd() * 10_000)) * OKRW + BigInt(Math.floor(rnd() * 1e9));
      const initialPool = 1_000_000n * OKRW;
      let wallet = initialOkrw;
      let pool = initialPool;
      const loops = 1 + Math.floor(rnd() * 5);
      for (let l = 0; l < loops; l++) {
        const order = i % 2 === 0 ? [gold] : rnd() < 0.5 ? [gold, card] : [card, gold];
        for (const app of order) {
          if (wallet <= 0n) break;
          const frac = BigInt(1 + Math.floor(rnd() * 100));
          let amt = (wallet * frac) / 100n;
          if (amt > app.terms.maxInboundPerTxOkrwMinor) amt = app.terms.maxInboundPerTxOkrwMinor;
          if ((amt * app.terms.inboundRateNumerator) / app.terms.inboundRateDenominator === 0n) continue;
          await inbound(app, user, amt);
          wallet -= amt; pool += amt;
          let out = 0n;
          while ((await app.getBalance(user)).available > 0n) {
            const avail = (await app.getBalance(user)).available;
            const maxIn = (app.terms.maxOutboundPerTxOkrwMinor * app.terms.outboundRateDenominator) / app.terms.outboundRateNumerator;
            if (avail > maxIn) throw new Error("test amounts exceed outbound cap");
            out += await outboundAll(app, user);
          }
          wallet += out; pool -= out;
          expect(pool).toBeGreaterThanOrEqual(initialPool);
        }
      }
      expect(wallet).toBeLessThanOrEqual(initialOkrw);
      expect(pool).toBeGreaterThanOrEqual(initialPool);
      expect(pool + wallet).toBe(initialPool + initialOkrw);
    }
  });

  it("bonus balance is non-convertible", async () => {
    const gold = createStarlightQuestApp();
    await inbound(gold, "b", 10n * OKRW);
    expect(await gold.getBalance("b")).toMatchObject({ available: 1_000n, bonus: 100n, held: 0n });
    const q = await gold.getQuote({ userId: "b", amountIn: 1_100n });
    await expect(gold.hold({ quoteId: q.quoteId, idempotencyKey: "b1" })).rejects.toThrow("INSUFFICIENT_BALANCE");
    expect(await outboundAll(gold, "b")).toBe(10n * OKRW);
    expect(await gold.getBalance("b")).toMatchObject({ available: 0n, bonus: 100n });
  });

  it("spendInApp draws bonus first, then available", async () => {
    const gold = createStarlightQuestApp();
    await inbound(gold, "s", 10n * OKRW); // 1000 available + 100 bonus
    const a = await gold.spendInApp({ userId: "s", amount: 60n });
    expect(a).toMatchObject({ spentFromBonus: 60n, spentFromAvailable: 0n });
    const b = await gold.spendInApp({ userId: "s", amount: 100n });
    expect(b).toMatchObject({ spentFromBonus: 40n, spentFromAvailable: 60n });
    expect(b.balance).toMatchObject({ available: 940n, bonus: 0n });
    await expect(gold.spendInApp({ userId: "s", amount: 941n })).rejects.toThrow("INSUFFICIENT_BALANCE");
    expect(await gold.getBalance("s")).toMatchObject({ available: 940n, bonus: 0n });
  });

  it("rejects arbitrage and invalid rate configs", () => {
    const base: AppConversionTerms = { ...createStarlightQuestApp().terms };
    expect(() => validateConversionTerms(base)).not.toThrow();
    expect(() => validateConversionTerms({ ...base, inboundRateNumerator: 101n })).toThrow("ARBITRAGE_RATE_CONFIG_REJECTED");
    expect(() => validateConversionTerms({ ...base, outboundRateDenominator: 99n })).toThrow("ARBITRAGE_RATE_CONFIG_REJECTED");
    expect(() => validateConversionTerms({ ...base, inboundRateDenominator: 0n })).toThrow();
    expect(() => validateConversionTerms({ ...base, outboundRateNumerator: -1n })).toThrow();
    expect(() => validateConversionTerms({ ...base, inboundBonusBps: 5001 })).toThrow();
    expect(() => validateConversionTerms({ ...base, inboundBonusBps: 1.5 })).toThrow();
    expect(() => new InMemoryValueApp({ appId: "x", displayName: "x", assetSymbol: "X", initialBalances: {}, terms: { ...base, inboundRateNumerator: 200n } })).toThrow("ARBITRAGE_RATE_CONFIG_REJECTED");
  });
});
