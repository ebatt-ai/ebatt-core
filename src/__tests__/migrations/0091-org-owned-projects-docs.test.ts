/**
 * EBATT-673 (MT-P1B-S2) Sprint 1: migration 0091 adds a nullable `org_id` to `project_contexts`,
 * `doc_register` and `project_document_uploads`, backfills it to the owner's personal org and adds
 * four default-org triggers (ADR-049 rule 1; ADR-044 Risks; spec §5 Sprint 1).
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts), not a mock: the
 * ADD COLUMN on two STRICT tables, the scalar-subquery backfill and the trigger bodies are engine
 * behaviour, and only a real engine shows them.
 *
 * Proves: the columns, indexes and triggers exist; the backfill follows the personal-org rule
 * (including a project created on a branded tenant's site, and a legacy document whose project no
 * longer exists taking the owner's personal org); every insert/update trigger assigns the
 * documented org; and re-running the backfill changes 0 rows.
 * Does NOT prove: production parity (spec §9 queries, run by the deployer) or Runtime Acceptance
 * (spec §8.A, run at the final sprint's gate).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_org-owned-projects-docs\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
/** Comment-stripped SQL, for the "additive only" assertion (test 1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
/** The three backfill UPDATEs (they start in column 0; trigger-body UPDATEs are indented). */
const backfills = sql.match(/^UPDATE\b[^;]*;/gm) ?? [];

const ORG_KERERU = "org_kereru";
const ORG_EBATT = "org_ebatt";
const ALICE = "u-alice";
const KR = "u-kr";
const NOORG = "u-noorg";
const STAFF = "u-staff";
const ALICE_ORG = "org_u_u-alice";
const KR_ORG = "org_u_u-kr";
const STAFF_ORG = "org_u_u-staff";

const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

let db: SqliteDb;

const rows = (query: string): Row[] => db.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);
const projectOrg = (id: string): unknown =>
  rows(`SELECT org_id FROM project_contexts WHERE id = ${lit(id)}`)[0]?.org_id;

/**
 * Builds the FK-target stubs and the three target tables (STRICT where production is STRICT),
 * seeds the fixtures with foreign keys OFF (test 3c needs a document whose project_id names no
 * project_contexts row — a legacy pre-0068 row pointing at a project_workflows id), then applies
 * the migration under foreign_keys = ON.
 */
function applyMigration(): void {
  db.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      email TEXT
    );
    CREATE TABLE organisations (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      personal_user_id TEXT UNIQUE REFERENCES users(id)
    );
    CREATE TABLE memberships (
      user_id TEXT NOT NULL REFERENCES users(id),
      org_id TEXT NOT NULL REFERENCES organisations(id),
      role TEXT NOT NULL DEFAULT 'member',
      project_access TEXT NOT NULL DEFAULT 'own',
      PRIMARY KEY (user_id, org_id)
    );
    CREATE TABLE project_contexts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      tenant_id TEXT NOT NULL DEFAULT 'ebatt',
      name TEXT,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
    CREATE TABLE doc_register (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      user_id TEXT NOT NULL,
      FOREIGN KEY (project_id) REFERENCES project_contexts(id)
    ) STRICT;
    CREATE TABLE project_document_uploads (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_id TEXT REFERENCES project_contexts(id) ON DELETE SET NULL
    ) STRICT;
  `);

  // node:sqlite enables FK constraints by default; turn them off while seeding so test 3c's
  // legacy dangling document can be inserted, then on for the migration and every test body.
  db.exec("PRAGMA foreign_keys = OFF");

  db.exec(`INSERT INTO users (id, email) VALUES (${lit(ALICE)}, 'alice@example.test');`);
  db.exec(`INSERT INTO users (id, email) VALUES (${lit(KR)}, 'kr@kereru.example');`);
  db.exec(`INSERT INTO users (id, email) VALUES (${lit(NOORG)}, 'noorg@example.test');`);
  db.exec(`INSERT INTO users (id, email) VALUES (${lit(STAFF)}, 'staff@ebatt.ai');`);

  db.exec(`INSERT INTO organisations (id, kind, personal_user_id) VALUES (${lit(ALICE_ORG)}, 'personal', ${lit(ALICE)});`);
  db.exec(`INSERT INTO organisations (id, kind, personal_user_id) VALUES (${lit(KR_ORG)}, 'personal', ${lit(KR)});`);
  db.exec(`INSERT INTO organisations (id, kind, personal_user_id) VALUES (${lit(STAFF_ORG)}, 'personal', ${lit(STAFF)});`);
  db.exec(`INSERT INTO organisations (id, kind, personal_user_id) VALUES (${lit(ORG_KERERU)}, 'business', NULL);`);
  db.exec(`INSERT INTO organisations (id, kind, personal_user_id) VALUES (${lit(ORG_EBATT)}, 'operator', NULL);`);

  db.exec(`INSERT INTO memberships (user_id, org_id, role, project_access) VALUES (${lit(KR)}, ${lit(ORG_KERERU)}, 'member', 'team');`);
  db.exec(`INSERT INTO memberships (user_id, org_id, role, project_access) VALUES (${lit(STAFF)}, ${lit(ORG_EBATT)}, 'admin', 'all');`);

  db.exec(`INSERT INTO project_contexts (id, user_id, tenant_id, name) VALUES ('p-alice', ${lit(ALICE)}, 'ebatt', 'Alice project');`);
  db.exec(`INSERT INTO project_contexts (id, user_id, tenant_id, name) VALUES ('p-kr-kereru', ${lit(KR)}, 'kereru', 'Kereru-site project');`);
  db.exec(`INSERT INTO project_contexts (id, user_id, tenant_id, name) VALUES ('p-kr-ebatt', ${lit(KR)}, 'ebatt', 'Kereru ebatt-host project');`);
  db.exec(`INSERT INTO project_contexts (id, user_id, tenant_id, name) VALUES ('p-noorg', ${lit(NOORG)}, 'ebatt', 'No-org project');`);

  db.exec(`INSERT INTO doc_register (id, project_id, user_id) VALUES ('d-alice', 'p-alice', ${lit(ALICE)});`);
  db.exec(`INSERT INTO doc_register (id, project_id, user_id) VALUES ('d-kr', 'p-kr-kereru', ${lit(KR)});`);
  // Foreign keys are still OFF here: this row reproduces a legacy document whose project_id names
  // a project_workflows id, not a project_contexts row (spec §5 Sprint 1 test 3c).
  db.exec(`INSERT INTO doc_register (id, project_id, user_id) VALUES ('d-dangling', 'pwf-legacy-1', ${lit(ALICE)});`);

  db.exec(`INSERT INTO project_document_uploads (id, user_id, project_id) VALUES ('up-alice-filed', ${lit(ALICE)}, 'p-alice');`);
  db.exec(`INSERT INTO project_document_uploads (id, user_id, project_id) VALUES ('up-alice-unfiled', ${lit(ALICE)}, NULL);`);
  db.exec(`INSERT INTO project_document_uploads (id, user_id, project_id) VALUES ('up-kr', ${lit(KR)}, 'p-kr-kereru');`);
  db.exec(`INSERT INTO project_document_uploads (id, user_id, project_id) VALUES ('up-noorg-unfiled', ${lit(NOORG)}, NULL);`);

  db.exec("PRAGMA foreign_keys = ON");
  db.exec(sql);
}

beforeEach(() => {
  db = openSqlite(":memory:");
  applyMigration();
});

afterEach(() => {
  db.close();
});

describe("migration 0091: org_id on projects, documents and uploads (EBATT-673)", () => {
  it("should exist exactly once with a four-digit prefix and the _org-owned-projects-docs suffix", () => {
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{4}_org-owned-projects-docs\.sql$/);
  });

  it("should be additive only: no DROP, no _new table, no CHECK, no CREATE TABLE", () => {
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/_new\b/i);
    expect(flat).not.toMatch(/CHECK\s*\(/i);
    expect(flat).not.toMatch(/CREATE TABLE/i);
  });

  it("should add the org_id column to all three tables", () => {
    for (const table of ["project_contexts", "doc_register", "project_document_uploads"]) {
      const columns = rows(`SELECT name FROM pragma_table_info(${lit(table)})`);
      expect(columns.map((c) => c.name), `${table}.org_id is missing`).toContain("org_id");
    }
  });

  it("should create the three indexes and the four triggers", () => {
    const objects = rows(
      "SELECT name, type FROM sqlite_master WHERE name IN (" +
        "'idx_project_contexts_org', 'idx_doc_register_org', 'idx_pdu_org', " +
        "'project_contexts_default_org', 'doc_register_default_org', 'pdu_default_org', 'pdu_filed_org') " +
        "ORDER BY name",
    );
    expect(objects).toEqual([
      { name: "doc_register_default_org", type: "trigger" },
      { name: "idx_doc_register_org", type: "index" },
      { name: "idx_pdu_org", type: "index" },
      { name: "idx_project_contexts_org", type: "index" },
      { name: "pdu_default_org", type: "trigger" },
      { name: "pdu_filed_org", type: "trigger" },
      { name: "project_contexts_default_org", type: "trigger" },
    ]);
  });

  it("should backfill projects to the owner's personal org, including a project on a branded tenant's site, and leave users with no personal org NULL", () => {
    expect(projectOrg("p-alice")).toBe(ALICE_ORG);
    expect(projectOrg("p-kr-ebatt")).toBe(KR_ORG);
    expect(projectOrg("p-kr-kereru")).toBe(KR_ORG);
    expect(projectOrg("p-noorg")).toBeNull();
  });

  it("should backfill documents from their project and give a legacy dangling project the owner's personal org", () => {
    const orgOf = (id: string): unknown =>
      rows(`SELECT org_id FROM doc_register WHERE id = ${lit(id)}`)[0]?.org_id;

    expect(orgOf("d-alice")).toBe(ALICE_ORG);
    expect(orgOf("d-kr")).toBe(KR_ORG);
    expect(orgOf("d-dangling")).toBe(ALICE_ORG);
  });

  it("should backfill uploads to the filed project's org, else the uploader's personal org", () => {
    const orgOf = (id: string): unknown =>
      rows(`SELECT org_id FROM project_document_uploads WHERE id = ${lit(id)}`)[0]?.org_id;

    expect(orgOf("up-alice-filed")).toBe(ALICE_ORG);
    expect(orgOf("up-alice-unfiled")).toBe(ALICE_ORG);
    expect(orgOf("up-kr")).toBe(KR_ORG);
    expect(orgOf("up-noorg-unfiled")).toBeNull();
  });

  it("should assign a new project the creator's personal org unless an org_id is supplied", () => {
    db.exec(`INSERT INTO project_contexts (id, user_id, name) VALUES ('p-new-alice', ${lit(ALICE)}, 'New');`);
    expect(projectOrg("p-new-alice")).toBe(ALICE_ORG);

    db.exec(`INSERT INTO project_contexts (id, user_id, name, org_id) VALUES ('p-new-explicit', ${lit(ALICE)}, 'New', ${lit(ORG_KERERU)});`);
    expect(projectOrg("p-new-explicit")).toBe(ORG_KERERU);

    db.exec(`INSERT INTO project_contexts (id, user_id, name) VALUES ('p-new-noorg', ${lit(NOORG)}, 'New');`);
    expect(projectOrg("p-new-noorg")).toBeNull();
  });

  it("should assign a new document its project's org unless an org_id is supplied", () => {
    db.exec(`INSERT INTO project_contexts (id, user_id, name, org_id) VALUES ('p-team', ${lit(KR)}, 'Team', ${lit(ORG_KERERU)});`);

    db.exec(`INSERT INTO doc_register (id, project_id, user_id) VALUES ('d-team', 'p-team', ${lit(ALICE)});`);
    expect(rows("SELECT org_id FROM doc_register WHERE id = 'd-team'")[0]?.org_id).toBe(ORG_KERERU);

    db.exec(`INSERT INTO doc_register (id, project_id, user_id, org_id) VALUES ('d-explicit', 'p-team', ${lit(ALICE)}, ${lit(ALICE_ORG)});`);
    expect(rows("SELECT org_id FROM doc_register WHERE id = 'd-explicit'")[0]?.org_id).toBe(ALICE_ORG);
  });

  it("should set an upload's org when it is filed, falling back to the uploader's personal org for a project with no org", () => {
    db.exec(`INSERT INTO project_document_uploads (id, user_id) VALUES ('up-file-me', ${lit(KR)});`);
    const orgOf = (): unknown =>
      rows("SELECT org_id FROM project_document_uploads WHERE id = 'up-file-me'")[0]?.org_id;
    expect(orgOf()).toBe(KR_ORG);

    db.exec(`INSERT INTO project_contexts (id, user_id, name, org_id) VALUES ('p-kr-team', ${lit(KR)}, 'Team', ${lit(ORG_KERERU)});`);
    db.exec("UPDATE project_document_uploads SET project_id = 'p-kr-team' WHERE id = 'up-file-me';");
    expect(orgOf()).toBe(ORG_KERERU);

    db.exec(`INSERT INTO project_contexts (id, user_id, name, org_id) VALUES ('p-kr-null', ${lit(KR)}, 'No org', NULL);`);
    db.exec("UPDATE project_document_uploads SET project_id = 'p-kr-null' WHERE id = 'up-file-me';");
    expect(orgOf()).toBe(KR_ORG);
  });

  it("should keep an upload's org when its project is deleted and the FK nulls project_id", () => {
    // The project's org must differ from the uploader's personal org, or removing the
    // `WHEN NEW.project_id IS NOT NULL` guard from pdu_filed_org would go unnoticed (review M1).
    db.exec(`INSERT INTO project_contexts (id, user_id, name, org_id) VALUES ('p-temp', ${lit(KR)}, 'Temp', ${lit(ORG_KERERU)});`);
    db.exec(`INSERT INTO project_document_uploads (id, user_id, project_id) VALUES ('up-temp', ${lit(KR)}, 'p-temp');`);
    expect(rows("SELECT org_id FROM project_document_uploads WHERE id = 'up-temp'")[0]?.org_id).toBe(ORG_KERERU);

    db.exec("DELETE FROM project_contexts WHERE id = 'p-temp';");

    expect(rows("SELECT project_id, org_id FROM project_document_uploads WHERE id = 'up-temp'")).toEqual([
      { project_id: null, org_id: ORG_KERERU },
    ]);
  });

  it("should give an operator-org member's new project the member's personal org, never the operator org", () => {
    db.exec(`INSERT INTO project_contexts (id, user_id, name) VALUES ('p-staff', ${lit(STAFF)}, 'Staff project');`);

    expect(projectOrg("p-staff")).toBe(STAFF_ORG);
    expect(projectOrg("p-staff")).not.toBe(ORG_EBATT);
  });

  it("should change 0 rows when the three backfill UPDATEs are re-run (A5 idempotence)", () => {
    expect(backfills).toHaveLength(3);

    for (const statement of backfills) {
      db.exec(statement);
      expect(count("SELECT changes() AS n"), `re-run changed rows: ${statement.slice(0, 60)}`).toBe(0);
    }
  });
});
