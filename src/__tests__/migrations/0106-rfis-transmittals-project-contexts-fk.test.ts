/**
 * EBATT-781 Sprint 4 (spec §6.3 M1–M8, amendments 3 and 10): migration 0106 rebuilds rfis and
 * transmittals so project_id references project_contexts(id), behind a zero-row guard.
 *
 * Harness: a real SQLite (node:sqlite) with stub parents, then 0020, 0021, 0033's ALTER on
 * transmittal_recipients and 0057, which is the comms schema 0106 meets. 0055 is NOT applied (it
 * rebuilds threads with columns from later migrations), so threads.project_id still references
 * project_workflows: every threads row here carries a project_workflows id, while the rfis row may
 * name a different project.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const sql = read("0106_rfis-transmittals-project-contexts-fk.sql");
const ddl = sql.replace(/--[^\n]*/g, "");
const statements = ddl
  .split(";")
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0);
const GUARD_INDEX = statements.findIndex((s) => s.startsWith("INSERT INTO _ebatt781_zero_rows"));

const PW = "pw-1";
const PC = "pc-1";
const ROLLBACK_RECIPE = `DROP TABLE IF EXISTS rfis_new;
DROP TABLE IF EXISTS transmittals_new;
DROP TABLE IF EXISTS _ebatt781_zero_rows;`;

function rows(db: SqliteDb, query: string): Row[] {
  return db.prepare(query).all().map((row) => ({ ...row }));
}

function names(db: SqliteDb, query: string): string[] {
  return rows(db, query).map((row) => String(row.name));
}

/** A fresh database holding the comms schema 0106 meets, with one parent row in each stub. */
function buildBase(): SqliteDb {
  const db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`CREATE TABLE project_workflows (id TEXT PRIMARY KEY);
CREATE TABLE project_contexts (id TEXT PRIMARY KEY);
CREATE TABLE doc_versions (id TEXT PRIMARY KEY);`);
  db.exec(read("0020_communications.sql"));
  db.exec(read("0021_rfis.sql"));
  db.exec("ALTER TABLE transmittal_recipients ADD COLUMN email_provider_message_id TEXT;");
  db.exec(read("0057_transmittals-superseded-at.sql"));
  db.exec(`INSERT INTO project_workflows (id) VALUES ('${PW}');
INSERT INTO project_contexts (id) VALUES ('${PC}');
INSERT INTO doc_versions (id) VALUES ('dv-1');
INSERT INTO threads (id, project_id, thread_type, subject, created_by)
  VALUES ('th-1', '${PW}', 'RFI', 's', 'u-1');
INSERT INTO messages (id, thread_id, project_id, direction, channel, from_party_id, body, created_by)
  VALUES ('m-1', 'th-1', '${PW}', 'INTERNAL', 'PORTAL', 'party-1', 'b', 'u-1');`);
  return db;
}

/** The one-transaction shape `wrangler d1 migrations apply` uses (wrangler 4.159.0). */
function applyAsTransaction(db: SqliteDb): void {
  try {
    db.exec(`BEGIN;\n${sql}\nCOMMIT;`);
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  }
}

/** The 0033a shape: each statement in its own implicit transaction. Returns the failing index. */
function applySplit(db: SqliteDb): { failedAt: number; error: Error } | null {
  for (const [index, statement] of statements.entries()) {
    try {
      db.exec(statement);
    } catch (error) {
      return { failedAt: index, error: error as Error };
    }
  }
  return null;
}

const fkTargets = (db: SqliteDb, table: string): string[] =>
  rows(db, `PRAGMA foreign_key_list(${table})`)
    .map((row) => `${String(row.from)}->${String(row.table)}(${String(row.to)})`)
    .sort();
const tableInfo = (db: SqliteDb, table: string): Row[] => rows(db, `PRAGMA table_info(${table})`);
const indexNames = (db: SqliteDb, table: string): string[] =>
  names(db, `SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = '${table}' ORDER BY name`);
const tableExists = (db: SqliteDb, table: string): boolean =>
  names(db, `SELECT name FROM sqlite_master WHERE type = 'table' AND name = '${table}'`).length === 1;

const insertRfi = (db: SqliteDb, id: string, project: string, status = "OPEN"): void =>
  db.exec(`INSERT INTO rfis (id, project_id, rfi_no, thread_id, title, status, raised_by_party_id)
    VALUES ('${id}', '${project}', 'RFI-${id}', 'th-1', 't', '${status}', 'party-1')`);
const insertTransmittal = (db: SqliteDb, id: string, project: string, purpose = "IFI"): void =>
  db.exec(`INSERT INTO transmittals (id, project_id, transmittal_no, subject, purpose_code, issued_by)
    VALUES ('${id}', '${project}', 'TX-${id}', 's', '${purpose}', 'u-1')`);

describe("migration 0106 file shape", () => {
  it("opens with the zero-row guard before the PRAGMA and names no project_workflows FK", () => {
    expect(GUARD_INDEX).toBe(1);
    expect(statements[0]).toMatch(/^CREATE TABLE _ebatt781_zero_rows \(n INTEGER NOT NULL CHECK \(n = 0\)\)$/);
    expect(statements[2]).toBe("DROP TABLE _ebatt781_zero_rows");
    expect(statements[3]).toBe("PRAGMA defer_foreign_keys = TRUE");
    expect(ddl).not.toMatch(/REFERENCES project_workflows/);
  });
});

describe.each([
  ["as one transaction", (db: SqliteDb): void => applyAsTransaction(db)],
  ["statement by statement (M7, the 0033a case)", (db: SqliteDb): void => expect(applySplit(db)).toBeNull()],
])("migration 0106 at zero rows, applied %s", (_mode, apply) => {
  function migrated(): { db: SqliteDb; before: Record<string, { info: Row[]; indexes: string[] }> } {
    const db = buildBase();
    const before = {
      rfis: { info: tableInfo(db, "rfis"), indexes: indexNames(db, "rfis") },
      transmittals: { info: tableInfo(db, "transmittals"), indexes: indexNames(db, "transmittals") },
    };
    apply(db);
    return { db, before };
  }

  it("M1: repoints project_id to project_contexts and keeps the other FKs", () => {
    const { db } = migrated();
    expect(fkTargets(db, "rfis")).toEqual(["project_id->project_contexts(id)", "thread_id->threads(id)"]);
    expect(fkTargets(db, "transmittals")).toEqual([
      "cover_message_id->messages(id)",
      "project_id->project_contexts(id)",
    ]);
    expect(tableExists(db, "_ebatt781_zero_rows")).toBe(false);
  });

  it("M2: table_info of both tables is identical before and after", () => {
    const { db, before } = migrated();
    expect(tableInfo(db, "rfis")).toEqual(before.rfis.info);
    expect(tableInfo(db, "transmittals")).toEqual(before.transmittals.info);
  });

  it("M3: index names (autoindexes included) and the partial-index predicate are unchanged", () => {
    const { db, before } = migrated();
    expect(indexNames(db, "rfis")).toEqual(before.rfis.indexes);
    expect(indexNames(db, "transmittals")).toEqual(before.transmittals.indexes);
    expect(indexNames(db, "rfis")).toEqual(["idx_rfis_project", "sqlite_autoindex_rfis_1", "sqlite_autoindex_rfis_2"]);
    const [partial] = rows(db, "SELECT sql FROM sqlite_master WHERE name = 'idx_transmittals_pending_response'");
    expect(String(partial.sql)).toMatch(/WHERE\s+superseded_at IS NULL\s*$/);
  });

  it("M4: CHECKs and UNIQUEs still reject bad rows", () => {
    const { db } = migrated();
    expect(() => insertRfi(db, "r-bad", PC, "BAD")).toThrow(/CHECK constraint failed/);
    expect(() => insertTransmittal(db, "t-bad", PC, "XYZ")).toThrow(/CHECK constraint failed/);
    insertRfi(db, "r-1", PC);
    expect(() =>
      db.exec(`INSERT INTO rfis (id, project_id, rfi_no, thread_id, title, raised_by_party_id)
        VALUES ('r-2', '${PC}', 'RFI-r-1', 'th-1', 't', 'party-1')`),
    ).toThrow(/UNIQUE constraint failed/);
    insertTransmittal(db, "t-1", PC);
    expect(() =>
      db.exec(`INSERT INTO transmittals (id, project_id, transmittal_no, subject, purpose_code, issued_by)
        VALUES ('t-2', '${PC}', 'TX-t-1', 's', 'IFI', 'u-1')`),
    ).toThrow(/UNIQUE constraint failed/);
  });

  it("M5: a project_contexts id is admitted and a project_workflows id is rejected", () => {
    const { db } = migrated();
    insertRfi(db, "r-pc", PC);
    insertTransmittal(db, "t-pc", PC);
    expect(() => insertRfi(db, "r-pw", PW)).toThrow(/FOREIGN KEY constraint failed/);
    expect(() => insertTransmittal(db, "t-pw", PW)).toThrow(/FOREIGN KEY constraint failed/);
  });

  it("M6: children bind to the rebuilt parents and an orphan child is rejected", () => {
    const { db } = migrated();
    insertRfi(db, "r-1", PC);
    insertTransmittal(db, "t-1", PC);
    db.exec(`INSERT INTO rfi_links (id, rfi_id, version_id, link_type) VALUES ('l-1', 'r-1', 'dv-1', 'REFERENCE');
INSERT INTO rfi_responses (id, rfi_id, message_id, responded_by_party_id) VALUES ('rr-1', 'r-1', 'm-1', 'party-1');
INSERT INTO transmittal_items (id, transmittal_id, version_id, required_action) VALUES ('ti-1', 't-1', 'dv-1', 'REVIEW');
INSERT INTO transmittal_recipients (id, transmittal_id, party_id, delivery_method) VALUES ('tr-1', 't-1', 'party-1', 'PORTAL');
INSERT INTO transmittal_acks (id, recipient_id) VALUES ('ta-1', 'tr-1');`);
    expect(() =>
      db.exec("INSERT INTO rfi_links (id, rfi_id, version_id, link_type) VALUES ('l-2', 'r-missing', 'dv-1', 'REFERENCE')"),
    ).toThrow(/FOREIGN KEY constraint failed/);
    expect(() =>
      db.exec(
        "INSERT INTO transmittal_items (id, transmittal_id, version_id, required_action) VALUES ('ti-2', 't-missing', 'dv-1', 'REVIEW')",
      ),
    ).toThrow(/FOREIGN KEY constraint failed/);
    expect(rows(db, "PRAGMA foreign_key_check")).toEqual([]);
  });
});

describe("M8: the zero-row guard stops a populated apply", () => {
  function populated(): SqliteDb {
    const db = buildBase();
    insertRfi(db, "r-old", PW);
    return db;
  }

  function expectUntouched(db: SqliteDb): void {
    expect(rows(db, "SELECT id FROM rfis")).toEqual([{ id: "r-old" }]);
    expect(fkTargets(db, "rfis")).toContain("project_id->project_workflows(id)");
    expect(tableExists(db, "rfis_new")).toBe(false);
    expect(tableExists(db, "transmittals_new")).toBe(false);
  }

  it("(a) statement by statement: fails at the guard INSERT and the rollback recipe drops the guard table", () => {
    const db = populated();
    const failure = applySplit(db);
    expect(failure?.error.message).toMatch(/CHECK constraint failed/);
    expect(failure?.failedAt).toBe(GUARD_INDEX);
    expectUntouched(db);
    expect(tableExists(db, "_ebatt781_zero_rows")).toBe(true);
    db.exec(ROLLBACK_RECIPE);
    expect(tableExists(db, "_ebatt781_zero_rows")).toBe(false);
    expectUntouched(db);
  });

  it("(b) as one transaction: fails at the guard and ROLLBACK leaves no table behind", () => {
    const db = populated();
    expect(() => applyAsTransaction(db)).toThrow(/CHECK constraint failed/);
    expectUntouched(db);
    expect(tableExists(db, "_ebatt781_zero_rows")).toBe(false);
  });
});
