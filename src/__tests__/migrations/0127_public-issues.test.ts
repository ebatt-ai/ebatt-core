/**
 * EBATT-921 Sprint 1: the public-issues migration adds the three public-issue tables and one
 * index. Additive only: no CHECK (the 0081 house rule), no DROP, no ALTER, no UPDATE, no INSERT,
 * no seed.
 *
 * Real SQLite (`openSqlite(":memory:")`) in the 0126 composition style; the migration is located by
 * the `public-issues` suffix so a renumber is a rename, not an edit. Does NOT prove production state
 * (the operator applies the migration remotely).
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

const sql = migration("public-issues");
/** Comment-stripped SQL, for the "additive only" assertions. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

const ISSUE_COLUMNS = [
  "ref", "source", "issue_number", "kind", "origin", "area", "title_public", "detail_public",
  "detail_shown", "state", "visibility", "operator_override", "opened_at", "closed_at",
  "synced_at", "content_hash",
];
const SOURCE_COLUMNS = [
  "source", "owner", "repo", "prefix", "notice_live_at", "backlog_released", "last_synced_at",
];
const TERM_COLUMNS = ["term", "kind"];

let db: SqliteDb;
const rows = (query: string): Row[] => db.prepare(query).all();

const insertSource = (source = "src_1"): void => {
  db.exec(
    `INSERT INTO public_issue_sources (source, owner, repo, prefix)
     VALUES ('${source}', 'owner_1', 'repo_1', 'E')`,
  );
};

const insertIssue = (ref: string, source = "src_1", issueNumber = 1): void => {
  db.exec(
    `INSERT INTO public_issues
       (ref, source, issue_number, kind, origin, title_public, state, visibility, opened_at,
        synced_at, content_hash)
     VALUES ('${ref}', '${source}', ${issueNumber}, 'fault', 'internal', 'A title', 'Logged',
             'shown', '2026-12-01T00:00:00Z', '2026-12-02T00:00:00Z', 'hash_1')`,
  );
};

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec(sql);
});

afterEach(() => {
  db.close();
});

describe("EBATT-921 — public-issues migration tables", () => {
  it("1: the three tables exist and each stored SQL ends with STRICT", () => {
    for (const table of ["public_issue_sources", "public_issues", "redaction_terms"]) {
      const master = rows(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = '${table}'`)[0];
      expect(master, `${table} missing from sqlite_master`).toBeDefined();
      expect(String(master?.sql ?? "").trim().endsWith("STRICT")).toBe(true);
    }
  });

  it("2: each table lists exactly its interface columns, in order", () => {
    expect(rows("PRAGMA table_info(public_issues)").map((row) => String(row.name))).toEqual(ISSUE_COLUMNS);
    expect(rows("PRAGMA table_info(public_issue_sources)").map((row) => String(row.name))).toEqual(
      SOURCE_COLUMNS,
    );
    expect(rows("PRAGMA table_info(redaction_terms)").map((row) => String(row.name))).toEqual(
      TERM_COLUMNS,
    );
  });

  it("3: the migration is additive only", () => {
    for (const forbidden of [/\bCHECK\b/i, /\bDROP\b/i, /\bALTER\b/i, /\bUPDATE\b/i, /\bINSERT\b/i]) {
      expect(flat).not.toMatch(forbidden);
    }
  });

  it("4: a fresh migration leaves each table empty", () => {
    for (const table of ["public_issue_sources", "public_issues", "redaction_terms"]) {
      expect(Number(rows(`SELECT count(*) AS n FROM ${table}`)[0]?.n)).toBe(0);
    }
  });

  it("5: no column of the three tables names an email, a user or a URL (guard 2)", () => {
    for (const table of ["public_issue_sources", "public_issues", "redaction_terms"]) {
      for (const row of rows(`PRAGMA table_info(${table})`)) {
        expect(String(row.name)).not.toMatch(/email|user|url/i);
      }
    }
  });

  it("6: defaults fill in and nullable columns accept NULL", () => {
    insertSource();
    insertIssue("E-1");

    const source = rows("SELECT * FROM public_issue_sources WHERE source = 'src_1'")[0];
    expect(Number(source?.backlog_released)).toBe(0);
    expect(source?.notice_live_at).toBeNull();
    expect(source?.last_synced_at).toBeNull();

    const issue = rows("SELECT * FROM public_issues WHERE ref = 'E-1'")[0];
    expect(Number(issue?.detail_shown)).toBe(0);
    expect(issue?.detail_public).toBeNull();
    expect(issue?.closed_at).toBeNull();
    expect(issue?.operator_override).toBeNull();
    expect(issue?.area).toBeNull();
  });

  it("7: the unique key, the foreign key and the visibility index hold", () => {
    db.exec("PRAGMA foreign_keys = ON");
    insertSource();
    insertIssue("E-1");

    expect(() => insertIssue("E-2", "src_1", 1)).toThrow(/UNIQUE constraint failed/);
    expect(() => insertIssue("E-3", "missing_source", 2)).toThrow(/FOREIGN KEY constraint failed/);

    const index = rows(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'idx_public_issues_visibility'",
    )[0];
    expect(index?.name).toBe("idx_public_issues_visibility");
  });
});
