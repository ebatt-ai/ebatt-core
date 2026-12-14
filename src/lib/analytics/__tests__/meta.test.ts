/**
 * EBATT-1000 Sprint 1 (SPEC §5 Sprint 1 cases 4–6): `analytics_meta` reads and upserts per host,
 * the counting switch treats a missing row and `'0'` alike, and a missing table is off while every
 * other error is rethrown. The fixture is the shipped migration on real `node:sqlite`.
 *
 * Nothing here reads the wall clock, the host time zone or the network.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";
import {
  META_GLOBAL_HOST,
  isCountingEnabled,
  isMissingAnalyticsTable,
  readMeta,
  writeMeta,
} from "../meta";

type Row = Record<string, unknown>;

const T1 = new Date("2026-12-14T08:00:00Z");
const T2 = new Date("2026-12-14T09:30:00Z");

let sqlite: SqliteDb;
let db: D1Database;

function rows(target: SqliteDb, sql: string): Row[] {
  const statement = target.prepare(sql) as unknown as { all: () => Row[] };
  return statement.all().map((row) => ({ ...row }));
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("search-analytics"));
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

describe("analytics meta store (EBATT-1000 Sprint 1)", () => {
  it("uses the empty host as the global namespace and returns null for an absent key", async () => {
    expect(META_GLOBAL_HOST).toBe("");
    expect(await readMeta(db, "absent")).toBeNull();
  });

  it("inserts then updates the same (host, key) with a refreshed updated_at", async () => {
    await writeMeta(db, "counting_enabled", "1", T1);
    expect(await readMeta(db, "counting_enabled")).toBe("1");
    expect(rows(sqlite, "SELECT host, key, value FROM analytics_meta")).toEqual([
      { host: "", key: "counting_enabled", value: "1" },
    ]);
    expect(Number(rows(sqlite, "SELECT updated_at FROM analytics_meta")[0].updated_at)).toBe(
      Math.floor(T1.getTime() / 1000),
    );

    await writeMeta(db, "counting_enabled", "0", T2);
    const after = rows(sqlite, "SELECT host, key, value, updated_at FROM analytics_meta");
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({ host: "", key: "counting_enabled", value: "0" });
    expect(Number(after[0].updated_at)).toBe(Math.floor(T2.getTime() / 1000));
    expect(await readMeta(db, "counting_enabled")).toBe("0");
  });

  it("keeps a different host as a separate row and does not turn the global switch on", async () => {
    await writeMeta(db, "counting_enabled", "1", T1, "tenant.example");
    expect(await readMeta(db, "counting_enabled", "tenant.example")).toBe("1");
    expect(await readMeta(db, "counting_enabled")).toBe("0");
    expect(await isCountingEnabled(db)).toBe(false);
    expect(rows(sqlite, "SELECT host, key, value FROM analytics_meta ORDER BY host")).toEqual([
      { host: "", key: "counting_enabled", value: "0" },
      { host: "tenant.example", key: "counting_enabled", value: "1" },
    ]);
  });

  it("is off for an absent row and '0', on only for '1'", async () => {
    sqlite.exec("DELETE FROM analytics_meta");
    expect(await isCountingEnabled(db)).toBe(false);

    await writeMeta(db, "counting_enabled", "0", T1);
    expect(await isCountingEnabled(db)).toBe(false);

    await writeMeta(db, "counting_enabled", "1", T1);
    expect(await isCountingEnabled(db)).toBe(true);
  });

  it("is off, not an error, when analytics_meta does not exist", async () => {
    const bare = openSqlite(":memory:");
    try {
      const { db: bareDb } = createSqliteD1(bare);
      await expect(isCountingEnabled(bareDb)).resolves.toBe(false);
    } finally {
      bare.close();
    }
  });

  it("recognises only the missing-table error", () => {
    expect(isMissingAnalyticsTable(new Error("D1_ERROR: no such table: analytics_meta: SQLITE_ERROR"))).toBe(
      true,
    );
    expect(isMissingAnalyticsTable("no such table: analytics_meta")).toBe(true);
    expect(isMissingAnalyticsTable({ message: "no such table: analytics_meta" })).toBe(true);
    expect(
      isMissingAnalyticsTable(
        new Error("UNIQUE constraint failed: analytics_meta.host, analytics_meta.key"),
      ),
    ).toBe(false);
    expect(isMissingAnalyticsTable(new Error('near "slect": syntax error'))).toBe(false);
  });

  it("rethrows an unexpected read error", async () => {
    const failure = new Error("network unreachable");
    const stub = {
      prepare: () => ({
        bind: () => ({ first: () => Promise.reject(failure) }),
      }),
    } as unknown as D1Database;

    await expect(isCountingEnabled(stub)).rejects.toBe(failure);
  });
});
