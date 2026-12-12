/**
 * EBATT-961 Sprint 1 — migration 0131 adds `testimonials` and its two indexes.
 * Real SQLite (Node 22 `node:sqlite`), composed from the migration file itself. Does NOT prove
 * production state: the deploy gate applies 0131 remotely after the owner's approval.
 *
 * Ruling (plan §2.2 ruling 1): a STRICT TEXT PRIMARY KEY reports `notnull = 1`, so `id` is
 * asserted by `pk = 1` only and `id.notnull` is never asserted. The seven §6 NOT NULL columns
 * report `notnull = 1`; the nine nullable ones report `notnull = 0`.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import { migrationSql } from "../interviews/helpers/sqlite-d1";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");

const TESTIMONIAL_COLUMNS = [
  "id",
  "tenant_id",
  "user_id",
  "body",
  "byline",
  "name_style",
  "company_permission",
  "features_ticked",
  "features_proven",
  "content_sha256",
  "consent_version",
  "status",
  "submitted_at",
  "decided_at",
  "decided_by",
  "withdrawn_at",
  "github_issue_number",
];

const NOT_NULL_COLUMNS = [
  "tenant_id",
  "user_id",
  "name_style",
  "company_permission",
  "consent_version",
  "status",
  "submitted_at",
];

const NULLABLE_COLUMNS = [
  "body",
  "byline",
  "features_ticked",
  "features_proven",
  "content_sha256",
  "decided_at",
  "decided_by",
  "withdrawn_at",
  "github_issue_number",
];

let sqlite: SqliteDb;

const rows = (query: string): Row[] => sqlite.prepare(query).all().map((row) => ({ ...row }));

beforeEach(() => {
  sqlite = openSqlite(":memory:");
  sqlite.exec(migrationSql("testimonials"));
});

afterEach(() => {
  sqlite.close();
});

describe("EBATT-961 Sprint 1 — migration 0131 testimonials", () => {
  it("is the only testimonials migration and adds no CHECK or destructive statement", () => {
    const files = readdirSync(dir).filter((file) => /^\d{4}_testimonials\.sql$/.test(file));
    expect(files).toHaveLength(1);

    const ddl = migrationSql("testimonials").replace(/--[^\n]*/g, "");
    expect(ddl).not.toMatch(/\bCHECK\b/i);
    expect(ddl).not.toMatch(/\b(ALTER|DROP|INSERT|UPDATE|DELETE)\b/i);
    expect(ddl.match(/CREATE TABLE/gi)).toHaveLength(1);
    expect(ddl.match(/CREATE INDEX/gi)).toHaveLength(2);
  });

  it("creates the 17 T1 columns in order with the documented types, nullability and defaults", () => {
    const table = rows("PRAGMA table_info(testimonials)");
    expect(table.map((column) => column.name)).toEqual(TESTIMONIAL_COLUMNS);

    const byName = new Map(table.map((column) => [column.name as string, column]));
    expect(byName.get("id")?.pk).toBe(1);
    expect(table.filter((column) => column.pk === 1).map((column) => column.name)).toEqual(["id"]);
    for (const name of ["company_permission", "github_issue_number"]) {
      expect(byName.get(name)?.type, `${name} type`).toBe("INTEGER");
    }
    for (const name of NOT_NULL_COLUMNS) {
      expect(byName.get(name)?.notnull, `${name} notnull`).toBe(1);
    }
    for (const name of NULLABLE_COLUMNS) {
      expect(byName.get(name)?.notnull, `${name} notnull`).toBe(0);
    }
    expect(byName.get("company_permission")?.dflt_value).toBe("0");
    expect(byName.get("status")?.dflt_value).toBe("'submitted'");
    expect(String(byName.get("submitted_at")?.dflt_value)).toBe("datetime('now')");
    expect(byName.get("body")?.dflt_value).toBeNull();
  });

  it("is a STRICT table", () => {
    const master = rows("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'testimonials'");
    expect(master).toHaveLength(1);
    expect(String(master[0].sql).trim()).toMatch(/\)\s*STRICT$/);
  });

  it("has no column whose name contains email", () => {
    const names = rows("PRAGMA table_info(testimonials)").map((column) =>
      String(column.name).toLowerCase(),
    );
    expect(names.some((name) => name.includes("email"))).toBe(false);
  });

  it("creates both indexes on their exact columns", () => {
    const indexes = rows("PRAGMA index_list(testimonials)");
    const names = indexes.map((index) => index.name);
    expect(names).toContain("idx_testimonials_tenant_status_decided");
    expect(names).toContain("idx_testimonials_user");

    const master = rows("SELECT name, tbl_name FROM sqlite_master WHERE type = 'index'");
    const tableOf = new Map(master.map((row) => [row.name as string, row.tbl_name as string]));
    expect(tableOf.get("idx_testimonials_tenant_status_decided")).toBe("testimonials");
    expect(tableOf.get("idx_testimonials_user")).toBe("testimonials");

    expect(rows("PRAGMA index_info(idx_testimonials_tenant_status_decided)").map((row) => row.name)).toEqual([
      "tenant_id",
      "status",
      "decided_at",
    ]);
    expect(rows("PRAGMA index_info(idx_testimonials_user)").map((row) => row.name)).toEqual(["user_id"]);
  });

  it("stores a withdrawn-shaped row with the five blankable columns as NULL", () => {
    sqlite.exec(`INSERT INTO testimonials (id, tenant_id, user_id, name_style, consent_version, status)
      VALUES ('t_withdrawn', 'ebatt', 'u_1', 'initial', 'testimonial-consent@1', 'withdrawn')`);

    const row = rows("SELECT body, byline, features_ticked, features_proven, content_sha256 FROM testimonials WHERE id = 't_withdrawn'");
    expect(row).toHaveLength(1);
    for (const column of ["body", "byline", "features_ticked", "features_proven", "content_sha256"]) {
      expect(row[0][column], `${column} must be NULL`).toBeNull();
    }
  });

  it("stores a fully populated submitted row", () => {
    sqlite.exec(`INSERT INTO testimonials
      (id, tenant_id, user_id, body, byline, name_style, company_permission,
       features_ticked, features_proven, content_sha256, consent_version, status, submitted_at,
       decided_at, decided_by, withdrawn_at, github_issue_number)
      VALUES ('t_full', 'ebatt', 'u_2', 'The words', 'A. Author', 'company', 1,
              '["ieee485"]', '["ieee485"]', 'sha_full', 'testimonial-consent@1', 'approved',
              '2026-01-02T03:04:05Z', '2026-01-03T00:00:00Z', 'op_1', NULL, 123)`);

    const row = rows("SELECT * FROM testimonials WHERE id = 't_full'");
    expect(row).toHaveLength(1);
    expect(row[0]).toMatchObject({
      id: "t_full",
      tenant_id: "ebatt",
      user_id: "u_2",
      body: "The words",
      byline: "A. Author",
      name_style: "company",
      company_permission: 1,
      features_ticked: '["ieee485"]',
      features_proven: '["ieee485"]',
      content_sha256: "sha_full",
      consent_version: "testimonial-consent@1",
      status: "approved",
      submitted_at: "2026-01-02T03:04:05Z",
      decided_at: "2026-01-03T00:00:00Z",
      decided_by: "op_1",
      withdrawn_at: null,
      github_issue_number: 123,
    });
  });
});
