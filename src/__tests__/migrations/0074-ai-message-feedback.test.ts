/**
 * Migration 0074 structural test (EBATT-471, Sprint 1).
 *
 * Like the other migration tests, this asserts the SQL file is well-formed
 * (the suite runs against mocked D1, not real sqlite — the repo has no
 * better-sqlite3 / node:sqlite / miniflare-D1 dependency, so a live INSERT
 * round-trip is not possible here). Green here means the SQL TEXT has the right
 * shape, NOT that the database accepts it. Real DDL application and real
 * constraint enforcement are EBATT-471 §8.A obligations (RA-1…RA-8), scheduled
 * for Sprint 5.
 *
 * STRUCTURAL RULE — do not "simplify" this away (spec case 11, 0072's lesson):
 * every assertion about the ABSENCE of DDL runs against `ddl`/`flat`, which are
 * comment-stripped, never against raw `sql`. The migration's prose header
 * legitimately names the constraints in English (e.g. "do not add
 * `OR qualifier IS NULL`", "no default"), so an absence assertion against the
 * raw text would false-match the header and silently stop fencing anything.
 *
 * The other half of this file's job is the DRIFT FENCE: the qualifier CHECK
 * vocabulary in the DDL and FEEDBACK_QUALIFIERS in
 * src/lib/ai/feedback-schemas.ts must agree in BOTH directions, so the DB can
 * neither reject a code Zod accepts (case 3) nor accept a code Zod rejects
 * (case 4).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { FEEDBACK_QUALIFIERS } from "@/lib/ai/feedback-schemas";

const MIGRATION_PATH = join(
  process.cwd(),
  "migrations",
  "0074_ai-message-feedback.sql",
);
const sql = readFileSync(MIGRATION_PATH, "utf-8");
// Comment-stripped DDL — the target of every absence assertion below.
const ddl = sql.replace(/--[^\n]*/g, "");
// Whitespace-normalised DDL, for the constraints the file wraps across lines.
const flat = ddl.replace(/\s+/g, " ");

/** The quoted values inside `CHECK (qualifier IN (...))`, from the DDL only. */
function parseQualifierCheckList(): string[] {
  const inner = ddl.match(/CHECK\s*\(\s*qualifier\s+IN\s*\(([^)]*)\)/i)?.[1];
  if (inner === undefined) return [];
  return Array.from(inner.matchAll(/'([^']*)'/g)).map((m) => m[1]);
}

describe("migration 0074: ai_message_feedback + ai_messages.model_id", () => {
  it("(1) the migration file exists and is non-empty", () => {
    expect(sql.length).toBeGreaterThan(0);
  });

  it("(2) creates ai_message_feedback and closes the definition with STRICT", () => {
    expect(ddl).toMatch(/CREATE TABLE ai_message_feedback/);
    expect(ddl).toMatch(/\)\s*STRICT\s*;/);
  });

  it("(3) the qualifier CHECK contains every value in FEEDBACK_QUALIFIERS", () => {
    const checkList = parseQualifierCheckList();
    expect(checkList.length).toBeGreaterThan(0);
    for (const qualifier of FEEDBACK_QUALIFIERS) {
      expect(checkList).toContain(qualifier);
    }
  });

  it("(4) the qualifier CHECK contains no value absent from FEEDBACK_QUALIFIERS", () => {
    // Set equality, not merely length: this is the direction that stops the DB
    // accepting a qualifier code the Zod enum rejects.
    const checkList = parseQualifierCheckList();
    expect([...checkList].sort()).toEqual([...FEEDBACK_QUALIFIERS].sort());
  });

  it("(5) vote is INTEGER NOT NULL with CHECK (vote IN (-1, 1))", () => {
    expect(flat).toMatch(
      /vote\s+INTEGER\s+NOT\s+NULL\s+CHECK\s*\(\s*vote\s+IN\s*\(\s*-1\s*,\s*1\s*\)\s*\)/i,
    );
  });

  it("(6) declares UNIQUE (message_id, user_id) — the upsert conflict target", () => {
    expect(flat).toMatch(/UNIQUE\s*\(\s*message_id\s*,\s*user_id\s*\)/i);
  });

  it("(7) both foreign keys carry their own ON DELETE CASCADE", () => {
    // Each FK is asserted together with its cascade in ONE regex. Two separate
    // "contains ON DELETE CASCADE" checks would both pass if one FK had two
    // cascades and the other none — the exact §2.4 failure this fences.
    expect(flat).toMatch(
      /FOREIGN KEY\s*\(\s*thread_id\s*\)\s*REFERENCES\s+ai_threads\s*\(\s*id\s*\)\s*ON DELETE CASCADE/i,
    );
    expect(flat).toMatch(
      /FOREIGN KEY\s*\(\s*message_id\s*\)\s*REFERENCES\s+ai_messages\s*\(\s*id\s*\)\s*ON DELETE CASCADE/i,
    );
  });

  it("(8) qualifier is nullable: no NOT NULL, and no redundant OR qualifier IS NULL", () => {
    // §2.2: NULL IN (...) evaluates to NULL, not FALSE, so SQLite admits the
    // row. A thumbs-up with no reason must store NULL.
    const qualifierDecl = flat.match(/qualifier\s+TEXT[\s\S]*?comment\s+TEXT/i)?.[0];
    expect(qualifierDecl).toBeDefined();
    expect(qualifierDecl).not.toMatch(/NOT\s+NULL/i);
    expect(qualifierDecl).not.toMatch(/qualifier\s+IS\s+NULL/i);
  });

  it("(9) creates both indexes by their exact names", () => {
    expect(ddl).toMatch(
      /CREATE INDEX idx_ai_message_feedback_tenant_created\b/,
    );
    // Word boundary is load-bearing: without it this would also match inside a
    // longer name such as idx_ai_message_feedback_thread_created.
    expect(ddl).toMatch(/CREATE INDEX idx_ai_message_feedback_thread\b/);
  });

  it("(10) adds ai_messages.model_id as a nullable TEXT column with no DEFAULT", () => {
    const alter = ddl.match(
      /ALTER TABLE ai_messages ADD COLUMN model_id TEXT[^;]*;/i,
    )?.[0];
    expect(alter).toBeDefined();
    expect(alter).not.toMatch(/NOT\s+NULL/i);
    expect(alter).not.toMatch(/DEFAULT/i);
  });
});
