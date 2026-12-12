/**
 * EBATT-721 Sprint 1 cases 4-9 and A6 (SPEC §4.2, §5 S1; plan §5): listReviewResponses and
 * getReviewResponse over real SQLite. Migrations 0100 and 0101 are applied to `:memory:` through the
 * in-test D1 adapter of cohort-queries.test.ts, so the aliased SELECT, the three correlated
 * subqueries and the `?n IS NULL OR col = ?n` filters run on a real engine.
 *
 * Proves: newest started_at first; each filter alone and all three together narrow the list; the
 * three derived counts; the organisation fallback (respondent, invitation, NULL); a withdrawn
 * respondent's rows are invisible; the A6 page slices at REVIEW_LIST_LIMIT and reports `truncated`
 * from the limit+1 bind. Does NOT prove: the route's auth chain (admin-interview-responses-route
 * .test.ts) or the Worker's D1 engine (the Sprint 5 probe's RA-721a leg).
 *
 * Fixtures are synthetic (`ra721-*`, A1).
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  REVIEW_LIST_LIMIT, getReviewResponse, listReviewResponses,
} from "@/lib/interviews/review-queries";

type Row = Record<string, unknown>;
type Meta = Record<string, unknown>;

const bindable = (values: unknown[]): unknown[] =>
  values.map((value) => (typeof value === "boolean" ? Number(value) : value === undefined ? null : value));

const dir = join(process.cwd(), "migrations");

/** The migration by suffix: an A1 renumber is a rename, not an edit to this file. */
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const sql0100 = migration("interview-capture-core");
const sql0101 = migration("interview-capture-transcript-artefacts");

const emptyMeta = (changes = 0): Meta => ({
  duration: 0, size_after: 0, rows_read: 0, rows_written: changes, last_row_id: 0, changes,
});

/** D1Database-shaped adapter (prepare → bind → all/first/run) over node:sqlite. */
function adapter(handle: SqliteDb): D1Database {
  const prepare = (query: string) => {
    const widened = handle.prepare(query) as unknown as {
      all: (...args: unknown[]) => Row[];
      run: (...args: unknown[]) => { changes: number | bigint };
    };
    let args: unknown[] = [];
    const statement = {
      bind: (...values: unknown[]) => ((args = bindable(values)), statement),
      all: async () => ({ results: widened.all(...args), success: true, meta: emptyMeta() }),
      first: async () => widened.all(...args)[0] ?? null,
      run: async () => {
        const { changes } = widened.run(...args);
        return { results: [], success: true, meta: emptyMeta(Number(changes)) };
      },
    };
    return statement;
  };
  return { prepare } as unknown as D1Database;
}

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(sql0100);
  db.exec(sql0101);
  d1 = adapter(db);
});

afterEach(() => {
  db.close();
});

/** One bound INSERT; column names are constants of this file, never caller text. */
async function insert(table: string, row: Record<string, unknown>): Promise<void> {
  const columns = Object.keys(row);
  const sql = `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
  await d1.prepare(sql).bind(...Object.values(row)).run();
}

const OPERATOR = "u-ra721-operator";

const seedCohort = (id: string, guideId: string): Promise<void> =>
  insert("interview_cohorts", {
    id, kind: "invited", guide_id: guideId, name: `RA 721 cohort ${id}`, created_by: OPERATOR,
  });

const seedInvitation = (id: string, cohortId: string, organisation: string | null): Promise<void> =>
  insert("interview_invitations", {
    id, cohort_id: cohortId, organisation_name: organisation, channel_role: "installer",
    status: "sent", created_by: OPERATOR,
  });

interface RespondentSeed {
  id: string;
  cohortId: string;
  invitationId?: string;
  source?: string;
  status?: string;
  organisation?: string | null;
}

const seedRespondent = (seed: RespondentSeed): Promise<void> =>
  insert("interview_respondents", {
    id: seed.id,
    cohort_id: seed.cohortId,
    invitation_id: seed.invitationId ?? null,
    source: seed.source ?? "invitation",
    organisation_name: seed.organisation ?? null,
    channel_role: "installer",
    status: seed.status ?? "active",
  });

interface ResponseSeed {
  id: string;
  respondentId: string;
  guideId: string;
  startedAt: string;
  kind?: string;
  status?: string;
  completedAt?: string | null;
}

const seedResponse = (seed: ResponseSeed): Promise<void> =>
  insert("interview_responses", {
    id: seed.id,
    respondent_id: seed.respondentId,
    kind: seed.kind ?? "interview",
    guide_id: seed.guideId,
    bank_version: `${seed.guideId}@2`,
    mode: "form",
    status: seed.status ?? "in_progress",
    completion_basis: seed.status === "complete" ? "respondent_submitted" : null,
    started_at: seed.startedAt,
    completed_at: seed.completedAt ?? null,
  });

let answerSeq = 0;

const seedAnswer = (responseId: string, questionId: string): Promise<void> =>
  insert("interview_answers", {
    id: `ians-ra721-${++answerSeq}`,
    response_id: responseId,
    question_id: questionId,
    question_rev: 1,
    disposition: "answered",
    answer_text: "RA synthetic answer",
    source: "form",
  });

let verdictSeq = 0;

const seedVerdict = (responseId: string, hypothesisId: string): Promise<void> =>
  insert("interview_verdicts", {
    id: `iver-ra721-${++verdictSeq}`,
    response_id: responseId,
    hypothesis_id: hypothesisId,
    verdict: "supports",
    evidence_text: "RA synthetic evidence",
    recorded_by: OPERATOR,
  });

const seedReview = (responseId: string, callHeldAt: string | null): Promise<void> =>
  insert("interview_reviews", {
    id: `irev-ra721-${responseId}`,
    response_id: responseId,
    call_held_at: callHeldAt,
    recorded_by: OPERATOR,
  });

/**
 * The shared fixture: two cohorts, three active respondents, four responses (A4 complete,
 * A4 in progress, A3 complete, NS needs_survey) with distinct explicit started_at values.
 */
async function seedBase(): Promise<void> {
  await seedCohort("icoh-ra721-1", "A4");
  await seedCohort("icoh-ra721-2", "A3");
  await seedInvitation("iinv-ra721-1", "icoh-ra721-1", "RA 721 Invited Firm");
  await seedInvitation("iinv-ra721-2", "icoh-ra721-1", "RA 721 Invited Firm");
  await seedRespondent({
    id: "irsp-ra721-1", cohortId: "icoh-ra721-1", invitationId: "iinv-ra721-1",
    organisation: "RA 721 Synthetic Firm",
  });
  await seedRespondent({ id: "irsp-ra721-2", cohortId: "icoh-ra721-1", invitationId: "iinv-ra721-2" });
  await seedRespondent({ id: "irsp-ra721-3", cohortId: "icoh-ra721-2" });
  await seedResponse({
    id: "iex-ra721-a4-complete", respondentId: "irsp-ra721-1", guideId: "A4",
    status: "complete", startedAt: "2026-11-10 09:00:00", completedAt: "2026-11-10 09:30:00",
  });
  await seedResponse({
    id: "iex-ra721-a4-progress", respondentId: "irsp-ra721-2", guideId: "A4",
    startedAt: "2026-11-12 09:00:00",
  });
  await seedResponse({
    id: "iex-ra721-a3-complete", respondentId: "irsp-ra721-3", guideId: "A3",
    status: "complete", startedAt: "2026-11-11 09:00:00", completedAt: "2026-11-11 09:30:00",
  });
  await seedResponse({
    id: "iex-ra721-ns-survey", respondentId: "irsp-ra721-3", guideId: "NS", kind: "needs_survey",
    startedAt: "2026-11-13 09:00:00",
  });
}

const listedIds = async (filter: Parameters<typeof listReviewResponses>[1] = {}): Promise<string[]> =>
  (await listReviewResponses(d1, filter)).responses.map((response) => response.id);

describe("review-queries (EBATT-721 Sprint 1)", () => {
  it("case 4: lists every active response, newest started_at first", async () => {
    await seedBase();

    const page = await listReviewResponses(d1, {});

    expect(page.truncated).toBe(false);
    expect(page.responses.map((response) => response.id)).toEqual([
      "iex-ra721-ns-survey", "iex-ra721-a4-progress", "iex-ra721-a3-complete", "iex-ra721-a4-complete",
    ]);
    expect(page.responses[3]).toMatchObject({
      respondentId: "irsp-ra721-1",
      cohortId: "icoh-ra721-1",
      kind: "interview",
      guideId: "A4",
      bankVersion: "A4@2",
      mode: "form",
      status: "complete",
      completionBasis: "respondent_submitted",
      startedAt: "2026-11-10 09:00:00",
      completedAt: "2026-11-10 09:30:00",
      respondentSource: "invitation",
      channelRole: "installer",
    });
  });

  it("case 5: each filter alone and all three together narrow the list", async () => {
    await seedBase();

    expect((await listedIds({ cohortId: "icoh-ra721-1" })).sort()).toEqual([
      "iex-ra721-a4-complete", "iex-ra721-a4-progress",
    ]);
    expect(await listedIds({ guideId: "A3" })).toEqual(["iex-ra721-a3-complete"]);
    expect((await listedIds({ status: "complete" })).sort()).toEqual([
      "iex-ra721-a3-complete", "iex-ra721-a4-complete",
    ]);
    expect(await listedIds({ cohortId: "icoh-ra721-2", guideId: "A3", status: "complete" }))
      .toEqual(["iex-ra721-a3-complete"]);
    expect(await listedIds({ guideId: "A1" })).toEqual([]);
    expect(await listedIds({ cohortId: "icoh-ra721-missing" })).toEqual([]);
  });

  it("case 6: answerCount, verdictCount and callRecorded follow the seeded rows", async () => {
    await seedBase();

    const before = (await listReviewResponses(d1, {})).responses;
    for (const response of before) {
      expect(response.answerCount, response.id).toBe(0);
      expect(response.verdictCount, response.id).toBe(0);
      expect(response.callRecorded, response.id).toBe(false);
    }

    await seedAnswer("iex-ra721-a4-complete", "A4.01");
    await seedAnswer("iex-ra721-a4-complete", "A4.02");
    await seedVerdict("iex-ra721-a4-complete", "H5");
    const counted = await getReviewResponse(d1, "iex-ra721-a4-complete");
    expect(counted?.answerCount).toBe(2);
    expect(counted?.verdictCount).toBe(1);

    await seedReview("iex-ra721-a4-progress", null);
    expect((await getReviewResponse(d1, "iex-ra721-a4-progress"))?.callRecorded).toBe(false);

    await d1.prepare("UPDATE interview_reviews SET call_held_at = ? WHERE response_id = ?")
      .bind("2026-11-14", "iex-ra721-a4-progress").run();
    expect((await getReviewResponse(d1, "iex-ra721-a4-progress"))?.callRecorded).toBe(true);
  });

  it("case 7: organisationName falls back respondent → invitation → null", async () => {
    await seedBase();

    expect((await getReviewResponse(d1, "iex-ra721-a4-complete"))?.organisationName)
      .toBe("RA 721 Synthetic Firm");
    expect((await getReviewResponse(d1, "iex-ra721-a4-progress"))?.organisationName)
      .toBe("RA 721 Invited Firm");
    expect((await getReviewResponse(d1, "iex-ra721-a3-complete"))?.organisationName).toBeNull();
  });

  it("case 8: a withdrawn respondent's response is invisible to both reads", async () => {
    await seedBase();
    await seedRespondent({
      id: "irsp-ra721-withdrawn", cohortId: "icoh-ra721-1", source: "operator_entry", status: "withdrawn",
    });
    await seedResponse({
      id: "iex-ra721-withdrawn", respondentId: "irsp-ra721-withdrawn", guideId: "A4",
      status: "complete", startedAt: "2026-11-14 09:00:00",
    });

    expect(await listedIds({})).not.toContain("iex-ra721-withdrawn");
    expect(await getReviewResponse(d1, "iex-ra721-withdrawn")).toBeNull();
    expect(await getReviewResponse(d1, "iex-ra721-missing")).toBeNull();
  });

  it("A6 case 9a: limit + 1 matching rows return REVIEW_LIST_LIMIT and truncated true", async () => {
    await seedBulkResponses(REVIEW_LIST_LIMIT + 1);

    const page = await listReviewResponses(d1, { cohortId: BULK_COHORT });

    expect(page.responses.length).toBe(REVIEW_LIST_LIMIT);
    expect(page.truncated).toBe(true);
  });

  it("A6 case 9b: exactly REVIEW_LIST_LIMIT rows return truncated false", async () => {
    await seedBulkResponses(REVIEW_LIST_LIMIT);

    const page = await listReviewResponses(d1, { cohortId: BULK_COHORT });

    expect(page.responses.length).toBe(REVIEW_LIST_LIMIT);
    expect(page.truncated).toBe(false);
  });
});

const BULK_COHORT = "icoh-ra721-bulk";

/** `count` active respondents with one A4 response each, all in one cohort (the A6 seed). */
async function seedBulkResponses(count: number): Promise<void> {
  await seedCohort(BULK_COHORT, "A4");
  for (let index = 0; index < count; index += 1) {
    const id = `irsp-ra721-bulk-${index}`;
    await seedRespondent({ id, cohortId: BULK_COHORT });
    await seedResponse({
      id: `iex-ra721-bulk-${index}`, respondentId: id, guideId: "A4",
      status: "complete", startedAt: "2026-01-01 00:00:00",
    });
  }
}
