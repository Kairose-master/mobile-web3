/**
 * Reusable behavior checks for any `PartnerValueApp`.
 *
 * Every check builds a fresh app through `createApp`, so checks never affect each other. The checks move balances:
 * run them against a test instance, never against production accounts.
 */
import assert from "node:assert/strict";
import { validateConversionTerms } from "../../packages/app2app/dist/index.js";
import type { PartnerValueApp, ValueBalance } from "../../packages/app2app/dist/index.js";

export interface ConformanceOptions {
  /** Returns a new, isolated app in which `fundedUserId` holds at least twice `amountIn`. */
  createApp: () => PartnerValueApp | Promise<PartnerValueApp>;
  fundedUserId: string;
  /** A user with no balance. Defaults to "conformance-empty-user". */
  emptyUserId?: string;
  /** Points per outbound conversion, within the app's cap. */
  amountIn: bigint;
  /** OKRW wei per inbound conversion. The points it buys must also fit the outbound cap. */
  amountInOkrwMinor: bigint;
}

export interface ConformanceCheck {
  name: string;
  passed: boolean;
  error?: string;
}

export interface ConformanceReport {
  appId: string;
  passed: boolean;
  checks: ConformanceCheck[];
}

const TX_HASH = `0x${"ab".repeat(32)}`;

export async function checkPartnerValueApp(options: ConformanceOptions): Promise<ConformanceReport> {
  const { createApp, fundedUserId: user, emptyUserId: emptyUser = "conformance-empty-user", amountIn, amountInOkrwMinor } = options;
  const checks: ConformanceCheck[] = [];
  let appId = "unknown";

  const check = async (name: string, run: (app: PartnerValueApp) => Promise<void>) => {
    try {
      const app = await createApp();
      appId = app.manifest.appId;
      await run(app);
      checks.push({ name, passed: true });
    } catch (error) {
      checks.push({ name, passed: false, error: error instanceof Error ? error.message : String(error) });
    }
  };

  await check("manifest, terms and quote lookups are usable by the coordinator", async (app) => {
    assert.equal(app.manifest.fictional, true, "manifest.fictional must be true in this prototype");
    validateConversionTerms(app.terms);
    assert.ok(app.getQuoteById, "getQuoteById is required by ConversionCoordinator");
    assert.ok(app.getInboundQuoteById, "getInboundQuoteById is required by ConversionCoordinator");
  });

  await check("outbound quotes follow the terms, can be looked up, and move nothing", async (app) => {
    const { outboundRateNumerator: num, outboundRateDenominator: den, maxOutboundPerTxOkrwMinor: cap } = app.terms;
    const before = await app.getBalance(user);
    const quote = await app.getQuote({ userId: user, amountIn });
    assert.equal(quote.amountIn, amountIn);
    assert.equal(quote.amountOutOkrwMinor, (amountIn * num) / den, "amountOutOkrwMinor must match the published rate");
    assert.ok(quote.expiresAt > quote.issuedAt, "quotes must expire after they are issued");
    assert.deepEqual(await app.getQuoteById?.(quote.quoteId), quote);
    await refuses("zero amount", () => app.getQuote({ userId: user, amountIn: 0n }));
    await refuses("negative amount", () => app.getQuote({ userId: user, amountIn: -1n }));
    const overCap = ((cap + 1n) * den + num - 1n) / num; // Smallest input whose output exceeds the cap.
    await refuses("amount over the outbound cap", () => app.getQuote({ userId: user, amountIn: overCap }));
    await expectBalance(app, user, before);
  });

  await check("inbound quotes follow the terms, can be looked up, and move nothing", async (app) => {
    const { inboundRateNumerator: num, inboundRateDenominator: den, inboundBonusBps, maxInboundPerTxOkrwMinor: cap, appPoolAddress } = app.terms;
    const before = await app.getBalance(user);
    const quote = await app.getInboundQuote({ userId: user, amountInOkrwMinor });
    const base = (amountInOkrwMinor * num) / den;
    const bonus = (base * BigInt(inboundBonusBps)) / 10_000n;
    assert.equal(quote.amountInOkrwMinor, amountInOkrwMinor);
    assert.deepEqual([quote.baseAmountOut, quote.bonusAmountOut, quote.totalAmountOut], [base, bonus, base + bonus]);
    assert.equal(quote.appPoolAddress, appPoolAddress);
    assert.ok(quote.expiresAt > quote.issuedAt, "quotes must expire after they are issued");
    assert.deepEqual(await app.getInboundQuoteById?.(quote.quoteId), quote);
    await refuses("zero amount", () => app.getInboundQuote({ userId: user, amountInOkrwMinor: 0n }));
    await refuses("negative amount", () => app.getInboundQuote({ userId: user, amountInOkrwMinor: -1n }));
    await refuses("amount over the inbound cap", () => app.getInboundQuote({ userId: user, amountInOkrwMinor: cap + 1n }));
    await expectBalance(app, user, before);
  });

  await check("insufficient balance is refused without side effects", async (app) => {
    const before = await app.getBalance(emptyUser);
    assert.equal(before.available, 0n, "emptyUserId must start with no balance");
    // The app may refuse at quote time or at hold time.
    await refuses("debit without funds", async () => {
      const quote = await app.getQuote({ userId: emptyUser, amountIn });
      await app.hold({ quoteId: quote.quoteId, idempotencyKey: "poor" });
    });
    await expectBalance(app, emptyUser, before);
  });

  await check("hold and commit debit exactly once", async (app) => {
    const before = await app.getBalance(user);
    const quote = await app.getQuote({ userId: user, amountIn });
    const request = { quoteId: quote.quoteId, idempotencyKey: "debit" };
    const [hold, duplicate] = await Promise.all([app.hold(request), app.hold(request)]);
    assert.equal(hold.status, "held");
    assert.equal(duplicate.holdId, hold.holdId, "concurrent duplicates must share one hold");
    await expectBalance(app, user, before, { available: -amountIn, held: amountIn });
    await refuses("a second hold on one quote", () => app.hold({ quoteId: quote.quoteId, idempotencyKey: "debit-other" }));
    const otherQuote = await app.getQuote({ userId: user, amountIn });
    await refuses("a hold key reused for another quote", () => app.hold({ quoteId: otherQuote.quoteId, idempotencyKey: "debit" }));

    const commit = { holdId: hold.holdId, settlementTxHash: TX_HASH, idempotencyKey: "debit:commit" };
    assert.equal((await app.commit(commit)).status, "committed");
    assert.equal((await app.commit(commit)).status, "committed", "commit must be replayable");
    await refuses("release after commit", () => app.release({ holdId: hold.holdId, reason: "late", idempotencyKey: "debit:release" }));
    await expectBalance(app, user, before, { available: -amountIn });
  });

  await check("release refunds a hold exactly once", async (app) => {
    const before = await app.getBalance(user);
    const quote = await app.getQuote({ userId: user, amountIn });
    const hold = await app.hold({ quoteId: quote.quoteId, idempotencyKey: "refund" });
    const release = { holdId: hold.holdId, reason: "settlement failed", idempotencyKey: "refund:release" };
    assert.equal((await app.release(release)).status, "released");
    assert.equal((await app.release(release)).status, "released", "release must be replayable");
    await refuses("commit after release", () => app.commit({ holdId: hold.holdId, settlementTxHash: TX_HASH, idempotencyKey: "refund:commit" }));
    await expectBalance(app, user, before);
  });

  await check("credit adds base and bonus exactly once", async (app) => {
    const before = await app.getBalance(user);
    const quote = await app.getInboundQuote({ userId: user, amountInOkrwMinor });
    const request = { quoteId: quote.quoteId, paymentTxHash: TX_HASH, idempotencyKey: "credit" };
    if (app.getCreditStatus) assert.equal((await app.getCreditStatus("credit")).status, "not_found");
    const [credit, duplicate] = await Promise.all([app.credit(request), app.credit(request)]);
    assert.equal(credit.amountCredited, quote.totalAmountOut);
    assert.equal(duplicate.creditId, credit.creditId, "concurrent duplicates must share one credit");
    await refuses("a second credit for one quote", () => app.credit({ ...request, idempotencyKey: "credit-other" }));
    const otherQuote = await app.getInboundQuote({ userId: user, amountInOkrwMinor });
    await refuses("a credit key reused for another quote", () => app.credit({ ...request, quoteId: otherQuote.quoteId }));
    if (app.getCreditStatus) assert.equal((await app.getCreditStatus("credit")).status, "credited");
    await expectBalance(app, user, before, { available: quote.baseAmountOut, bonus: quote.bonusAmountOut });
  });

  await check("bonus points cannot be converted to OKRW", async (app) => {
    const inbound = await app.getInboundQuote({ userId: emptyUser, amountInOkrwMinor });
    await app.credit({ quoteId: inbound.quoteId, paymentTxHash: TX_HASH, idempotencyKey: "bonus" });
    if (inbound.bonusAmountOut > 0n) {
      await refuses("converting bonus points", async () => {
        const quote = await app.getQuote({ userId: emptyUser, amountIn: inbound.totalAmountOut });
        await app.hold({ quoteId: quote.quoteId, idempotencyKey: "bonus-all" });
      });
    }
    const quote = await app.getQuote({ userId: emptyUser, amountIn: inbound.baseAmountOut });
    assert.equal((await app.hold({ quoteId: quote.quoteId, idempotencyKey: "bonus-base" })).status, "held", "base points must stay convertible");
  });

  await check("expired quotes are refused without side effects", async (app) => {
    const before = await app.getBalance(user);
    const outbound = await app.getQuote({ userId: user, amountIn });
    await refuses("hold on an expired quote", () => app.hold({ quoteId: outbound.quoteId, idempotencyKey: "late-out", now: outbound.expiresAt + 1 }));
    const inbound = await app.getInboundQuote({ userId: user, amountInOkrwMinor });
    await refuses("credit on an expired quote", () => app.credit({ quoteId: inbound.quoteId, paymentTxHash: TX_HASH, idempotencyKey: "late-in", now: inbound.expiresAt + 1 }));
    await expectBalance(app, user, before);
  });

  return { appId, passed: checks.every((c) => c.passed), checks };
}

async function refuses(what: string, action: () => Promise<unknown>): Promise<void> {
  try {
    await action();
  } catch {
    return;
  }
  throw new Error(`expected refusal: ${what}`);
}

async function expectBalance(
  app: PartnerValueApp,
  userId: string,
  before: ValueBalance,
  change: Partial<Record<"available" | "bonus" | "held", bigint>> = {},
): Promise<void> {
  const after = await app.getBalance(userId);
  for (const field of ["available", "bonus", "held"] as const) {
    assert.equal(after[field], before[field] + (change[field] ?? 0n), `unexpected ${field} balance`);
  }
}
