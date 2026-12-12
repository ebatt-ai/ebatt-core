/**
 * EBATT-883 Sprint 4: the PDF download path writes the request tenant on `pdf_downloads` and
 * schedules a `report.draft` / `report.submission` usage event. The `pdf_downloads`/`credits`
 * writes run against real `node:sqlite`; the recorder and scheduler are mocked at their module
 * boundary (record.test.ts owns the recorder's INSERT contract) and `resolveTenant` is mocked so
 * the suite is deterministic while `DEFAULT_TENANT_ID` stays the shipped value (A4 fallback).
 *
 * A1: the event is scheduled, not awaited, so every case settles the captured promise before it
 * asserts.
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

import { useCreditForPDF } from "@/lib/credits/manager";

type Row = Record<string, unknown>;
type Result = { results: Row[]; success: boolean; meta: Record<string, unknown> };

interface Statement {
  bind(...values: unknown[]): Statement;
  all(): Promise<Result>;
  first(): Promise<Row | null>;
  run(): Promise<Result>;
}

/** `undefined → null`; the D1 bind normalisation the shipped adapter applies. */
const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (value === undefined ? null : value));

/**
 * A D1Database over one `node:sqlite` handle. Unlike the interviews helper it reports the real
 * `last_row_id`, which `useCreditForPDF` needs for its post-insert `credits_deducted` update.
 */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (sql: string): Statement => {
    const statement = handle.prepare(sql) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint; lastInsertRowid: number | bigint };
    };
    let args: unknown[] = [];
    const prepared: Statement = {
      bind: (...values: unknown[]) => {
        args = bindable(values);
        return prepared;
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
    return prepared;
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
`;

let sqlite: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

function request(headers: Record<string, string> = {}): Request {
  return new Request("https://ebatt883.example/api/credits/use", {
    method: "POST",
    headers,
  });
}

/** A1: settle every promise handed to the mocked scheduler before asserting. */
async function settleScheduled(): Promise<void> {
  for (const call of mocks.schedule.mock.calls) await call[0];
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(DDL);
  db = adapter(sqlite);
  mocks.schedule.mockClear();
  mocks.record.mockClear();
  mocks.resolveTenant.mockReset();
  mocks.resolveTenant.mockResolvedValue({ id: "ebatt883-tenant" });
});

afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
});

describe("EBATT-883 Sprint 4 — PDF download usage events", () => {
  it("should bind the request tenant on the pdf_downloads row", async () => {
    await useCreditForPDF("u_downloader", "draft", "ieee485", "hash-12345678", request(), {
      DB: db,
    });
    await settleScheduled();

    const downloads = rows("SELECT * FROM pdf_downloads");
    expect(downloads).toHaveLength(1);
    expect(downloads[0].tenant_id).toBe("ebatt883-tenant");
  });

  it("should schedule one report.draft event with the request tenant", async () => {
    await useCreditForPDF("u_downloader", "draft", "ieee485", "hash-12345678", request(), {
      DB: db,
    });
    await settleScheduled();

    expect(mocks.schedule).toHaveBeenCalledTimes(1);
    expect(mocks.schedule.mock.calls[0][1]).toBe("usage_event_schedule_failed");
    expect(mocks.record).toHaveBeenCalledTimes(1);
    expect(mocks.record).toHaveBeenCalledWith(db, {
      kind: "report.draft",
      tenantId: "ebatt883-tenant",
      userId: "u_downloader",
      synthetic: false,
    });
  });

  it("should schedule one report.submission event after a paid download", async () => {
    sqlite.exec(`
      INSERT INTO credits
        (user_id, credit_type, credits_granted, credits_used, credits_remaining,
         granted_date, expiry_date, expires)
      VALUES ('u_downloader', 'purchased', 5, 0, 5, '2026-01-01', NULL, 0);
    `);

    const result = await useCreditForPDF(
      "u_downloader",
      "submission",
      "ieee485",
      "hash-12345678",
      request(),
      { DB: db },
    );
    expect(result.success).toBe(true);
    await settleScheduled();

    const downloads = rows("SELECT * FROM pdf_downloads");
    expect(downloads).toHaveLength(1);
    expect(downloads[0].tenant_id).toBe("ebatt883-tenant");
    expect(downloads[0].credits_deducted).toBe(1);
    expect(mocks.record).toHaveBeenCalledTimes(1);
    expect(mocks.record).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ kind: "report.submission", tenantId: "ebatt883-tenant" }),
    );
  });

  it("should fall back to the default tenant and log one PII-free line when resolution fails", async () => {
    mocks.resolveTenant.mockRejectedValueOnce(new Error("lookup failed"));
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});

    await useCreditForPDF("u_downloader", "draft", "ieee485", "hash-12345678", request(), {
      DB: db,
    });
    await settleScheduled();

    const downloads = rows("SELECT * FROM pdf_downloads");
    expect(downloads).toHaveLength(1);
    expect(downloads[0].tenant_id).toBe("ebatt");

    expect(logged).toHaveBeenCalledTimes(1);
    const line = String(logged.mock.calls[0][0]);
    const payload = JSON.parse(line) as { event: string; code: string };
    expect(payload.event).toBe("pdf_download_tenant_resolve_failed");
    expect(payload.code).toBe("Error");
    expect(line).not.toContain("u_downloader");
    expect(line).not.toContain("ebatt883-tenant");
    expect(line).not.toContain("@");
  });

  it("should mark a synthetic request on the scheduled event", async () => {
    await useCreditForPDF(
      "u_downloader",
      "draft",
      "ieee485",
      "hash-12345678",
      request({ "x-ebatt-synthetic": "1" }),
      { DB: db },
    );
    await settleScheduled();

    expect(mocks.record).toHaveBeenCalledWith(
      db,
      expect.objectContaining({ kind: "report.draft", synthetic: true }),
    );
  });
});
