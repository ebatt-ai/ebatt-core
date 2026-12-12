/**
 * EBATT-883 Sprint 2: the recorder. The success paths run against real `node:sqlite` through the
 * D1-shaped adapter, so a broken INSERT or a missing column fails here rather than on the Worker.
 * Only the failure-mode case uses a fake D1 whose `prepare` throws.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { loadSegmentFactsForUser, recordUsageEvent } from "@/lib/usage/record";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import { createSqliteD1, migrationSql } from "@/__tests__/interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const REFERENCE_DDL = `
  CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT);
  CREATE TABLE organisations (
    id TEXT PRIMARY KEY, kind TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'active'
  );
  CREATE TABLE memberships (user_id TEXT NOT NULL, org_id TEXT NOT NULL, PRIMARY KEY (user_id, org_id));
  CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, owner_org_id TEXT);
`;

let sqlite: SqliteDb;
let db: D1Database;

const rows = (query: string): Row[] =>
  (sqlite.prepare(query) as unknown as { all: () => Row[] }).all().map((row) => ({ ...row }));

function seedReferenceRows(): void {
  sqlite.exec(`
    INSERT INTO organisations (id, kind, name) VALUES
      ('org_ebatt', 'operator', 'eBatt.ai'),
      ('org_ebatt883_partner', 'business', 'Partner'),
      ('org_ebatt883_business', 'business', 'Business');
    INSERT INTO users (id, email) VALUES
      ('u-op', 'ops@ebatt.ai'),
      ('u-test', 'someone@example.test'),
      ('u-partner', 'buyer@acme-energy.com'),
      ('u-business', 'buyer@external.com');
    INSERT INTO memberships (user_id, org_id) VALUES
      ('u-op', 'org_ebatt'),
      ('u-test', 'org_ebatt883_business'),
      ('u-partner', 'org_ebatt883_partner');
    INSERT INTO tenants (id, name, owner_org_id) VALUES
      ('ebatt', 'eBatt.ai', 'org_ebatt'),
      ('ebatt883-tenant', 'Partner site', 'org_ebatt883_partner');
  `);
}

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(REFERENCE_DDL);
  sqlite.exec(migrationSql("usage-events"));
  seedReferenceRows();
  db = createSqliteD1(sqlite).db;
});

afterEach(() => {
  sqlite.close();
  vi.restoreAllMocks();
});

describe("recordUsageEvent", () => {
  it("stores the id prefix, timestamp and every bound field", async () => {
    await recordUsageEvent(db, {
      kind: "calc.h2venting",
      tenantId: "ebatt883-tenant",
      orgId: "org_ebatt883_business",
      userId: "u-business",
      anonId: null,
      email: "buyer@external.com",
      isOperatorOrgMember: false,
      synthetic: false,
    });

    const stored = rows("SELECT * FROM usage_events");
    expect(stored).toHaveLength(1);
    const [row] = stored;
    expect(String(row.id)).toMatch(/^ue_/);
    expect(row.occurred_at).not.toBeNull();
    expect(row.kind).toBe("calc.h2venting");
    expect(row.tenant_id).toBe("ebatt883-tenant");
    expect(row.org_id).toBe("org_ebatt883_business");
    expect(row.user_id).toBe("u-business");
    expect(row.anon_id).toBeNull();
    expect(row.segment).toBe("external");
    expect(row.synthetic).toBe(0);
  });

  it("logs and resolves when the insert fails", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const broken = {
      prepare: () => {
        throw new Error("d1 unavailable");
      },
    } as unknown as D1Database;

    await expect(
      recordUsageEvent(broken, {
        kind: "calc.ieee485",
        tenantId: "ebatt883-tenant",
        synthetic: false,
      }),
    ).resolves.toBeUndefined();

    expect(log).toHaveBeenCalledTimes(1);
    const line = JSON.parse(String(log.mock.calls[0][0])) as Row;
    expect(line.event).toBe("usage_event_write_failed");
    expect(line.kind).toBe("calc.ieee485");
    expect(line.error).toBe("d1 unavailable");
  });

  it("labels a signed-in operator internal", async () => {
    await recordUsageEvent(db, {
      kind: "calc.ieee485",
      tenantId: "ebatt",
      userId: "u-op",
      orgId: "org_ebatt",
      email: "ops@ebatt.ai",
      isOperatorOrgMember: true,
      synthetic: false,
    });

    expect(rows("SELECT segment FROM usage_events")[0].segment).toBe("internal");
  });

  it("labels a signed-in test address test", async () => {
    await recordUsageEvent(db, {
      kind: "calc.spatial",
      tenantId: "ebatt883-tenant",
      userId: "u-test",
      orgId: "org_ebatt883_business",
      email: "someone@example.test",
      isOperatorOrgMember: false,
      synthetic: false,
    });

    expect(rows("SELECT segment FROM usage_events")[0].segment).toBe("test");
  });

  it("labels a member of a tenant-owning organisation tenant_partner", async () => {
    await recordUsageEvent(db, {
      kind: "calc.equipmentrack",
      tenantId: "ebatt883-tenant",
      userId: "u-partner",
      orgId: "org_ebatt883_partner",
      email: "buyer@acme-energy.com",
      isOperatorOrgMember: false,
      synthetic: false,
    });

    expect(rows("SELECT segment FROM usage_events")[0].segment).toBe("tenant_partner");
  });

  it("labels an anonymous event external and stores the anon id with a null user", async () => {
    await recordUsageEvent(db, {
      kind: "calc.ieee485",
      tenantId: "ebatt",
      userId: null,
      anonId: "anon-1",
      synthetic: false,
    });

    const [row] = rows("SELECT segment, user_id, anon_id FROM usage_events");
    expect(row.segment).toBe("external");
    expect(row.user_id).toBeNull();
    expect(row.anon_id).toBe("anon-1");
  });
});

describe("loadSegmentFactsForUser", () => {
  it("returns the email, active business org and operator flag from real rows", async () => {
    expect(await loadSegmentFactsForUser(db, "u-op")).toEqual({
      email: "ops@ebatt.ai",
      orgId: "org_ebatt",
      isOperatorOrgMember: true,
    });
    expect(await loadSegmentFactsForUser(db, "u-test")).toEqual({
      email: "someone@example.test",
      orgId: "org_ebatt883_business",
      isOperatorOrgMember: false,
    });
  });
});
