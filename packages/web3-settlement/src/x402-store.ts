/**
 * Consumption stores for x402 `transaction-proof`.
 *
 * The spec requires a restart-durable store with an atomic insert that fails if the key exists.
 * `SqliteConsumptionStore` (node:sqlite, PRIMARY KEY + INSERT ... ON CONFLICT DO NOTHING) is the
 * compliant default. `InMemoryConsumptionStore` is NOT spec-compliant (forgets keys on restart) and
 * exists only for tests/dev.
 *
 * Retention: keys are never deleted by this implementation, which trivially satisfies
 * "retain until at least blockTime + maxTimeoutSeconds + skew".
 */
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";

export interface ConsumptionRecord {
  /** Unix seconds after which the proof can no longer be presented (informational; keys are kept). */
  presentableUntil?: number;
}

export interface ConsumptionStore {
  /** Atomically inserts `key`; resolves false if it already exists (or the insert lost a race). */
  tryConsume(key: string, record?: ConsumptionRecord): boolean | Promise<boolean>;
  has?(key: string): boolean | Promise<boolean>;
  close?(): void | Promise<void>;
  /** True only for stores that satisfy the spec's restart-durability requirement. */
  readonly durable: boolean;
}

/** Env var that overrides the default durable store path. */
export const X402_CONSUMPTION_DB_ENV = "X402_CONSUMPTION_DB";

/** Default path: $X402_CONSUMPTION_DB, else ~/.mobile-web3/x402-consumption.sqlite (outside the repo). */
export function defaultConsumptionDbPath(): string {
  return process.env[X402_CONSUMPTION_DB_ENV] || join(homedir(), ".mobile-web3", "x402-consumption.sqlite");
}

/**
 * Restart-durable store on SQLite. The file is opened lazily on first use, so constructing a
 * facilitator that never settles does not create a file. Shared safely by several processes on the
 * same host (SQLite file locking); NOT a multi-host shared store.
 */
export class SqliteConsumptionStore implements ConsumptionStore {
  readonly durable = true;
  readonly path: string;
  private db?: DatabaseSync;
  constructor(path: string = defaultConsumptionDbPath()) { this.path = path; }

  private open(): DatabaseSync {
    if (this.db) return this.db;
    if (this.path !== ":memory:") mkdirSync(dirname(this.path), { recursive: true });
    const db = new DatabaseSync(this.path);
    db.exec("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA busy_timeout=5000;");
    db.exec("CREATE TABLE IF NOT EXISTS x402_consumed (key TEXT PRIMARY KEY NOT NULL, consumed_at INTEGER NOT NULL, presentable_until INTEGER)");
    this.db = db;
    return db;
  }

  tryConsume(key: string, record: ConsumptionRecord = {}): boolean {
    const r = this.open()
      .prepare("INSERT INTO x402_consumed (key, consumed_at, presentable_until) VALUES (?, ?, ?) ON CONFLICT(key) DO NOTHING")
      .run(key, Math.floor(Date.now() / 1000), record.presentableUntil ?? null);
    return Number(r.changes) === 1;
  }

  has(key: string): boolean {
    return this.open().prepare("SELECT 1 FROM x402_consumed WHERE key = ?").get(key) !== undefined;
  }

  close(): void { this.db?.close(); this.db = undefined; }
}

/** NON-COMPLIANT (not restart-durable). Tests / local dev only. */
export class InMemoryConsumptionStore implements ConsumptionStore {
  readonly durable = false;
  private readonly used = new Set<string>();
  tryConsume(key: string): boolean { if (this.used.has(key)) return false; this.used.add(key); return true; }
  has(key: string): boolean { return this.used.has(key); }
}
