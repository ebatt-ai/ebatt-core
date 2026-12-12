/**
 * EBATT-795 Sprint 1 (spec §8, T1–T10): migration 0110 rebuilds rfi_links, rfi_responses,
 * transmittal_items, transmittal_recipients and transmittal_acks with the eight foreign keys
 * 0020/0021 declare, behind a zero-row guard. Two real-SQLite (node:sqlite) shapes: production's
 * (the five tables with their REFERENCES clauses stripped, the drift this spec repairs) and
 * migration-built (0020, 0021, 0033's ALTER on transmittal_recipients, 0057). A fresh database
 * already has the keys, so only the stripped fixture can prove the rebuild.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const read = (file: string): string => readFileSync(join(dir, file), "utf-8");
const sql = read("0110_five-comms-child-tables-foreign-keys.sql");
const ddl = sql.replace(/--[^\n]*/g, "");
const statements = ddl.split(";").map((s) => s.trim()).filter((s) => s.length > 0);
const GUARD_INDEX = statements.findIndex((s) => s.startsWith("INSERT INTO _ebatt795_zero_rows"));

const TABLES = ["rfi_links", "rfi_responses", "transmittal_items", "transmittal_recipients", "transmittal_acks"] as const;

const EXPECTED_KEYS: Record<string, string[]> = {
  rfi_links: ["rfi_id->rfis(id)", "version_id->doc_versions(id)"],
  rfi_responses: ["message_id->messages(id)", "rfi_id->rfis(id)"],
  transmittal_items: ["transmittal_id->transmittals(id)", "version_id->doc_versions(id)"],
  transmittal_recipients: ["transmittal_id->transmittals(id)"],
  transmittal_acks: ["recipient_id->transmittal_recipients(id)"],
};

const EXPECTED_INDEXES: Record<string, string[]> = {
  rfi_links: ["idx_rfi_links_rfi", "sqlite_autoindex_rfi_links_1"],
  rfi_responses: ["idx_rfi_responses_message", "idx_rfi_responses_rfi", "sqlite_autoindex_rfi_responses_1"],
  transmittal_items: ["idx_transmittal_items_transmittal", "sqlite_autoindex_transmittal_items_1"],
  transmittal_recipients: ["idx_transmittal_recipients_transmittal", "sqlite_autoindex_transmittal_recipients_1"],
  transmittal_acks: ["idx_transmittal_acks_recipient", "sqlite_autoindex_transmittal_acks_1"],
};

const ROLLBACK_RECIPE = `DROP TABLE IF EXISTS rfi_links_new;
DROP TABLE IF EXISTS rfi_responses_new;
DROP TABLE IF EXISTS transmittal_items_new;
DROP TABLE IF EXISTS transmittal_recipients_new;
DROP TABLE IF EXISTS transmittal_acks_new;
DROP TABLE IF EXISTS _ebatt795_zero_rows;`;

/** The five tables as production stores them: same columns/CHECKs/defaults, no REFERENCES. */
const PRODUCTION_CHILD_DDL = `
CREATE TABLE rfi_links (id TEXT PRIMARY KEY, rfi_id TEXT NOT NULL, version_id TEXT NOT NULL,
  link_type TEXT NOT NULL CHECK(link_type IN ('REFERENCE','AFFECTED','CLARIFIES'))) STRICT;
CREATE TABLE rfi_responses (id TEXT PRIMARY KEY, rfi_id TEXT NOT NULL, message_id TEXT NOT NULL,
  responded_at INTEGER NOT NULL DEFAULT (unixepoch()), responded_by_party_id TEXT NOT NULL,
  response_status TEXT NOT NULL DEFAULT 'OFFICIAL'
    CHECK(response_status IN ('OFFICIAL','DRAFT','SUPERSEDED'))) STRICT;
CREATE TABLE transmittal_items (id TEXT PRIMARY KEY, transmittal_id TEXT NOT NULL,
  version_id TEXT NOT NULL, required_action TEXT NOT NULL
    CHECK(required_action IN ('REVIEW','APPROVE','INFORMATION','QUOTATION'))) STRICT;
CREATE TABLE transmittal_recipients (id TEXT PRIMARY KEY, transmittal_id TEXT NOT NULL,
  party_id TEXT NOT NULL, delivery_method TEXT NOT NULL CHECK(delivery_method IN ('PORTAL','EMAIL')),
  delivered_at INTEGER, email_provider_message_id TEXT) STRICT;
CREATE TABLE transmittal_acks (id TEXT PRIMARY KEY, recipient_id TEXT NOT NULL,
  ack_status TEXT NOT NULL DEFAULT 'PENDING'
    CHECK(ack_status IN ('PENDING','ACKED','REJECTED','NO_RESPONSE')),
  acked_at INTEGER, acked_by TEXT, ack_notes TEXT) STRICT;
CREATE INDEX idx_rfi_links_rfi ON rfi_links(rfi_id);
CREATE INDEX idx_rfi_responses_rfi ON rfi_responses(rfi_id);
CREATE INDEX idx_rfi_responses_message ON rfi_responses(message_id);
CREATE INDEX idx_transmittal_items_transmittal ON transmittal_items(transmittal_id);
CREATE INDEX idx_transmittal_recipients_transmittal ON transmittal_recipients(transmittal_id);
CREATE INDEX idx_transmittal_acks_recipient ON transmittal_acks(recipient_id);
`;

function rows(db: SqliteDb, query: string): Row[] {
  return db.prepare(query).all().map((row) => ({ ...row }));
}

function names(db: SqliteDb, query: string): string[] {
  return rows(db, query).map((row) => String(row.name));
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
const schemaSnapshot = (db: SqliteDb): Row[] =>
  rows(db, "SELECT name, sql FROM sqlite_master ORDER BY name");

/** A database whose five child tables have no REFERENCES clause, as production stores them. */
function buildProductionShape(): SqliteDb {
  const db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`CREATE TABLE rfis (id TEXT PRIMARY KEY);
CREATE TABLE transmittals (id TEXT PRIMARY KEY);
CREATE TABLE doc_versions (id TEXT PRIMARY KEY);
CREATE TABLE messages (id TEXT PRIMARY KEY);`);
  db.exec(PRODUCTION_CHILD_DDL);
  return db;
}

/** The schema a from-scratch database reaches 0110 with: 0020, 0021, 0033's ALTER, 0057. */
function buildMigrationShape(): SqliteDb {
  const db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(`CREATE TABLE project_workflows (id TEXT PRIMARY KEY);
CREATE TABLE doc_versions (id TEXT PRIMARY KEY);`);
  db.exec(read("0020_communications.sql"));
  db.exec(read("0021_rfis.sql"));
  db.exec("ALTER TABLE transmittal_recipients ADD COLUMN email_provider_message_id TEXT;");
  db.exec(read("0057_transmittals-superseded-at.sql"));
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

function expectKeysAndCleanCheck(db: SqliteDb): void {
  const total = TABLES.reduce((n, table) => n + fkTargets(db, table).length, 0);
  expect(total).toBe(8);
  for (const table of TABLES) expect(fkTargets(db, table)).toEqual(EXPECTED_KEYS[table]);
  expect(rows(db, "PRAGMA foreign_key_check")).toEqual([]);
}

function expectNoNewTables(db: SqliteDb): void {
  for (const table of TABLES) expect(tableExists(db, `${table}_new`)).toBe(false);
}

function expectNoLeftovers(db: SqliteDb): void {
  expectNoNewTables(db);
  expect(tableExists(db, "_ebatt795_zero_rows")).toBe(false);
}

describe("migration 0110 file shape", () => {
  it("T1: opens with the zero-row guard, then the pragma, and declares five STRICT rebuilds", () => {
    expect(statements).toHaveLength(30);
    expect(GUARD_INDEX).toBe(1);
    expect(statements[0]).toMatch(/^CREATE TABLE _ebatt795_zero_rows \(n INTEGER NOT NULL CHECK \(n = 0\)\)$/);
    expect(statements[2]).toBe("DROP TABLE _ebatt795_zero_rows");
    expect(statements[3]).toBe("PRAGMA defer_foreign_keys = TRUE");
    expect(ddl).not.toMatch(/REFERENCES project_workflows/);
    expect(ddl.match(/CREATE TABLE \w+_new \([\s\S]*?\) STRICT;/g)).toHaveLength(5);
  });
});

describe("migration 0110 on a production-shaped database at zero rows", () => {
  it("T2: restores the eight declared keys and leaves foreign_key_check empty", () => {
    const db = buildProductionShape();
    applyAsTransaction(db);
    expectKeysAndCleanCheck(db);
  });

  it("T3: table_info and index names are unchanged, and match the migration-built shape", () => {
    const db = buildProductionShape();
    const before = Object.fromEntries(
      TABLES.map((table) => [table, { info: tableInfo(db, table), indexes: indexNames(db, table) }]),
    );
    applyAsTransaction(db);
    const fresh = buildMigrationShape();
    for (const table of TABLES) {
      expect(tableInfo(db, table)).toEqual(before[table].info);
      expect(tableInfo(db, table)).toEqual(tableInfo(fresh, table));
      expect(indexNames(db, table)).toEqual(before[table].indexes);
      expect(indexNames(db, table)).toEqual(EXPECTED_INDEXES[table]);
    }
  });

  it("T4: leaves no _new or guard table and still rejects CHECK violations", () => {
    const db = buildProductionShape();
    applyAsTransaction(db);
    expectNoLeftovers(db);
    db.exec(`INSERT INTO rfis (id) VALUES ('r-1');
INSERT INTO transmittals (id) VALUES ('t-1');
INSERT INTO doc_versions (id) VALUES ('dv-1');`);
    expect(() =>
      db.exec("INSERT INTO rfi_links (id, rfi_id, version_id, link_type) VALUES ('l-bad', 'r-1', 'dv-1', 'BAD')"),
    ).toThrow(/CHECK constraint failed/);
    expect(() =>
      db.exec(
        "INSERT INTO transmittal_recipients (id, transmittal_id, party_id, delivery_method) VALUES ('tr-bad', 't-1', 'p-1', 'BAD')",
      ),
    ).toThrow(/CHECK constraint failed/);
  });

  it("T5: rejects an orphan rfi_links row and an orphan transmittal_acks row", () => {
    const db = buildProductionShape();
    applyAsTransaction(db);
    db.exec(`INSERT INTO doc_versions (id) VALUES ('dv-1');
INSERT INTO messages (id) VALUES ('m-1');`);
    expect(() =>
      db.exec(
        "INSERT INTO rfi_links (id, rfi_id, version_id, link_type) VALUES ('l-1', 'r-missing', 'dv-1', 'REFERENCE')",
      ),
    ).toThrow(/FOREIGN KEY constraint failed/);
    expect(() =>
      db.exec("INSERT INTO transmittal_acks (id, recipient_id) VALUES ('ta-1', 'tr-missing')"),
    ).toThrow(/FOREIGN KEY constraint failed/);
  });

  it("T7: statement-by-statement apply succeeds and still yields the keys", () => {
    const db = buildProductionShape();
    expect(applySplit(db)).toBeNull();
    expectKeysAndCleanCheck(db);
    expectNoLeftovers(db);
  });
});

describe("migration 0110 on a migration-built database", () => {
  it("T6: is a no-op in effect — keys, shape and indexes match", () => {
    const db = buildMigrationShape();
    const before = Object.fromEntries(
      TABLES.map((table) => [table, { info: tableInfo(db, table), indexes: indexNames(db, table) }]),
    );
    applyAsTransaction(db);
    expectKeysAndCleanCheck(db);
    for (const table of TABLES) {
      expect(tableInfo(db, table)).toEqual(before[table].info);
      expect(indexNames(db, table)).toEqual(before[table].indexes);
    }
    expectNoLeftovers(db);
  });
});

describe("migration 0110 zero-row guard", () => {
  it("T8: statement-by-statement, fails at the guard INSERT and the rollback recipe restores the schema", () => {
    const db = buildProductionShape();
    db.exec("INSERT INTO transmittal_acks (id, recipient_id) VALUES ('ta-seeded', 'tr-missing')");
    const before = schemaSnapshot(db);
    const failure = applySplit(db);
    expect(failure?.failedAt).toBe(GUARD_INDEX);
    expect(failure?.error.message).toMatch(/CHECK constraint failed/);
    expectNoNewTables(db);
    // A split failure leaves the guard table behind; the header's recipe removes it.
    expect(tableExists(db, "_ebatt795_zero_rows")).toBe(true);
    db.exec(ROLLBACK_RECIPE);
    expect(schemaSnapshot(db)).toEqual(before);
  });

  it("T9: as one transaction, ROLLBACK leaves a byte-identical schema", () => {
    const db = buildProductionShape();
    db.exec("INSERT INTO transmittal_acks (id, recipient_id) VALUES ('ta-seeded', 'tr-missing')");
    const before = schemaSnapshot(db);
    expect(() => db.exec(`BEGIN;\n${sql}\nCOMMIT;`)).toThrow(/CHECK constraint failed/);
    db.exec("ROLLBACK");
    expect(schemaSnapshot(db)).toEqual(before);
    expectNoLeftovers(db);
  });

  it("T10: refuses a row in each of the five tables in turn", () => {
    const seeds: Record<string, string> = {
      rfi_links:
        "INSERT INTO rfi_links (id, rfi_id, version_id, link_type) VALUES ('l-seeded', 'r-1', 'dv-1', 'REFERENCE')",
      rfi_responses:
        "INSERT INTO rfi_responses (id, rfi_id, message_id, responded_by_party_id) VALUES ('rr-seeded', 'r-1', 'm-1', 'p-1')",
      transmittal_items:
        "INSERT INTO transmittal_items (id, transmittal_id, version_id, required_action) VALUES ('ti-seeded', 't-1', 'dv-1', 'REVIEW')",
      transmittal_recipients:
        "INSERT INTO transmittal_recipients (id, transmittal_id, party_id, delivery_method) VALUES ('tr-seeded', 't-1', 'p-1', 'PORTAL')",
      transmittal_acks:
        "INSERT INTO transmittal_acks (id, recipient_id) VALUES ('ta-seeded', 'tr-seeded')",
    };
    for (const table of TABLES) {
      const db = buildProductionShape();
      db.exec(seeds[table]);
      const before = schemaSnapshot(db);
      expect(() => applyAsTransaction(db)).toThrow(/CHECK constraint failed/);
      expect(schemaSnapshot(db)).toEqual(before);
      expectNoLeftovers(db);
    }
  });
});
