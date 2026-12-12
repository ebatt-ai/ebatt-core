/**
 * EBATT-726 Sprint 3 (SPEC §4.4, amendments A1 and A3): `loadInterviewExport` over real SQLite.
 * Migrations 0100 and 0101 are applied to `:memory:` and read through the shared D1 adapter
 * (`./helpers/sqlite-d1`), so the cohort filter, the active-respondent filter, the COALESCE identity
 * fallback, the ordering and both A3 budgets run on a real engine rather than a mock.
 *
 * Proves: one cohort per download and no cross-cohort rows (A1); the five identity columns are not
 * selected at all unless asked for (Decision 5) and fall back to the invitation; withdrawn
 * respondents are excluded; the model's summary stays apart from `answerText`; response-then-question
 * ordering; in-progress answers are included (A12.1, PROVISIONAL); and both limits refuse with
 * `{ limit, charLimit }` instead of truncating (A3). Does NOT prove the route's auth chain (Sprint 4)
 * or the Worker's D1 engine (Sprint 4's probe).
 *
 * Fixtures are synthetic (`ra726-*`, `@e2e.invalid`, "RA synthetic …"); no snapshot anywhere (A9).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  EXPORT_CHAR_LIMIT, EXPORT_COLUMNS, EXPORT_IDENTITY_COLUMNS, EXPORT_ROW_LIMIT,
  interviewExportCsv, loadInterviewExport,
  type ExportOutcome, type InterviewExportRecord,
} from "@/lib/interviews/export";
import { createSqliteD1, migrationSql } from "./helpers/sqlite-d1";

type Row = Record<string, unknown>;

let handle: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  handle.exec(migrationSql("interview-capture-core"));
  handle.exec(migrationSql("interview-capture-transcript-artefacts"));
  d1 = createSqliteD1(handle).db;
});

afterEach(() => {
  handle.close();
});

// ---------------------------------------------------------------- seed helpers

/** One bound INSERT; the column names are constants of this file, never caller text. */
async function insert(table: string, row: Row): Promise<void> {
  const columns = Object.keys(row);
  const sql = `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
  await d1.prepare(sql).bind(...Object.values(row)).run();
}

const COHORT_A4 = "ra726-cohort-a4";
const COHORT_A3 = "ra726-cohort-a3";

const seedCohort = (id: string, guideId: string): Promise<void> =>
  insert("interview_cohorts", {
    id, kind: "invited", guide_id: guideId, name: `RA 726 ${id}`, created_by: "u-ra726",
  });

const seedInvitation = (id: string, cohortId: string): Promise<void> =>
  insert("interview_invitations", {
    id, cohort_id: cohortId, email: `${id}@e2e.invalid`, person_name: "RA synthetic person",
    organisation_name: "RA synthetic org", channel_role: "installer", status: "sent", created_by: "u-ra726",
  });

interface RespondentSeed {
  id: string;
  cohortId: string;
  invitationId?: string | null;
  source?: string;
  status?: string;
  email?: string | null;
  personName?: string | null;
  organisationName?: string | null;
  roleTitle?: string | null;
  country?: string | null;
}

const seedRespondent = (seed: RespondentSeed): Promise<void> =>
  insert("interview_respondents", {
    id: seed.id,
    invitation_id: seed.invitationId ?? null,
    cohort_id: seed.cohortId,
    source: seed.source ?? "invitation",
    email: seed.email === undefined ? `${seed.id}@e2e.invalid` : seed.email,
    person_name: seed.personName === undefined ? "RA synthetic person" : seed.personName,
    organisation_name: seed.organisationName === undefined ? "RA synthetic org" : seed.organisationName,
    role_title: seed.roleTitle === undefined ? null : seed.roleTitle,
    channel_role: "installer",
    country: seed.country === undefined ? null : seed.country,
    sectors_json: null,
    status: seed.status ?? "active",
  });

interface ResponseSeed {
  id: string;
  respondentId: string;
  guideId?: string;
  status?: string;
  startedAt?: string;
}

const seedResponse = (seed: ResponseSeed): Promise<void> => {
  const guideId = seed.guideId ?? "A4";
  const status = seed.status ?? "complete";
  return insert("interview_responses", {
    id: seed.id,
    respondent_id: seed.respondentId,
    kind: "interview",
    guide_id: guideId,
    bank_version: `${guideId}@2`,
    mode: "form",
    status,
    completion_basis: status === "complete" ? "respondent_submitted" : null,
    started_at: seed.startedAt ?? "2026-01-01 00:00:00",
    completed_at: status === "complete" ? "2026-01-01 00:30:00" : null,
  });
};

interface AnswerSeed {
  id: string;
  responseId: string;
  questionId: string;
  answerText?: string | null;
  structuredJson?: string | null;
  aiSummary?: string | null;
  aiSummaryModel?: string | null;
}

const seedAnswer = (seed: AnswerSeed): Promise<void> =>
  insert("interview_answers", {
    id: seed.id,
    response_id: seed.responseId,
    question_id: seed.questionId,
    question_rev: 2,
    disposition: "answered",
    answer_text: seed.answerText === undefined ? "RA synthetic answer" : seed.answerText,
    structured_json: seed.structuredJson ?? null,
    source: "form",
    ai_summary: seed.aiSummary ?? null,
    ai_summary_model: seed.aiSummaryModel ?? null,
  });

/** Narrows the union without a cast; a refusal where rows were expected fails the case loudly. */
function expectRows(outcome: ExportOutcome): { columns: readonly string[]; rows: InterviewExportRecord[] } {
  if (outcome.kind !== "rows") throw new Error(`expected rows, got ${outcome.kind}`);
  return outcome;
}

// ---------------------------------------------------------------- cases

describe("EBATT-726 loadInterviewExport", () => {
  it("returns one cohort's rows only (A1: no cross-cohort download)", async () => {
    await seedCohort(COHORT_A4, "A4");
    await seedCohort(COHORT_A3, "A3");
    await seedInvitation("ra726-inv-a3", COHORT_A3);
    await seedRespondent({ id: "ra726-resp-a4", cohortId: COHORT_A4, source: "operator_entry" });
    await seedRespondent({ id: "ra726-resp-a3", cohortId: COHORT_A3, invitationId: "ra726-inv-a3" });
    await seedResponse({ id: "ra726-response-a4", respondentId: "ra726-resp-a4" });
    await seedResponse({ id: "ra726-response-a3", respondentId: "ra726-resp-a3", guideId: "A3" });
    await seedAnswer({ id: "ra726-a4-1", responseId: "ra726-response-a4", questionId: "A4.01" });
    await seedAnswer({ id: "ra726-a4-2", responseId: "ra726-response-a4", questionId: "A4.02" });
    await seedAnswer({ id: "ra726-a3-1", responseId: "ra726-response-a3", questionId: "A3.01" });

    const a4 = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false }));
    expect(a4.rows).toHaveLength(2);
    expect(a4.rows.map((row) => row.cohortId)).toEqual([COHORT_A4, COHORT_A4]);
    expect(a4.rows.map((row) => row.responseId)).not.toContain("ra726-response-a3");

    const a3 = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A3, includeIdentity: false }));
    expect(a3.rows.map((row) => row.questionId)).toEqual(["A3.01"]);
  });

  it("selects none of the identity columns when identity is withheld (Decision 5)", async () => {
    await seedCohort(COHORT_A4, "A4");
    await seedInvitation("ra726-inv-1", COHORT_A4);
    await seedRespondent({ id: "ra726-resp-1", cohortId: COHORT_A4, invitationId: "ra726-inv-1" });
    await seedResponse({ id: "ra726-response-1", respondentId: "ra726-resp-1" });
    await seedAnswer({ id: "ra726-answer-1", responseId: "ra726-response-1", questionId: "A4.01" });

    const outcome = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false }));
    expect(outcome.columns).toEqual([...EXPORT_COLUMNS]);
    expect(outcome.columns).toHaveLength(20);
    const keys = Object.keys(outcome.rows[0]);
    expect(keys.sort()).toEqual([...EXPORT_COLUMNS].sort());
    expect(keys).not.toContain("email");
    expect(typeof outcome.rows[0].questionRev).toBe("number");
  });

  it("adds the five identity columns and falls back to the invitation's identity", async () => {
    await seedCohort(COHORT_A4, "A4");
    await seedInvitation("ra726-inv-2", COHORT_A4);
    await seedRespondent({
      id: "ra726-resp-2", cohortId: COHORT_A4, invitationId: "ra726-inv-2",
      email: null, personName: null, organisationName: null, country: "NZ",
    });
    await seedResponse({ id: "ra726-response-2", respondentId: "ra726-resp-2" });
    await seedAnswer({ id: "ra726-answer-2", responseId: "ra726-response-2", questionId: "A4.01" });

    const outcome = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: true }));
    expect(outcome.columns).toEqual([...EXPORT_COLUMNS, ...EXPORT_IDENTITY_COLUMNS]);
    expect(outcome.columns).toHaveLength(25);
    expect(outcome.rows[0]).toMatchObject({
      email: "ra726-inv-2@e2e.invalid",
      personName: "RA synthetic person",
      organisationName: "RA synthetic org",
      roleTitle: null,
      country: "NZ",
    });
  });

  it("excludes a withdrawn respondent's answers", async () => {
    await seedCohort(COHORT_A4, "A4");
    await seedRespondent({ id: "ra726-resp-active", cohortId: COHORT_A4 });
    await seedRespondent({ id: "ra726-resp-gone", cohortId: COHORT_A4, status: "withdrawn" });
    await seedResponse({ id: "ra726-response-active", respondentId: "ra726-resp-active" });
    await seedResponse({ id: "ra726-response-gone", respondentId: "ra726-resp-gone" });
    await seedAnswer({ id: "ra726-answer-active", responseId: "ra726-response-active", questionId: "A4.01" });
    await seedAnswer({ id: "ra726-answer-gone", responseId: "ra726-response-gone", questionId: "A4.01" });

    const outcome = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false }));
    expect(outcome.rows.map((row) => row.respondentId)).toEqual(["ra726-resp-active"]);
  });

  it("keeps the model's summary apart from the respondent's words", async () => {
    await seedCohort(COHORT_A4, "A4");
    await seedRespondent({ id: "ra726-resp-3", cohortId: COHORT_A4 });
    await seedResponse({ id: "ra726-response-3", respondentId: "ra726-resp-3" });
    await seedAnswer({
      id: "ra726-answer-3", responseId: "ra726-response-3", questionId: "A4.01",
      answerText: "RA synthetic answer 1", aiSummary: "RA synthetic summary", aiSummaryModel: "ra726-model",
    });

    const outcome = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false }));
    expect(outcome.rows[0]).toMatchObject({
      answerText: "RA synthetic answer 1",
      modelSummaryNotRespondentWords: "RA synthetic summary",
      modelSummaryModel: "ra726-model",
    });
  });

  it("orders response by started_at and answers by question id", async () => {
    const questions = [
      "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
      "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
    ];
    await seedCohort(COHORT_A4, "A4");
    await seedRespondent({ id: "ra726-resp-first", cohortId: COHORT_A4 });
    await seedRespondent({ id: "ra726-resp-second", cohortId: COHORT_A4 });
    await seedResponse({
      id: "ra726-response-first", respondentId: "ra726-resp-first", startedAt: "2026-01-01 00:00:00",
    });
    await seedResponse({
      id: "ra726-response-second", respondentId: "ra726-resp-second", startedAt: "2026-01-02 00:00:00",
    });
    for (const [index, questionId] of [...questions].reverse().entries()) {
      await seedAnswer({
        id: `ra726-order-${index}`, responseId: "ra726-response-first", questionId,
      });
    }
    await seedAnswer({ id: "ra726-order-last", responseId: "ra726-response-second", questionId: "A4.01" });

    const outcome = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false }));
    expect(outcome.rows.map((row) => row.questionId)).toEqual([...questions, "A4.01"]);
    expect(outcome.rows.slice(0, 12).every((row) => row.responseId === "ra726-response-first")).toBe(true);
    expect(outcome.rows[12].responseId).toBe("ra726-response-second");
  });

  it("includes an in-progress response (A12.1, PROVISIONAL)", async () => {
    await seedCohort(COHORT_A4, "A4");
    await seedRespondent({ id: "ra726-resp-live", cohortId: COHORT_A4 });
    await seedResponse({ id: "ra726-response-live", respondentId: "ra726-resp-live", status: "in_progress" });
    await seedAnswer({ id: "ra726-answer-live", responseId: "ra726-response-live", questionId: "A4.01" });

    const outcome = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false }));
    expect(outcome.rows).toHaveLength(1);
    expect(outcome.rows[0]).toMatchObject({ responseStatus: "in_progress", completionBasis: null });
  });

  it("refuses rather than truncates when the row budget is exceeded (A3)", async () => {
    await seedCohort(COHORT_A4, "A4");
    await seedRespondent({ id: "ra726-resp-many", cohortId: COHORT_A4 });
    await seedResponse({ id: "ra726-response-many", respondentId: "ra726-resp-many" });
    for (let index = 1; index <= EXPORT_ROW_LIMIT + 1; index += 1) {
      await seedAnswer({
        id: `ra726-many-${index}`,
        responseId: "ra726-response-many",
        questionId: `Q.${String(index).padStart(4, "0")}`,
      });
    }

    const outcome = await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false });
    expect(outcome).toEqual({ kind: "too_large", limit: EXPORT_ROW_LIMIT, charLimit: EXPORT_CHAR_LIMIT });
  });

  it("refuses rather than truncates when the character budget is exceeded (A3)", async () => {
    await seedCohort(COHORT_A4, "A4");
    await seedRespondent({ id: "ra726-resp-long", cohortId: COHORT_A4 });
    await seedResponse({ id: "ra726-response-long", respondentId: "ra726-resp-long" });
    await seedAnswer({
      id: "ra726-answer-long", responseId: "ra726-response-long", questionId: "A4.01",
      answerText: "x".repeat(EXPORT_CHAR_LIMIT + 1),
    });

    const outcome = await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false });
    expect(outcome).toEqual({ kind: "too_large", limit: EXPORT_ROW_LIMIT, charLimit: EXPORT_CHAR_LIMIT });
  });

  it("returns the columns and no rows for a cohort with no answers", async () => {
    await seedCohort(COHORT_A4, "A4");

    const outcome = expectRows(await loadInterviewExport(d1, { cohortId: COHORT_A4, includeIdentity: false }));
    expect(outcome.rows).toEqual([]);
    expect(outcome.columns).toEqual([...EXPORT_COLUMNS]);
  });
});

describe("EBATT-726 interviewExportCsv", () => {
  it("writes the header, one CRLF-terminated line per row, and neutralises a formula lead", () => {
    const row: InterviewExportRecord = {
      cohortId: "ra726-cohort", respondentId: "ra726-respondent", respondentSource: "operator_entry",
      channelRole: "installer", sectorsJson: '["solar_hybrid"]', responseId: "ra726-response",
      responseKind: "interview", responseStatus: "complete", completionBasis: "operator_entry",
      guideId: "A4", setVersion: "A4@2", questionId: "A4.03", questionRev: 1,
      disposition: "answered", answerText: "=SUM(A1)", answerSource: "operator_entry",
      structuredJson: null, modelSummaryNotRespondentWords: "RA synthetic summary",
      modelSummaryModel: "ra726-synthetic", answerUpdatedAt: "2026-11-17 08:00:00",
    };
    const csv = interviewExportCsv(EXPORT_COLUMNS, [row]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(EXPORT_COLUMNS.join(","));
    expect(lines[1]?.split(",")).toHaveLength(EXPORT_COLUMNS.length);
    expect(lines[1]).toContain("'=SUM(A1)");
    expect(csv.endsWith("\r\n")).toBe(true);
    expect(csv.trimEnd().split("\r\n")).toHaveLength(2);
  });
});
