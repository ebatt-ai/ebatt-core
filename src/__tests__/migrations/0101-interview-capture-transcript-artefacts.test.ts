/**
 * EBATT-701 Sprint 2: migration 0101 adds `interview_messages` and `interview_artefacts` (PRD §7.2,
 * §7.8, §7.10) with their named indexes, including amendment A3's `idx_interview_artefacts_response`.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts) with
 * `PRAGMA foreign_keys = ON` — openSqlite sets only the busy timeout. The real 0100 migration runs
 * first because 0101's foreign keys name its tables.
 *
 * Proves: the two tables and their columns in §6.2 order, the four named indexes, the additive-only
 * shape (no DROP/CHECK/ALTER TABLE/users FK), §6.2's defaults, the two interview foreign keys and
 * both unique keys. Does NOT prove: the wrangler local apply (the builder gate runs it) or production
 * state (the owner applies 0101 remotely — `migrations/` is a frozen path).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");

/** The migration by suffix: an A1 renumber is a rename, not an edit to this file. */
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const coreSql = migration("interview-capture-core");
const sql = migration("interview-capture-transcript-artefacts");
/** Comment-stripped SQL: the migration's own header comment contains the words DROP and CHECK. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** The two tables and their columns in §6.2 order. */
const TABLE_COLUMNS: Record<string, readonly string[]> = {
  interview_messages: [
    "id", "response_id", "seq", "role", "content", "model_id", "tool_calls_json", "created_at",
  ],
  interview_artefacts: [
    "id", "respondent_id", "response_id", "question_id", "r2_key", "file_name", "content_type",
    "size_bytes", "sha256", "description", "uploaded_by", "status", "created_at",
  ],
};

/** The four named indexes on the two new tables (A3's plain response_id index included). */
const INDEX_NAMES = [
  "idx_interview_artefacts_r2_key",
  "idx_interview_artefacts_respondent",
  "idx_interview_artefacts_response",
  "idx_interview_messages_response_seq",
];

let db: SqliteDb;
const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));
const tableInfo = (table: string): Row[] => rows(`PRAGMA table_info(${table})`);

const insertCohort = (id: string): void => {
  db.exec(`INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${id}', 'invited', 'A4', 'Cohort ${id}', 'user_op')`);
};
const insertRespondent = (id: string, cohortId: string): void => {
  db.exec(`INSERT INTO interview_respondents (id, cohort_id, source)
    VALUES ('${id}', '${cohortId}', 'operator_entry')`);
};
const insertResponse = (id: string, respondentId: string): void => {
  db.exec(`INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version)
    VALUES ('${id}', '${respondentId}', 'A4', 'A4@1')`);
};
const insertMessage = (id: string, responseId: string, seq: number): void => {
  db.exec(`INSERT INTO interview_messages (id, response_id, seq, role, content)
    VALUES ('${id}', '${responseId}', ${seq}, 'respondent', 'message ${id}')`);
};
const insertArtefact = (id: string, respondentId: string, r2Key: string): void => {
  db.exec(`INSERT INTO interview_artefacts
    (id, respondent_id, r2_key, file_name, content_type, size_bytes, sha256)
    VALUES ('${id}', '${respondentId}', '${r2Key}', 'file.pdf', 'application/pdf', 10, 'abc')`);
};

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(coreSql);
  db.exec(sql);
});
afterEach(() => {
  db.close();
});

describe("migration 0101: interview transcript and artefacts (EBATT-701)", () => {
  it("1: creates exactly the two tables with the §6.2 columns in order", () => {
    const tables = rows(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('interview_messages', 'interview_artefacts') ORDER BY name",
    ).map((row) => String(row.name));
    expect(tables).toEqual(Object.keys(TABLE_COLUMNS).sort());
    for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
      expect(tableInfo(table).map((info) => String(info.name)), table).toEqual([...columns]);
    }
  });

  it("2: is additive only — 2 tables, 4 named indexes, no DROP/CHECK/ALTER TABLE/users FK", () => {
    expect(flat.match(/CREATE TABLE /g) ?? []).toHaveLength(2);
    expect(flat.match(/CREATE (?:UNIQUE )?INDEX /g) ?? []).toHaveLength(4);
    expect(flat).not.toMatch(/\bDROP\b/);
    expect(flat).not.toMatch(/\bCHECK\s*\(/);
    expect(flat).not.toMatch(/\bALTER TABLE\b/);
    expect(flat).not.toMatch(/REFERENCES\s+users\b/);
    expect(flat).not.toMatch(/\bON DELETE\b/);

    const referenceTargets = [...flat.matchAll(/REFERENCES\s+([a-z_]+)/g)].map((m) => m[1]);
    expect(referenceTargets).toEqual([
      "interview_responses",
      "interview_respondents",
      "interview_responses",
    ]);

    const indexes = rows(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' AND tbl_name IN ('interview_messages', 'interview_artefacts') ORDER BY name",
    ).map((row) => String(row.name));
    expect(indexes).toEqual(INDEX_NAMES);

    const unique = String(
      rows("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_interview_artefacts_r2_key'")[0]
        .sql,
    );
    expect(unique).toContain("CREATE UNIQUE INDEX");
    const response = String(
      rows("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_interview_artefacts_response'")[0]
        .sql,
    );
    expect(response.replace(/\s+/g, " ")).toBe(
      "CREATE INDEX idx_interview_artefacts_response ON interview_artefacts(response_id)",
    );
  });

  it("3: applies §6.2's defaults to both new tables", () => {
    const messagesDefault = tableInfo("interview_messages").find((info) => info.name === "created_at");
    expect(messagesDefault?.dflt_value).toBe("datetime('now')");
    const artefactInfo = tableInfo("interview_artefacts");
    expect(artefactInfo.find((info) => info.name === "status")?.dflt_value).toBe("'stored'");
    expect(artefactInfo.find((info) => info.name === "created_at")?.dflt_value).toBe("datetime('now')");

    insertCohort("icoh_1");
    insertRespondent("ir_1", "icoh_1");
    insertResponse("ires_1", "ir_1");
    insertMessage("imsg_1", "ires_1", 1);
    insertArtefact("iart_1", "ir_1", "interview-artefacts/ir_1/iart_1");

    const artefact = rows("SELECT status, created_at FROM interview_artefacts WHERE id = 'iart_1'")[0];
    expect(artefact.status).toBe("stored");
    expect(artefact.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    const message = rows("SELECT created_at FROM interview_messages WHERE id = 'imsg_1'")[0];
    expect(message.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("4: refuses a message whose response_id names no response", () => {
    expect(() => insertMessage("imsg_orphan", "ires_missing", 1)).toThrow(
      /FOREIGN KEY constraint failed/,
    );
  });

  it("5: refuses an artefact whose respondent_id names no respondent", () => {
    expect(() => insertArtefact("iart_orphan", "ir_missing", "interview-artefacts/ir_missing/x")).toThrow(
      /FOREIGN KEY constraint failed/,
    );
  });

  it("6: enforces the unique keys on (response_id, seq) and r2_key, and the FKs stay clean", () => {
    insertCohort("icoh_1");
    insertRespondent("ir_1", "icoh_1");
    insertResponse("ires_1", "ir_1");
    insertMessage("imsg_1", "ires_1", 1);
    expect(() => insertMessage("imsg_2", "ires_1", 1)).toThrow(
      /UNIQUE constraint failed: interview_messages\.response_id, interview_messages\.seq/,
    );
    // The next seq and a second response with seq 1 are both allowed.
    expect(() => insertMessage("imsg_2", "ires_1", 2)).not.toThrow();
    insertRespondent("ir_2", "icoh_1");
    insertResponse("ires_2", "ir_2");
    expect(() => insertMessage("imsg_3", "ires_2", 1)).not.toThrow();

    insertArtefact("iart_1", "ir_1", "interview-artefacts/ir_1/iart_1");
    expect(() => insertArtefact("iart_2", "ir_1", "interview-artefacts/ir_1/iart_1")).toThrow(
      /UNIQUE constraint failed: interview_artefacts\.r2_key/,
    );
    expect(() => insertArtefact("iart_2", "ir_1", "interview-artefacts/ir_1/iart_2")).not.toThrow();
    expect(rows("PRAGMA foreign_key_check")).toEqual([]);
  });
});
