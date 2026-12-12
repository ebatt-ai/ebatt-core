/**
 * EBATT-883 Sprint 2: the monthly read model. Real `node:sqlite` with the shipped migration; rows
 * are inserted directly so grouping, synthetic exclusion and the half-open month range are
 * measured against the real SQL, not a mocked D1.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { monthlyExternalAccounts, monthlyUsageCounts } from "@/lib/usage/queries";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";

interface Seed {
  id: string;
  occurredAt: string;
  kind?: string;
  tenantId?: string;
  userId?: string | null;
  anonId?: string | null;
  segment?: string;
  synthetic?: 0 | 1;
}

let sqlite: SqliteDb;
let db: D1Database;

const quote = (value: string | null): string => (value === null ? "NULL" : `'${value}'`);

function seed(rows: Seed[]): void {
  for (const row of rows) {
    sqlite.exec(
      `INSERT INTO usage_events
         (id, occurred_at, kind, tenant_id, org_id, user_id, anon_id, segment, synthetic)
       VALUES (${quote(row.id)}, ${quote(row.occurredAt)}, ${quote(row.kind ?? "calc.ieee485")},
               ${quote(row.tenantId ?? "t1")}, NULL, ${quote(row.userId ?? null)},
               ${quote(row.anonId ?? null)}, ${quote(row.segment ?? "external")}, ${row.synthetic ?? 0})`,
    );
  }
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("usage-events"));
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

describe("monthlyUsageCounts", () => {
  it("excludes synthetic rows", async () => {
    seed([
      { id: "ue-1", occurredAt: "2026-12-02T10:00:00Z", synthetic: 0 },
      { id: "ue-2", occurredAt: "2026-12-03T10:00:00Z", synthetic: 1 },
    ]);

    const counts = await monthlyUsageCounts(db, { month: "2026-12" });
    expect(counts).toHaveLength(1);
    expect(counts[0]).toMatchObject({ tenantId: "t1", kind: "calc.ieee485", count: 1 });
  });

  it("groups by month, tenant, segment and kind and sums shared tuples", async () => {
    seed([
      { id: "ue-1", occurredAt: "2026-12-02T10:00:00Z", kind: "calc.ieee485" },
      { id: "ue-2", occurredAt: "2026-12-03T10:00:00Z", kind: "calc.ieee485" },
      { id: "ue-3", occurredAt: "2026-12-04T10:00:00Z", kind: "calc.spatial" },
      { id: "ue-4", occurredAt: "2026-12-05T10:00:00Z", tenantId: "t2", segment: "test" },
    ]);

    expect(await monthlyUsageCounts(db, { month: "2026-12" })).toEqual([
      { month: "2026-12", tenantId: "t1", segment: "external", kind: "calc.ieee485", count: 2 },
      { month: "2026-12", tenantId: "t1", segment: "external", kind: "calc.spatial", count: 1 },
      { month: "2026-12", tenantId: "t2", segment: "test", kind: "calc.ieee485", count: 1 },
    ]);
  });

  it("uses the half-open month range and filters by tenant", async () => {
    seed([
      { id: "ue-nov", occurredAt: "2026-11-30T23:59:59Z", tenantId: "t2", userId: "u-nov" },
      { id: "ue-start", occurredAt: "2026-12-01T00:00:00Z", tenantId: "t1", userId: "u-start" },
      { id: "ue-end", occurredAt: "2026-12-31T23:59:59Z", tenantId: "t1", userId: "u-end" },
      { id: "ue-jan", occurredAt: "2027-01-01T00:00:00Z", tenantId: "t2", userId: "u-jan" },
      { id: "ue-mid", occurredAt: "2026-12-15T00:00:00Z", tenantId: "t2", userId: "u-mid" },
    ]);

    const wholeMonth = await monthlyUsageCounts(db, { month: "2026-12" });
    expect(wholeMonth).toHaveLength(2);
    expect(wholeMonth.reduce((sum, row) => sum + row.count, 0)).toBe(3);

    expect(await monthlyUsageCounts(db, { month: "2026-12", tenantId: "t1" })).toEqual([
      { month: "2026-12", tenantId: "t1", segment: "external", kind: "calc.ieee485", count: 2 },
    ]);
  });
});

describe("monthlyExternalAccounts", () => {
  it("counts distinct external identities and ignores synthetic and non-external rows", async () => {
    seed([
      { id: "ue-1", occurredAt: "2026-12-02T10:00:00Z", userId: "u-1" },
      { id: "ue-2", occurredAt: "2026-12-03T10:00:00Z", userId: "u-1" },
      { id: "ue-3", occurredAt: "2026-12-04T10:00:00Z", userId: null, anonId: "anon-2" },
      { id: "ue-4", occurredAt: "2026-12-05T10:00:00Z", userId: null, anonId: null },
      { id: "ue-5", occurredAt: "2026-12-06T10:00:00Z", userId: "u-3", segment: "internal" },
      { id: "ue-6", occurredAt: "2026-12-07T10:00:00Z", userId: "u-4", segment: "test" },
      { id: "ue-7", occurredAt: "2026-12-08T10:00:00Z", userId: "u-5", segment: "tenant_partner" },
      { id: "ue-8", occurredAt: "2026-12-09T10:00:00Z", userId: "u-6", synthetic: 1 },
    ]);

    expect(await monthlyExternalAccounts(db, { month: "2026-12" })).toEqual([
      { month: "2026-12", externalAccounts: 2 },
    ]);
  });

  it("filters external accounts by tenant", async () => {
    seed([
      { id: "ue-1", occurredAt: "2026-12-02T10:00:00Z", tenantId: "t1", userId: "u-1" },
      { id: "ue-2", occurredAt: "2026-12-03T10:00:00Z", tenantId: "t2", userId: "u-2" },
    ]);

    expect(await monthlyExternalAccounts(db, { month: "2026-12", tenantId: "t2" })).toEqual([
      { month: "2026-12", externalAccounts: 1 },
    ]);
  });
});
