/**
 * EBATT-883 Sprint 5: quotes issued per tenant. Real `node:sqlite` and the shipped migration,
 * because SPEC case 7 / A6 depend on the join (a mocked D1 cannot fan out or label a no-site
 * organisation). Rows are inserted directly.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { monthlyQuotesByTenant } from "@/lib/usage/admin-queries";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";

interface Seed {
  id: string;
  occurredAt: string;
  kind?: string;
  tenantId?: string;
  orgId?: string | null;
  synthetic?: 0 | 1;
}

let sqlite: SqliteDb;
let db: D1Database;

const quote = (value: string | null): string => (value === null ? "NULL" : `'${value}'`);

function seed(rows: Seed[]): void {
  for (const row of rows) {
    sqlite.exec(
      `INSERT INTO usage_events
         (id, occurred_at, kind, tenant_id, org_id, segment, synthetic)
       VALUES (${quote(row.id)}, ${quote(row.occurredAt)}, ${quote(row.kind ?? "quote.issued")},
               ${quote(row.tenantId ?? "ebatt")}, ${quote(row.orgId ?? null)}, 'external',
               ${row.synthetic ?? 0})`,
    );
  }
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(`CREATE TABLE organisations (id TEXT PRIMARY KEY, name TEXT NOT NULL);
CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_org_id TEXT);`);
  sqlite.exec(migrationSql("usage-events"));
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
});

describe("monthlyQuotesByTenant", () => {
  it("counts each quote once for an organisation owning two sites (A6)", async () => {
    sqlite.exec(`INSERT INTO organisations (id, name) VALUES ('ebatt883-org', 'EBATT-883 Org');
INSERT INTO tenants (id, name, owner_org_id) VALUES
  ('ebatt883-t1', 'EBATT-883 Site One', 'ebatt883-org'),
  ('ebatt883-t2', 'EBATT-883 Site Two', 'ebatt883-org');`);
    seed([
      { id: "ue-q1", occurredAt: "2026-12-02T10:00:00Z", tenantId: "ebatt883-t1", orgId: "ebatt883-org" },
      { id: "ue-q2", occurredAt: "2026-12-03T10:00:00Z", tenantId: "ebatt883-t2", orgId: "ebatt883-org" },
    ]);

    const rows = await monthlyQuotesByTenant(db, { month: "2026-12" });
    expect(rows).toHaveLength(1);
    expect(rows.reduce((sum, row) => sum + row.quotesIssued, 0)).toBe(2);
  });

  it("labels an organisation that owns no site by its organisation name", async () => {
    sqlite.exec(`INSERT INTO organisations (id, name) VALUES ('ebatt883-no-site', 'EBATT-883 No Site');`);
    seed([
      { id: "ue-q1", occurredAt: "2026-12-02T10:00:00Z", orgId: "ebatt883-no-site" },
    ]);

    expect(await monthlyQuotesByTenant(db, { month: "2026-12" })).toEqual([
      { month: "2026-12", tenantId: null, tenantLabel: "EBATT-883 No Site", quotesIssued: 1 },
    ]);
  });

  it("labels a quote with no organisation row with the literal, never an id", async () => {
    seed([{ id: "ue-q1", occurredAt: "2026-12-02T10:00:00Z", orgId: null }]);

    expect(await monthlyQuotesByTenant(db, { month: "2026-12" })).toEqual([
      { month: "2026-12", tenantId: null, tenantLabel: "Unnamed organisation", quotesIssued: 1 },
    ]);
  });

  it("excludes synthetic quotes and non-quote kinds", async () => {
    seed([
      { id: "ue-real", occurredAt: "2026-12-02T10:00:00Z", orgId: null },
      { id: "ue-synthetic", occurredAt: "2026-12-03T10:00:00Z", orgId: null, synthetic: 1 },
      { id: "ue-calc", occurredAt: "2026-12-04T10:00:00Z", orgId: null, kind: "calc.ieee485" },
    ]);

    const rows = await monthlyQuotesByTenant(db, { month: "2026-12" });
    expect(rows).toHaveLength(1);
    expect(rows[0].quotesIssued).toBe(1);
  });

  it("uses the half-open month range and filters by the event site", async () => {
    seed([
      { id: "ue-nov", occurredAt: "2026-11-30T23:59:59Z", tenantId: "ebatt883-t2", orgId: null },
      { id: "ue-start", occurredAt: "2026-12-01T00:00:00Z", tenantId: "ebatt883-t1", orgId: null },
      { id: "ue-end", occurredAt: "2026-12-31T23:59:59Z", tenantId: "ebatt883-t1", orgId: null },
      { id: "ue-jan", occurredAt: "2027-01-01T00:00:00Z", tenantId: "ebatt883-t2", orgId: null },
    ]);

    const december = await monthlyQuotesByTenant(db, { month: "2026-12" });
    expect(december).toHaveLength(1);
    expect(december[0].quotesIssued).toBe(2);

    expect(await monthlyQuotesByTenant(db, { month: "2026-12", tenantId: "ebatt883-t2" })).toEqual([]);
  });
});
