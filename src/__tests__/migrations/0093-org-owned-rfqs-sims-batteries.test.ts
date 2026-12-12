/**
 * EBATT-681 (MT_P1B_S3) Sprint 1: migration 0093 adds a nullable `org_id` to `hybrid_simulations`
 * and `user_batteries`, fills the `quote_requests.org_id` gap left by 0087, and adds three
 * default-org triggers (ADR-049 rule 1; ADR-044 Risks; spec §5 Sprint 1, amended by A1 and A2).
 *
 * Real SQLite (Node 22 `node:sqlite`), not a mock: the ADD COLUMN on a STRICT table, the
 * scalar-subquery backfills and the trigger bodies are engine behaviour.
 *
 * Proves: the columns, indexes and triggers exist and the migration is additive; the backfill
 * follows project-org-first then personal-org (A1), never touches an 'anonymous' simulation (A2),
 * and gives a member of a business organisation the personal org (no org is excluded); steps 3-4
 * re-point operator-stamped rows; every insert trigger assigns the documented org; and the four
 * backfills re-run with 0 changes. Does NOT prove production parity, workerd D1 behaviour or §8.A
 * RA (the spec-level gate runs at the final sprint).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const files = readdirSync(dir).filter((f) => /^\d{4}_org-owned-rfqs-sims-batteries\.sql$/.test(f));
const sql = files.length === 1 ? readFileSync(join(dir, files[0]), "utf-8") : "";
/** Comment-stripped SQL, for the "additive only" assertion (test 1). */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();
/** The four backfill UPDATEs (they start in column 0; trigger-body UPDATEs are indented). */
const backfills = sql.match(/^UPDATE\b[^;]*;/gm) ?? [];
const ORG_KERERU = "org_kereru";
const ORG_EBATT = "org_ebatt";
const ALICE = "u-alice";
const KR = "u-kr";
const NOORG = "u-noorg";
const STAFF = "u-staff";
const ANON = "anonymous";
const ALICE_ORG = "org_u_u-alice";
const KR_ORG = "org_u_u-kr";
const STAFF_ORG = "org_u_u-staff";
const lit = (v: string): string => `'${v.replace(/'/g, "''")}'`;

let db: SqliteDb;

const rows = (query: string): Row[] => db.prepare(query).all();
const count = (query: string): number => Number(rows(query)[0]?.n);
const orgOf = (table: string, id: string): unknown =>
  rows(`SELECT org_id FROM ${table} WHERE id = ${lit(id)}`)[0]?.org_id;

const SIM_COLUMNS = "id, user_id, project_context_id, input_json";
const sim = (id: string, userId: string, projectId: string | null): string =>
  `INSERT INTO hybrid_simulations (${SIM_COLUMNS}) VALUES (${lit(id)}, ${lit(userId)}, ${
    projectId === null ? "NULL" : lit(projectId)
  }, '{}');`;
const battery = (id: string, userId: string): string =>
  `INSERT INTO user_batteries (id, user_id, model_name) VALUES (${lit(id)}, ${lit(userId)}, 'Model');`;
const rfq = (id: string, userId: string, orgId: string | null, projectId: string | null): string =>
  `INSERT INTO quote_requests (id, user_id, title, status, project_id, org_id) VALUES (${lit(id)}, ${lit(
    userId,
  )}, 'RFQ', 'draft', ${projectId === null ? "NULL" : lit(projectId)}, ${
    orgId === null ? "NULL" : lit(orgId)
  });`;

/**
 * Builds the FK-target stubs, the post-0091 `project_contexts` shape and the three target tables
 * (STRICT where production is STRICT), seeds the fixtures with foreign keys OFF, then applies the
 * migration under foreign_keys = ON.
 */
function applyMigration(opts: { anonymousOrg?: boolean } = {}): void {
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
      org_id TEXT REFERENCES organisations(id)
    );
    CREATE TABLE quote_requests (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT,
      status TEXT NOT NULL DEFAULT 'draft',
      project_id TEXT REFERENCES project_contexts(id),
      org_id TEXT REFERENCES organisations(id)
    ) STRICT;
    CREATE TABLE hybrid_simulations (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      project_context_id TEXT REFERENCES project_contexts(id),
      input_json TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      FOREIGN KEY (user_id) REFERENCES users(id)
    );
    CREATE TABLE user_batteries (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      model_name TEXT NOT NULL,
      FOREIGN KEY (user_id) REFERENCES users(id)
    ) STRICT;
  `);

  db.exec("PRAGMA foreign_keys = OFF");

  for (const id of [ALICE, KR, NOORG, STAFF, ANON]) {
    db.exec(`INSERT INTO users (id, email) VALUES (${lit(id)}, ${lit(`${id}@example.test`)});`);
  }

  for (const [orgId, userId] of [
    [ALICE_ORG, ALICE],
    [KR_ORG, KR],
    [STAFF_ORG, STAFF],
  ]) {
    db.exec(
      `INSERT INTO organisations (id, kind, personal_user_id) VALUES (${lit(orgId)}, 'personal', ${lit(userId)});`,
    );
  }
  db.exec(`INSERT INTO organisations (id, kind, personal_user_id) VALUES (${lit(ORG_KERERU)}, 'business', NULL);`);
  db.exec(`INSERT INTO organisations (id, kind, personal_user_id) VALUES (${lit(ORG_EBATT)}, 'operator', NULL);`);
  if (opts.anonymousOrg) {
    db.exec(
      `INSERT INTO organisations (id, kind, personal_user_id) VALUES ('org_u_anonymous', 'personal', ${lit(ANON)});`,
    );
  }

  db.exec(`INSERT INTO memberships (user_id, org_id, role, project_access) VALUES (${lit(KR)}, ${lit(ORG_KERERU)}, 'member', 'team');`);
  db.exec(`INSERT INTO memberships (user_id, org_id, role, project_access) VALUES (${lit(STAFF)}, ${lit(ORG_EBATT)}, 'admin', 'all');`);

  // Post-0091 project row: the project's org is explicit, and p-null is a project with no org.
  db.exec(`INSERT INTO project_contexts (id, user_id, org_id) VALUES ('p-alice', ${lit(ALICE)}, ${lit(ALICE_ORG)});`);
  db.exec(`INSERT INTO project_contexts (id, user_id, org_id) VALUES ('p-kr', ${lit(KR)}, ${lit(ORG_KERERU)});`);
  db.exec(`INSERT INTO project_contexts (id, user_id, org_id) VALUES ('p-null', ${lit(ALICE)}, NULL);`);

  // Simulations: personal fallback, project org first (A1), a project with no org, anonymous (A2),
  // a member of a business org (the personal org applies) and a user with no personal org.
  db.exec(sim("s-alice", ALICE, null));
  db.exec(sim("s-alice-kr", ALICE, "p-kr"));
  db.exec(sim("s-alice-nullproject", ALICE, "p-null"));
  db.exec(sim("s-anon", ANON, null));
  db.exec(sim("s-kr", KR, null));
  db.exec(sim("s-noorg", NOORG, null));

  db.exec(battery("b-alice", ALICE));
  db.exec(battery("b-kr", KR));
  db.exec(battery("b-noorg", NOORG));

  // RFQs: the 0087 gap (NULL drafts), an existing org (unchanged), an operator-stamped submit,
  // and an operator-stamped row with no personal org (unchanged).
  db.exec(rfq("q-alice-draft", ALICE, null, null));
  db.exec(rfq("q-alice-kr", ALICE, null, "p-kr"));
  db.exec(rfq("q-kr-draft", KR, null, null));
  db.exec(rfq("q-kr-owned", ALICE, ORG_KERERU, null));
  db.exec(rfq("q-alice-personal", ALICE, ALICE_ORG, null));
  db.exec(rfq("q-staff-ebatt", STAFF, ORG_EBATT, null));
  db.exec(rfq("q-noorg-ebatt", NOORG, ORG_EBATT, null));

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

describe("migration 0093: org_id on simulations and user batteries, RFQ gap fill (EBATT-681)", () => {
  it("should exist exactly once with a four-digit prefix and the _org-owned-rfqs-sims-batteries suffix", () => {
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^\d{4}_org-owned-rfqs-sims-batteries\.sql$/);
  });

  it("should be additive only: no DROP, no _new table, no CHECK, no CREATE TABLE and no quote_requests ALTER", () => {
    expect(flat).not.toMatch(/\bDROP\b/i);
    expect(flat).not.toMatch(/_new\b/i);
    expect(flat).not.toMatch(/CHECK\s*\(/i);
    expect(flat).not.toMatch(/CREATE TABLE/i);
    expect(flat).not.toMatch(/ALTER TABLE quote_requests\b/i);
  });

  it("should add org_id to both tables and create both indexes plus the three triggers", () => {
    for (const table of ["hybrid_simulations", "user_batteries"]) {
      const columns = rows(`SELECT name FROM pragma_table_info(${lit(table)})`);
      expect(columns.map((c) => c.name), `${table}.org_id is missing`).toContain("org_id");
    }

    const objects = rows(
      "SELECT name, type FROM sqlite_master WHERE name IN (" +
        "'idx_hybrid_simulations_org', 'idx_user_batteries_org', " +
        "'quote_requests_default_org', 'hybrid_simulations_default_org', 'user_batteries_default_org') " +
        "ORDER BY name",
    );
    expect(objects).toEqual([
      { name: "hybrid_simulations_default_org", type: "trigger" },
      { name: "idx_hybrid_simulations_org", type: "index" },
      { name: "idx_user_batteries_org", type: "index" },
      { name: "quote_requests_default_org", type: "trigger" },
      { name: "user_batteries_default_org", type: "trigger" },
    ]);
  });

  it("should backfill simulations from the project's org, else the owner's personal org (A1), skipping anonymous (A2) and including a business-org member", () => {
    expect(orgOf("hybrid_simulations", "s-alice")).toBe(ALICE_ORG);
    expect(orgOf("hybrid_simulations", "s-alice-kr")).toBe(ORG_KERERU);
    expect(orgOf("hybrid_simulations", "s-alice-nullproject")).toBe(ALICE_ORG);
    expect(orgOf("hybrid_simulations", "s-anon")).toBeNull();
    expect(orgOf("hybrid_simulations", "s-kr")).toBe(KR_ORG);
    expect(orgOf("hybrid_simulations", "s-noorg")).toBeNull();
  });

  it("should backfill user batteries to the owner's personal org, including a business-org member and leaving users with no personal org NULL", () => {
    expect(orgOf("user_batteries", "b-alice")).toBe(ALICE_ORG);
    expect(orgOf("user_batteries", "b-kr")).toBe(KR_ORG);
    expect(orgOf("user_batteries", "b-noorg")).toBeNull();
  });

  it("should fill the RFQ org gap and re-point operator-stamped rows, leaving existing orgs and rows with no org to take unchanged", () => {
    expect(orgOf("quote_requests", "q-alice-draft")).toBe(ALICE_ORG);
    expect(orgOf("quote_requests", "q-alice-kr")).toBe(ORG_KERERU);
    expect(orgOf("quote_requests", "q-kr-draft")).toBe(KR_ORG);
    expect(orgOf("quote_requests", "q-kr-owned")).toBe(ORG_KERERU);
    expect(orgOf("quote_requests", "q-alice-personal")).toBe(ALICE_ORG);
    expect(orgOf("quote_requests", "q-staff-ebatt")).toBe(STAFF_ORG);
    expect(orgOf("quote_requests", "q-noorg-ebatt")).toBe(ORG_EBATT);
  });

  it("should assign the documented org to inserts that do not name org_id, without overriding an explicit one", () => {
    db.exec(rfq("q-new-alice", ALICE, null, null));
    expect(orgOf("quote_requests", "q-new-alice")).toBe(ALICE_ORG);

    db.exec(rfq("q-new-kr-project", ALICE, null, "p-kr"));
    expect(orgOf("quote_requests", "q-new-kr-project")).toBe(ORG_KERERU);

    db.exec(rfq("q-new-explicit", ALICE, ORG_KERERU, null));
    expect(orgOf("quote_requests", "q-new-explicit")).toBe(ORG_KERERU);

    db.exec(sim("s-new-alice", ALICE, null));
    expect(orgOf("hybrid_simulations", "s-new-alice")).toBe(ALICE_ORG);

    db.exec(sim("s-new-kr-project", ALICE, "p-kr"));
    expect(orgOf("hybrid_simulations", "s-new-kr-project")).toBe(ORG_KERERU);

    db.exec(sim("s-new-anon", ANON, null));
    expect(orgOf("hybrid_simulations", "s-new-anon")).toBeNull();

    db.exec(sim("s-new-noorg", NOORG, null));
    expect(orgOf("hybrid_simulations", "s-new-noorg")).toBeNull();

    db.exec(battery("b-new-alice", ALICE));
    expect(orgOf("user_batteries", "b-new-alice")).toBe(ALICE_ORG);

    db.exec(
      `INSERT INTO user_batteries (id, user_id, model_name, org_id) VALUES ('b-new-explicit', ${lit(ALICE)}, 'Model', ${lit(ORG_KERERU)});`,
    );
    expect(orgOf("user_batteries", "b-new-explicit")).toBe(ORG_KERERU);
  });

  it("should change 0 rows when the four backfill UPDATEs are re-run (idempotence)", () => {
    expect(backfills).toHaveLength(4);
    const snapshot = (): Row[] => [
      ...rows("SELECT 'simulations' AS t, id, org_id FROM hybrid_simulations ORDER BY id"),
      ...rows("SELECT 'batteries' AS t, id, org_id FROM user_batteries ORDER BY id"),
      ...rows("SELECT 'rfqs' AS t, id, org_id FROM quote_requests ORDER BY id"),
    ];
    const before = snapshot();

    for (const statement of backfills) {
      db.exec(statement);
      expect(count("SELECT changes() AS n"), `re-run changed rows: ${statement.slice(0, 60)}`).toBe(0);
    }

    expect(snapshot()).toEqual(before);
  });

  it("should keep anonymous simulations NULL even if an organisations row names 'anonymous' as its personal user (A2)", () => {
    db.close();
    db = openSqlite(":memory:");
    applyMigration({ anonymousOrg: true });

    expect(orgOf("hybrid_simulations", "s-anon")).toBeNull();

    db.exec(sim("s-anon-variant", ANON, null));
    expect(orgOf("hybrid_simulations", "s-anon-variant")).toBeNull();
  });
});
