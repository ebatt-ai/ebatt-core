/**
 * EBATT-925 Sprint 2: the project-document-page-texts migration adds one table and one index.
 * Additive only: no CHECK (the 0081 house rule), no DROP, no ALTER, no UPDATE, no INSERT,
 * no seed.
 *
 * Real SQLite (`openSqlite(":memory:")`) in the 0126/0127 composition style; the migration is
 * located by the `project-document-page-texts` suffix so a renumber is a rename, not an edit.
 * Does NOT prove production state (the operator applies the migration remotely).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const sql = migration("project-document-page-texts");
/** Comment-stripped SQL, for the "additive only" assertions. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const COLUMNS = [
  "upload_id", "page", "tenant_id", "org_id", "text", "has_text_layer", "char_count", "created_at",
];

let db: SqliteDb;
const rows = (query: string): Row[] => db.prepare(query).all();

const insertPage = (uploadId: string, page: number, orgId: string | null = null): void => {
  db.exec(
    `INSERT INTO project_document_page_texts
       (upload_id, page, tenant_id, org_id, text, has_text_layer, char_count)
     VALUES ('${uploadId}', ${page}, 'ebatt', ${orgId === null ? "NULL" : `'${orgId}'`},
             'page text', 1, 9)`,
  );
};

beforeEach(() => {
  db = openSqlite(":memory:");
  // The migration's stated D1 mode: the organisations reference is documentation-only.
  db.exec("PRAGMA foreign_keys = OFF");
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-925 — project-document-page-texts migration", () => {
  it("1: the table exists and its stored SQL ends with STRICT", () => {
    const master = rows(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'project_document_page_texts'",
    )[0];
    expect(master, "project_document_page_texts missing from sqlite_master").toBeDefined();
    expect(String(master?.sql ?? "").trim().endsWith("STRICT")).toBe(true);
  });

  it("2: the table lists exactly the §6.1 columns, in order", () => {
    expect(rows("PRAGMA table_info(project_document_page_texts)").map((row) => String(row.name)))
      .toEqual(COLUMNS);
  });

  it("3: the NOT NULL flags, org_id nullability and the created_at default are as specified", () => {
    const info = rows("PRAGMA table_info(project_document_page_texts)");
    const byName = new Map(info.map((row) => [String(row.name), row]));
    for (const column of COLUMNS) {
      const notNull = column === "org_id" ? 0 : 1;
      expect(Number(byName.get(column)?.notnull), column).toBe(notNull);
    }
    expect(String(byName.get("created_at")?.dflt_value)).toMatch(/unixepoch\(\)/i);
  });

  it("4: the primary key is (upload_id, page)", () => {
    const info = rows("PRAGMA table_info(project_document_page_texts)");
    const pk = info
      .filter((row) => Number(row.pk) > 0)
      .sort((a, b) => Number(a.pk) - Number(b.pk))
      .map((row) => [String(row.name), Number(row.pk)]);
    expect(pk).toEqual([["upload_id", 1], ["page", 2]]);
  });

  it("5: the index idx_pdpt_upload covers upload_id", () => {
    const indexes = rows("PRAGMA index_list(project_document_page_texts)");
    const index = indexes.find((row) => String(row.name) === "idx_pdpt_upload");
    expect(index, "idx_pdpt_upload missing").toBeDefined();
    expect(rows("PRAGMA index_info(idx_pdpt_upload)").map((row) => String(row.name))).toEqual([
      "upload_id",
    ]);
  });

  it("6: the migration is additive only", () => {
    for (const forbidden of [/\bCHECK\b/i, /\bDROP\b/i, /\bALTER\b/i, /\bUPDATE\b/i, /\bINSERT\b/i]) {
      expect(flat).not.toMatch(forbidden);
    }
  });

  it("7: a fresh migration leaves the table empty", () => {
    expect(Number(rows("SELECT count(*) AS n FROM project_document_page_texts")[0]?.n)).toBe(0);
  });

  it("8: a duplicate (upload_id, page) throws; two different pages insert", () => {
    insertPage("u1", 1);
    insertPage("u1", 2);
    expect(() => insertPage("u1", 1)).toThrow();
    expect(Number(rows("SELECT count(*) AS n FROM project_document_page_texts")[0]?.n)).toBe(2);
  });
});
