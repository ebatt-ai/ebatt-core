/**
 * EBATT-659 (MT-P1A-S2) Sprint 1: migration 0087 adds `quote_requests.org_id` / `.site_id`
 * and the `rfq_invitations` table, then backfills the buyer org from the requester's
 * personal organisation (ADR-044, ADR-047 rule 4).
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the
 * backfill is a SELECT over `organisations`/`memberships` and only a real engine shows the row
 * sets, the STRICT typing and the foreign-key behaviour.
 *
 * Proves: the backfill's row sets (personal-org assignment for every requester, mismatched-id
 * hardening, restartability), the `rfq_invitations` shape and indexes, and A6's NO ACTION
 * parent/child constraint. EBATT-960 renamed the fixtures to the fictional tenant; membership of
 * any business organisation no longer excludes a requester (the branded-tenant filter is gone).
 * Does NOT prove: production counts (spec §9 parity queries, run by the deployer) or Runtime
 * Acceptance (spec §8.A, run at the final sprint's gate).
 *
 * `quote_requests` is built from migration 0072's own DDL so the test exercises the real
 * 27-column STRICT table rather than a copy that can drift.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_rfq-invitations\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
/** Comment-stripped SQL, for the "additive only" assertion (test 6). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** Migration 0072's real `quote_requests` DDL, renamed from the scratch table. */
const m72 = readFileSync(
  join(dir, "0072_quote-requests-source-type-codification.sql"),
  "utf-8",
);
const ddlStart = m72.indexOf("CREATE TABLE quote_requests_new (");
const ddlEnd = m72.indexOf(") STRICT;", ddlStart) + ") STRICT;".length;
const quoteRequestsDdl = m72
  .slice(ddlStart, ddlEnd)
  .replace("quote_requests_new", "quote_requests");

const KERERU_ORG = "org_kereru";
const PLAIN_USER = "u_plain";
const KERERU_USER = "u_kr";
const MISMATCH_USER = "u_mismatch";
const NO_ORG_USER = "u_noorg";

const QUOTES = [
  { id: "qr_plain", user: PLAIN_USER },
  { id: "qr_kr", user: KERERU_USER },
  { id: "qr_mismatch", user: MISMATCH_USER },
  { id: "qr_noorg", user: NO_ORG_USER },
] as const;

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

let db: SqliteDb;
let rowsBefore = 0;

const rows = (query: string): Row[] => db.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);
const orgOf = (quoteId: string): Row | undefined =>
  rows(`SELECT org_id, site_id FROM quote_requests WHERE id = ${lit(quoteId)}`)[0];

/** Creates the FK-target stubs and seeds the fixtures, then applies 0087. */
function applyMigration(): void {
  db.exec(`
    CREATE TABLE organisations (
      id TEXT PRIMARY KEY,
      slug TEXT NOT NULL UNIQUE,
      kind TEXT NOT NULL,
      name TEXT NOT NULL,
      personal_user_id TEXT UNIQUE
    );
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL);
    CREATE TABLE memberships (
      user_id TEXT NOT NULL,
      org_id TEXT NOT NULL,
      PRIMARY KEY (user_id, org_id)
    );
    CREATE TABLE quote_responses (id TEXT PRIMARY KEY);
    CREATE TABLE project_contexts (id TEXT PRIMARY KEY);
  `);
  db.exec(quoteRequestsDdl);

  db.exec(`
    INSERT INTO tenants (id, name) VALUES ('ebatt', 'eBatt.ai'), ('kereru', 'Kereru Power');
    INSERT INTO organisations (id, slug, kind, name, personal_user_id) VALUES
      ('org_ebatt', 'ebatt', 'operator', 'eBatt.ai', NULL),
      ('${KERERU_ORG}', 'kereru', 'business', 'Kereru Power', NULL),
      ('org_u_${PLAIN_USER}', 'u-${PLAIN_USER}', 'personal', 'Personal workspace', '${PLAIN_USER}'),
      ('org_u_${KERERU_USER}', 'u-${KERERU_USER}', 'personal', 'Personal workspace', '${KERERU_USER}'),
      ('org_other_${MISMATCH_USER}', 'u-${MISMATCH_USER}', 'personal', 'Personal workspace', '${MISMATCH_USER}');
    INSERT INTO memberships (user_id, org_id) VALUES ('${KERERU_USER}', '${KERERU_ORG}');
    INSERT INTO quote_requests (id, user_id, title, source_type) VALUES
      ('qr_plain', '${PLAIN_USER}', 'Plain RFQ', 'manual'),
      ('qr_kr', '${KERERU_USER}', 'Kereru member RFQ', 'manual'),
      ('qr_mismatch', '${MISMATCH_USER}', 'Mismatched personal org RFQ', 'manual'),
      ('qr_noorg', '${NO_ORG_USER}', 'No personal org RFQ', 'manual');
  `);

  rowsBefore = count("SELECT COUNT(*) AS n FROM quote_requests");
  db.exec(sql);
}

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  applyMigration();
});

afterEach(() => {
  db.close();
});

describe("migration 0087: rfq_invitations + quote_requests attribution (EBATT-659)", () => {
  it("should exist exactly once with a four-digit prefix and the _rfq-invitations suffix", () => {
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{4}_rfq-invitations\.sql$/);
  });

  it("leaves the quote_requests row count unchanged and backfills only matching personal orgs", () => {
    expect(count("SELECT COUNT(*) AS n FROM quote_requests")).toBe(rowsBefore);
    expect(rowsBefore).toBe(QUOTES.length);

    expect(orgOf("qr_plain")?.org_id).toBe(`org_u_${PLAIN_USER}`);
    // Membership of a business org no longer excludes the requester (EBATT-960): the member
    // backfills to their personal org like any other requester.
    expect(orgOf("qr_kr")?.org_id).toBe(`org_u_${KERERU_USER}`);
    // Hardened predicate: personal_user_id recorded on an org with a different id stays NULL
    // instead of writing a non-existent FK target.
    expect(orgOf("qr_mismatch")?.org_id).toBeNull();
    expect(orgOf("qr_noorg")?.org_id).toBeNull();

    expect(count("SELECT COUNT(*) AS n FROM quote_requests WHERE site_id IS NOT NULL")).toBe(0);
  });

  it("is restartable: a re-run changes nothing and never overwrites a stored org_id", () => {
    const update = sql.match(/UPDATE quote_requests[\s\S]*?;/)?.[0];
    expect(update, "migration has no UPDATE quote_requests statement").toBeTruthy();

    const snapshot = ["qr_plain", "qr_kr", "qr_mismatch", "qr_noorg"].map(
      (id) => orgOf(id)?.org_id,
    );
    db.exec(update!);
    expect(
      ["qr_plain", "qr_kr", "qr_mismatch", "qr_noorg"].map((id) => orgOf(id)?.org_id),
    ).toEqual(snapshot);

    db.exec(`UPDATE quote_requests SET org_id = 'org_ebatt' WHERE id = 'qr_plain'`);
    db.exec(update!);
    expect(orgOf("qr_plain")?.org_id).toBe("org_ebatt");
  });

  it("creates rfq_invitations as STRICT with the nine columns, defaults and both indexes", () => {
    const table = rows(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'rfq_invitations'",
    )[0]?.sql as string;
    expect(table).toContain(") STRICT");

    const columns = rows("PRAGMA table_info(rfq_invitations)");
    expect(columns.map((c) => c.name)).toEqual([
      "id",
      "rfq_id",
      "invitee_org_id",
      "role",
      "reason",
      "status",
      "sla_deadline",
      "created_at",
      "updated_at",
    ]);
    const byName = new Map(columns.map((c) => [c.name as string, c]));
    expect(byName.get("role")?.dflt_value).toBe("'prime'");
    expect(byName.get("status")?.dflt_value).toBe("'pending'");
    expect(byName.get("rfq_id")?.notnull).toBe(1);
    expect(byName.get("invitee_org_id")?.notnull).toBe(1);
    expect(byName.get("sla_deadline")?.notnull).toBe(0);

    const indexes = rows("PRAGMA index_list(rfq_invitations)");
    const unique = indexes.find((i) => i.unique === 1);
    expect(unique, "no UNIQUE index on rfq_invitations").toBeTruthy();
    expect(
      rows(`PRAGMA index_info(${unique!.name as string})`).map((c) => c.name),
    ).toEqual(["rfq_id", "invitee_org_id"]);
    expect(indexes.some((i) => i.name === "idx_rfq_invitations_org")).toBe(true);

    const quoteColumns = rows("PRAGMA table_info(quote_requests)");
    const appended = quoteColumns.slice(-2).map((c) => c.name);
    expect(appended).toEqual(["org_id", "site_id"]);
    for (const col of quoteColumns.slice(-2)) {
      expect(col.notnull).toBe(0);
      expect(col.dflt_value).toBeNull();
    }
    const quoteIndexes = rows(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_quote_requests_org'",
    );
    expect(quoteIndexes).toHaveLength(1);

    // The column defaults actually apply to a minimal row.
    db.exec(
      `INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, reason)
       VALUES ('inv_defaults', 'qr_plain', '${KERERU_ORG}', 'site_owner')`,
    );
    const inserted = rows("SELECT role, status FROM rfq_invitations WHERE id = 'inv_defaults'")[0];
    expect(inserted.role).toBe("prime");
    expect(inserted.status).toBe("pending");
  });

  it("enforces A6: UNIQUE pair, known parents only, and NO ACTION on the parent delete", () => {
    db.exec(
      `INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, reason)
       VALUES ('inv_1', 'qr_plain', '${KERERU_ORG}', 'site_owner')`,
    );

    expect(() =>
      db.exec(
        `INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, reason)
         VALUES ('inv_dup', 'qr_plain', '${KERERU_ORG}', 'site_owner')`,
      ),
    ).toThrow(/UNIQUE/i);

    expect(() =>
      db.exec(
        `INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, reason)
         VALUES ('inv_bad_rfq', 'qr_missing', '${KERERU_ORG}', 'site_owner')`,
      ),
    ).toThrow(/FOREIGN KEY/i);

    expect(() =>
      db.exec(
        `INSERT INTO rfq_invitations (id, rfq_id, invitee_org_id, reason)
         VALUES ('inv_bad_org', 'qr_plain', 'org_missing', 'site_owner')`,
      ),
    ).toThrow(/FOREIGN KEY/i);

    // A6: NO ACTION — the parent delete fails while the invitation exists.
    expect(() => db.exec("DELETE FROM quote_requests WHERE id = 'qr_plain'")).toThrow(
      /FOREIGN KEY/i,
    );

    db.exec("DELETE FROM rfq_invitations WHERE rfq_id = 'qr_plain'");
    db.exec("DELETE FROM quote_requests WHERE id = 'qr_plain'");
    expect(count("SELECT COUNT(*) AS n FROM quote_requests WHERE id = 'qr_plain'")).toBe(0);
    expect(rows("PRAGMA foreign_key_check")).toEqual([]);
  });

  it("should be additive only: no DROP, no scratch table, no CHECK, no rebuild of quote_requests", () => {
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/_new\b/i);
    expect(flat).not.toMatch(/CHECK\s*\(/i);
    expect(flat).not.toMatch(/CREATE TABLE quote_requests\b/i);
    expect(flat).not.toMatch(/ALTER TABLE \S+ RENAME/i);
  });
});
