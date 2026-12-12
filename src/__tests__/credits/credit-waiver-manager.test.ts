/**
 * EBATT-897 Sprint 1: the waived branches in `src/lib/credits/manager.ts` record a 0-credit
 * purchase and read no credit row, while the paid path keeps today's SQL and result.
 *
 * The D1 writes run against real `node:sqlite` (the `usage-events.test.ts` adapter); the recorder,
 * scheduler and `resolveTenant` are mocked at their module boundary. Every prepared SQL text is
 * recorded in order so "no credits SELECT" is distinguishable from "no SQL at all".
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

const mocks = vi.hoisted(() => ({
  schedule: vi.fn(),
  record: vi.fn().mockResolvedValue(undefined),
  resolveTenant: vi.fn(),
}));
vi.mock("@/lib/schedule-background", () => ({ scheduleBackground: mocks.schedule }));
vi.mock("@/lib/usage/record", () => ({ recordUsageEvent: mocks.record }));
vi.mock("@/lib/api/tenant", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/tenant")>()),
  resolveTenant: mocks.resolveTenant,
}));

import {
  useCreditForPDF,
  useCreditsForExpertRequest,
  useCreditsForPackage,
} from "@/lib/credits/manager";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (value === undefined ? null : value));

/** Every SQL text the module prepared, in order (reset per case). */
let prepared: string[] = [];

function adapter(handle: SqliteDb): D1Database {
  const prepare = (sql: string): Statement => {
    prepared.push(sql);
    const statement = handle.prepare(sql) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
    };
    let args: unknown[] = [];
    const bound: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return bound;
      },
      all: async () => ({ results: statement.all(...args), success: true, meta: {} }),
      first: async () => statement.all(...args)[0] ?? null,
      run: async () => {
        const info = statement.run(...args);
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(info.changes),
            last_row_id: Number(info.lastInsertRowid),
          },
        };
      },
    };
    return bound;
  };
  return { prepare } as unknown as D1Database;
}

const DDL = `
  CREATE TABLE pdf_downloads (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, calculator_type TEXT NOT NULL,
    pdf_tier TEXT NOT NULL, calculation_hash TEXT NOT NULL, credits_deducted INTEGER DEFAULT 0,
    credit_transaction_id INTEGER, user_agent TEXT, download_ip TEXT,
    tenant_id TEXT NOT NULL DEFAULT 'ebatt'
  );
  CREATE TABLE credits (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, credit_type TEXT NOT NULL,
    credits_granted INTEGER NOT NULL DEFAULT 0, credits_used INTEGER NOT NULL DEFAULT 0,
    credits_remaining INTEGER NOT NULL DEFAULT 0, granted_date TEXT, expiry_date TEXT,
    expires INTEGER DEFAULT 1, updated_at TEXT
  );
  CREATE TABLE package_purchases (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, workflow_id TEXT NOT NULL,
    purchase_type TEXT NOT NULL DEFAULT 'credits', credits_deducted INTEGER NOT NULL DEFAULT 0,
    stripe_session_id TEXT, amount_cents INTEGER,
    purchased_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
`;

let sqlite: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] })
    .all()
    .map((row) => ({ ...row }));

function request(): Request {
  return new Request("https://ra-bs-waive.test/api/credits/use", { method: "POST" });
}

async function settleScheduled(): Promise<void> {
  for (const call of mocks.schedule.mock.calls) await call[0];
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(DDL);
  db = adapter(sqlite);
  prepared = [];
  mocks.schedule.mockClear();
  mocks.record.mockClear();
  mocks.resolveTenant.mockReset();
  mocks.resolveTenant.mockResolvedValue({ id: "ra-bs-waive" });
});

afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
});

const creditsSql = (): string[] =>
  prepared.filter((sql) => /\bFROM credits\b/.test(sql) || /\bUPDATE credits\b/.test(sql));

describe("waived submission PDF", () => {
  it("should read no credit row and record the download at 0 credits", async () => {
    const result = await useCreditForPDF(
      "u_waived",
      "submission",
      "ieee485",
      "hash-12345678",
      request(),
      { DB: db },
      { waived: true },
    );
    await settleScheduled();

    expect(result).toEqual({ success: true, credits_deducted: 0, remaining_balance: Infinity });
    expect(creditsSql()).toEqual([]);
    const downloads = rows("SELECT * FROM pdf_downloads");
    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatchObject({
      user_id: "u_waived",
      pdf_tier: "submission",
      credits_deducted: 0,
      credit_transaction_id: null,
    });
  });

  it("should still schedule the report.submission usage event with the resolved tenant", async () => {
    await useCreditForPDF(
      "u_waived",
      "submission",
      "ieee485",
      "hash-12345678",
      request(),
      { DB: db },
      { waived: true },
    );
    await settleScheduled();

    expect(mocks.record).toHaveBeenCalledTimes(1);
    expect(mocks.record).toHaveBeenCalledWith(
      db,
      expect.objectContaining({
        kind: "report.submission",
        tenantId: "ra-bs-waive",
        userId: "u_waived",
      }),
    );
  });
});

describe("paid submission PDF", () => {
  it("should keep today's refusal and balance SQL when the option is absent or false", async () => {
    const absent = await useCreditForPDF(
      "u_paid",
      "submission",
      "ieee485",
      "hash-12345678",
      request(),
      { DB: db },
    );
    expect(absent.success).toBe(false);
    expect(absent.error).toBe("Insufficient credits");
    const absentSql = [...prepared];
    expect(absentSql).toHaveLength(1);
    expect(absentSql[0]).toMatch(/\bFROM credits\b/);
    expect(absentSql.some((sql) => /INSERT INTO pdf_downloads/.test(sql))).toBe(false);

    prepared = [];
    const explicit = await useCreditForPDF(
      "u_paid",
      "submission",
      "ieee485",
      "hash-12345678",
      request(),
      { DB: db },
      { waived: false },
    );
    expect(explicit.success).toBe(false);
    expect(explicit.error).toBe("Insufficient credits");
    expect(prepared).toHaveLength(1);
    expect(prepared[0]).toMatch(/\bFROM credits\b/);
    expect(prepared.some((sql) => /INSERT INTO pdf_downloads/.test(sql))).toBe(false);
    expect(rows("SELECT * FROM pdf_downloads")).toHaveLength(0);
  });
});

describe("waived legacy package", () => {
  it("should prepare one 0-credit purchase INSERT and read no credit row", async () => {
    const result = await useCreditsForPackage("u_waived", "wf_waived", { DB: db }, { waived: true });

    expect(result).toEqual({ success: true, credits_deducted: 0, remaining_balance: Infinity });
    expect(prepared).toHaveLength(1);
    expect(prepared[0]).toMatch(/INSERT INTO package_purchases/);
    expect(prepared[0]).toMatch(/'credits', 0/);
    expect(creditsSql()).toEqual([]);
    const purchases = rows("SELECT * FROM package_purchases");
    expect(purchases).toHaveLength(1);
    expect(purchases[0]).toMatchObject({
      user_id: "u_waived",
      workflow_id: "wf_waived",
      purchase_type: "credits",
      credits_deducted: 0,
    });
  });
});

describe("expert request price has no waiver input", () => {
  it("should refuse at zero balance with Insufficient credits", async () => {
    const result = await useCreditsForExpertRequest("u_waived", { DB: db });
    expect(result.success).toBe(false);
    expect(result.error).toBe("Insufficient credits");
    expect(creditsSql()).toHaveLength(1);
  });
});
