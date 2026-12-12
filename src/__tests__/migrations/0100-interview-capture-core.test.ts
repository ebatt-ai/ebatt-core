/**
 * EBATT-701 Sprint 1: migration 0100 creates the nine core interview_* tables (PRD §7.2) with their
 * named indexes, including amendment A3's `idx_interview_invitations_email`.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts) with
 * `PRAGMA foreign_keys = ON` — openSqlite sets only the busy timeout. The migration references no
 * pre-existing table and no users row, so a bare `:memory:` handle is the whole fixture.
 *
 * Proves: the nine tables and their columns in PRD order, the fourteen named indexes, the
 * additive-only shape (no DROP/CHECK/ALTER TABLE/users FK), the two partial unique indexes'
 * behaviour, every other unique pair, the interview-internal foreign keys and §6.1's defaults.
 * Does NOT prove: the wrangler local apply of 0100 (the builder gate runs it) or production state
 * (the owner applies 0100 remotely — `migrations/` is a frozen path).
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

const sql = migration("interview-capture-core");
/** Comment-stripped SQL: the migration's own header comment contains the words DROP and CHECK. */
const flat = sql.replace(/--[^\n]*/g, "").replace(/\s+/g, " ").trim();

/** The nine tables and their columns in PRD §7.2 order (the order of `CREATE TABLE` in §6.1). */
const TABLE_COLUMNS: Record<string, readonly string[]> = {
  interview_cohorts: [
    "id", "kind", "guide_id", "name", "ai_enabled", "status", "notes", "created_by", "created_at",
    "updated_at",
  ],
  interview_gate_confirmations: [
    "id", "cohort_id", "checklist_version", "consent_text_version", "items_json", "confirmed_by",
    "confirmed_at", "revoked_at", "revoked_by", "revoke_reason",
  ],
  interview_invitations: [
    "id", "cohort_id", "email", "person_name", "organisation_name", "channel_role", "status",
    "gate_confirmation_id", "send_attempts", "claimed_at", "sent_at", "sent_by", "first_opened_at",
    "created_by", "created_at", "updated_at",
  ],
  interview_respondents: [
    "id", "invitation_id", "cohort_id", "source", "user_id", "manufacturer_user_id", "email",
    "person_name", "organisation_name", "role_title", "channel_role", "country", "sectors_json",
    "sector_other", "status", "withdrawn_at", "created_at", "updated_at",
  ],
  interview_consents: [
    "id", "respondent_id", "consent_text_version", "modes_json", "method", "recorded_by",
    "accepted_at", "superseded_at",
  ],
  interview_responses: [
    "id", "respondent_id", "kind", "guide_id", "bank_version", "mode", "status",
    "completion_basis", "entered_by", "live_meta_json", "started_at", "completed_at", "updated_at",
  ],
  interview_answers: [
    "id", "response_id", "question_id", "question_rev", "disposition", "answer_text",
    "structured_json", "source", "source_message_seqs_json", "ai_summary", "ai_summary_model",
    "created_at", "updated_at",
  ],
  interview_reviews: [
    "id", "response_id", "call_held_at", "call_held_by", "call_medium", "call_notes",
    "closing_payment_form", "closing_no_number", "surprised_text", "model_change_occurred",
    "model_change_note", "recorded_by", "created_at", "updated_at",
  ],
  interview_verdicts: [
    "id", "response_id", "hypothesis_id", "verdict", "evidence_text", "evidence_answer_id",
    "evidence_artefact_id", "recorded_by", "recorded_at",
  ],
};

/** The fourteen named indexes; SQLite's implicit TEXT PRIMARY KEY auto-indexes are not included. */
const INDEX_NAMES = [
  "idx_interview_answers_response_question",
  "idx_interview_cohorts_guide",
  "idx_interview_consents_respondent",
  "idx_interview_gate_confirmations_cohort",
  "idx_interview_invitations_cohort",
  "idx_interview_invitations_email",
  "idx_interview_invitations_live",
  "idx_interview_respondents_invitation",
  "idx_interview_respondents_user",
  "idx_interview_respondents_vendor",
  "idx_interview_responses_guide",
  "idx_interview_responses_respondent_guide",
  "idx_interview_reviews_response",
  "idx_interview_verdicts_response_hypothesis",
];

/** Every non-NULL `dflt_value` in §6.1, as `PRAGMA table_info` reports it. */
const EXPECTED_DEFAULTS: Record<string, Record<string, string>> = {
  interview_cohorts: {
    ai_enabled: "0",
    status: "'open'",
    created_at: "datetime('now')",
    updated_at: "datetime('now')",
  },
  interview_gate_confirmations: {
    confirmed_at: "datetime('now')",
  },
  interview_invitations: {
    status: "'draft'",
    send_attempts: "0",
    created_at: "datetime('now')",
    updated_at: "datetime('now')",
  },
  interview_respondents: {
    status: "'active'",
    created_at: "datetime('now')",
    updated_at: "datetime('now')",
  },
  interview_consents: {
    accepted_at: "datetime('now')",
  },
  interview_responses: {
    kind: "'interview'",
    mode: "'form'",
    status: "'in_progress'",
    started_at: "datetime('now')",
    updated_at: "datetime('now')",
  },
  interview_answers: {
    created_at: "datetime('now')",
    updated_at: "datetime('now')",
  },
  interview_reviews: {
    created_at: "datetime('now')",
    updated_at: "datetime('now')",
  },
  interview_verdicts: {
    recorded_at: "datetime('now')",
  },
};

let db: SqliteDb;
const rows = (query: string): Row[] => db.prepare(query).all().map((row) => ({ ...row }));
const tableInfo = (table: string): Row[] => rows(`PRAGMA table_info(${table})`);

const insertCohort = (id: string): void => {
  db.exec(`INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${id}', 'invited', 'A4', 'Cohort ${id}', 'user_op')`);
};
const insertInvitation = (
  id: string,
  cohortId: string,
  email: string | null,
  status?: string,
): void => {
  const emailSql = email === null ? "NULL" : `'${email}'`;
  const statusSql = status === undefined ? "'draft'" : `'${status}'`;
  db.exec(`INSERT INTO interview_invitations (id, cohort_id, email, channel_role, status, created_by)
    VALUES ('${id}', '${cohortId}', ${emailSql}, 'installer', ${statusSql}, 'user_op')`);
};
const insertRespondent = (id: string, cohortId: string, invitationId: string | null): void => {
  const invitationSql = invitationId === null ? "NULL" : `'${invitationId}'`;
  db.exec(`INSERT INTO interview_respondents (id, invitation_id, cohort_id, source)
    VALUES ('${id}', ${invitationSql}, '${cohortId}', 'invitation')`);
};
const insertResponse = (id: string, respondentId: string, guideId = "A4"): void => {
  db.exec(`INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version)
    VALUES ('${id}', '${respondentId}', '${guideId}', '${guideId}@1')`);
};
const insertAnswer = (id: string, responseId: string, questionId: string): void => {
  db.exec(`INSERT INTO interview_answers (id, response_id, question_id, question_rev, disposition, source)
    VALUES ('${id}', '${responseId}', '${questionId}', 1, 'answered', 'form')`);
};
const insertReview = (id: string, responseId: string): void => {
  db.exec(`INSERT INTO interview_reviews (id, response_id, recorded_by)
    VALUES ('${id}', '${responseId}', 'user_op')`);
};
const insertVerdict = (id: string, responseId: string, hypothesisId: string): void => {
  db.exec(`INSERT INTO interview_verdicts (id, response_id, hypothesis_id, verdict, evidence_text, recorded_by)
    VALUES ('${id}', '${responseId}', '${hypothesisId}', 'supports', 'Evidence text', 'user_op')`);
};

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(sql);
});
afterEach(() => {
  db.close();
});

describe("migration 0100: interview capture core (EBATT-701)", () => {
  it("1: creates exactly the nine interview_* tables with the PRD §7.2 columns in order", () => {
    const tables = rows(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'interview_*' ORDER BY name",
    ).map((row) => String(row.name));
    expect(tables).toEqual(Object.keys(TABLE_COLUMNS).sort());
    for (const [table, columns] of Object.entries(TABLE_COLUMNS)) {
      expect(tableInfo(table).map((info) => String(info.name)), table).toEqual([...columns]);
    }
  });

  it("2: is additive only — 9 tables, 14 named indexes, no DROP/CHECK/ALTER TABLE/users FK", () => {
    expect(flat.match(/CREATE TABLE /g) ?? []).toHaveLength(9);
    expect(flat.match(/CREATE (?:UNIQUE )?INDEX /g) ?? []).toHaveLength(14);
    expect(flat).not.toMatch(/\bDROP\b/);
    expect(flat).not.toMatch(/\bCHECK\s*\(/);
    expect(flat).not.toMatch(/\bALTER TABLE\b/);
    expect(flat).not.toMatch(/REFERENCES\s+users\b/);
    expect(flat).not.toMatch(/\bON DELETE\b/);

    const referenceTargets = [...flat.matchAll(/REFERENCES\s+([a-z_]+)/g)].map((m) => m[1]);
    expect(referenceTargets.length).toBeGreaterThan(0);
    for (const target of referenceTargets) expect(target).toMatch(/^interview_/);

    const indexes = rows(
      "SELECT name FROM sqlite_master WHERE type = 'index' AND name NOT LIKE 'sqlite_%' ORDER BY name",
    ).map((row) => String(row.name));
    expect(indexes).toEqual(INDEX_NAMES);
  });

  it("3: allows one live invitation per address and re-invites after revocation", () => {
    insertCohort("icoh_1");
    insertInvitation("inv_1", "icoh_1", "a@example.test");
    expect(() => insertInvitation("inv_2", "icoh_1", "a@example.test")).toThrow(
      /UNIQUE constraint failed: interview_invitations\.email/,
    );
    db.exec("UPDATE interview_invitations SET status = 'revoked' WHERE id = 'inv_1'");
    expect(() => insertInvitation("inv_2", "icoh_1", "a@example.test")).not.toThrow();

    // The predicate is `status <> 'revoked'`: a withdrawn row still holds its address.
    insertInvitation("inv_3", "icoh_1", "b@example.test", "withdrawn");
    expect(() => insertInvitation("inv_4", "icoh_1", "b@example.test")).toThrow(
      /UNIQUE constraint failed: interview_invitations\.email/,
    );
  });

  it("4: allows many invitations with a NULL email (erase-contact, IC_S7)", () => {
    insertCohort("icoh_1");
    insertInvitation("inv_1", "icoh_1", null);
    insertInvitation("inv_2", "icoh_1", null);
    expect(rows("SELECT id FROM interview_invitations ORDER BY id")).toEqual([
      { id: "inv_1" },
      { id: "inv_2" },
    ]);
  });

  it("5: allows one respondent per invitation and many respondents with no invitation", () => {
    insertCohort("icoh_1");
    insertInvitation("inv_2", "icoh_1", "a@example.test");
    insertRespondent("ir_1", "icoh_1", "inv_2");
    expect(() => insertRespondent("ir_2", "icoh_1", "inv_2")).toThrow(
      /UNIQUE constraint failed: interview_respondents\.invitation_id/,
    );
    insertRespondent("ir_3", "icoh_1", null);
    insertRespondent("ir_4", "icoh_1", null);
    expect(rows("SELECT COUNT(*) AS n FROM interview_respondents")[0].n).toBe(3);
  });

  it("6: refuses a second row for each unique pair and accepts a different key", () => {
    insertCohort("icoh_1");
    insertRespondent("ir_1", "icoh_1", null);

    insertResponse("ires_1", "ir_1", "A4");
    expect(() => insertResponse("ires_2", "ir_1", "A4")).toThrow(
      /UNIQUE constraint failed: interview_responses\.respondent_id, interview_responses\.guide_id/,
    );
    expect(() => insertResponse("ires_2", "ir_1", "A5")).not.toThrow();

    insertAnswer("ia_1", "ires_1", "A4.01");
    expect(() => insertAnswer("ia_2", "ires_1", "A4.01")).toThrow(
      /UNIQUE constraint failed: interview_answers\.response_id, interview_answers\.question_id/,
    );

    insertReview("irev_1", "ires_1");
    expect(() => insertReview("irev_2", "ires_1")).toThrow(
      /UNIQUE constraint failed: interview_reviews\.response_id/,
    );

    insertVerdict("iv_1", "ires_1", "H1");
    expect(() => insertVerdict("iv_2", "ires_1", "H1")).toThrow(
      /UNIQUE constraint failed: interview_verdicts\.response_id, interview_verdicts\.hypothesis_id/,
    );
  });

  it("7: enforces the interview foreign keys and applies §6.1's defaults", () => {
    insertCohort("icoh_1");
    expect(() => insertInvitation("inv_orphan", "icoh_missing", "x@example.test")).toThrow(
      /FOREIGN KEY constraint failed/,
    );
    insertInvitation("inv_1", "icoh_1", "a@example.test");
    expect(rows("PRAGMA foreign_key_check")).toEqual([]);

    for (const [table, expected] of Object.entries(EXPECTED_DEFAULTS)) {
      const actual: Record<string, unknown> = {};
      for (const info of tableInfo(table)) {
        if (info.dflt_value !== null) actual[String(info.name)] = info.dflt_value;
      }
      expect(actual, table).toEqual(expected);
    }

    const cohort = rows("SELECT ai_enabled, status, created_at FROM interview_cohorts WHERE id = 'icoh_1'")[0];
    expect(cohort.ai_enabled).toBe(0);
    expect(cohort.status).toBe("open");
    expect(cohort.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);

    const invitation = rows(
      "SELECT status, send_attempts, created_at, updated_at FROM interview_invitations WHERE id = 'inv_1'",
    )[0];
    expect(invitation.status).toBe("draft");
    expect(invitation.send_attempts).toBe(0);
    expect(invitation.created_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
    expect(invitation.updated_at).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/);
  });

  it("8: creates amendment A3's index as a plain email+status index beside the partial unique one", () => {
    const a3 = rows(
      "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_interview_invitations_email'",
    );
    expect(a3).toHaveLength(1);
    expect(String(a3[0].sql)).toBe(
      "CREATE INDEX idx_interview_invitations_email ON interview_invitations(email, status)",
    );
    expect(rows("PRAGMA index_info(idx_interview_invitations_email)").map((i) => String(i.name))).toEqual([
      "email",
      "status",
    ]);

    const live = String(
      rows("SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_interview_invitations_live'")[0]
        .sql,
    );
    expect(live).toContain("CREATE UNIQUE INDEX");
    expect(live.replace(/\s+/g, " ")).toContain("WHERE status <> 'revoked'");

    const respondent = String(
      rows(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND name = 'idx_interview_respondents_invitation'",
      )[0].sql,
    );
    expect(respondent).toContain("CREATE UNIQUE INDEX");
    expect(respondent.replace(/\s+/g, " ")).toContain("WHERE invitation_id IS NOT NULL");
  });
});
