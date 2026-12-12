/**
 * EBATT-721 Sprint 4 cases 1-9, 9b and A2 (SPEC §4.8, §5 S4; plan §S4-5): `recordVerdict` and
 * `goalHypothesesFor` over real SQLite. Migrations 0100 and 0101 are applied to `:memory:` and read
 * through the shared D1 adapter (`./helpers/sqlite-d1`), so the single `INSERT … SELECT … ON
 * CONFLICT … RETURNING` upsert, the active-respondent guard, the same-response answer check, the
 * same-respondent stored-artefact check and A2's `status = 'complete'` requirement run on a real
 * engine.
 *
 * Proves: the guide's goal list (and [] for NS and non-guides); one row per response and
 * hypothesis, replaced not duplicated on a second call; a question tag (H15), a K-id or another
 * guide's goal refused with the valid list; no hypothesis on an NS response accepted; only this
 * response's answers and this respondent's stored artefacts accepted; missing and withdrawn
 * responses not found; the shipped schema's shape; `no_evidence` stored verbatim; and A2's
 * response_not_complete until the stored status is complete. Does NOT prove the route's auth chain
 * (admin-interview-verdicts-route.test.ts) or the Worker's D1 engine (Sprint 5's probe).
 *
 * Fixtures are synthetic (`ra721-*`, A1); no snapshot assertion anywhere (A1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "./helpers/sqlite-d1";

vi.mock("server-only", () => ({}));   // verdict-queries → response-detail → content/question-tags.ts

import {
  goalHypothesesFor, recordVerdict, verdictBodySchema, type VerdictBody,
} from "@/lib/interviews/verdict-queries";

type Row = Record<string, unknown>;

const OPERATOR = "u-ra721-operator";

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

const seedCohort = (id: string, guideId = "A4"): Promise<void> =>
  insert("interview_cohorts", {
    id, kind: "invited", guide_id: guideId, name: `RA 721 cohort ${id}`, created_by: OPERATOR,
  });

interface RespondentSeed {
  id: string;
  cohortId: string;
  organisationName?: string;
  status?: string;
}

const seedRespondent = (seed: RespondentSeed): Promise<void> =>
  insert("interview_respondents", {
    id: seed.id,
    cohort_id: seed.cohortId,
    invitation_id: null,
    source: "invitation",
    email: `${seed.id}@e2e.invalid`,
    person_name: "RA 721 Synthetic Person",
    organisation_name: seed.organisationName ?? "RA 721 Synthetic Firm",
    role_title: "Synthetic Engineer",
    channel_role: "installer",
    country: "GB",
    sectors_json: null,
    status: seed.status ?? "active",
  });

interface ResponseSeed {
  id: string;
  respondentId: string;
  guideId?: string;
  kind?: string;
  bankVersion?: string;
  status?: string;
}

const seedResponse = (seed: ResponseSeed): Promise<void> => {
  const complete = (seed.status ?? "complete") === "complete";
  const guideId = seed.guideId ?? "A4";
  return insert("interview_responses", {
    id: seed.id,
    respondent_id: seed.respondentId,
    kind: seed.kind ?? "interview",
    guide_id: guideId,
    bank_version: seed.bankVersion ?? `${guideId}@2`,
    mode: "form",
    status: seed.status ?? "complete",
    completion_basis: complete ? "respondent_submitted" : null,
    started_at: "2026-11-10 09:00:00",
    completed_at: complete ? "2026-11-10 09:30:00" : null,
  });
};

const seedAnswer = (id: string, responseId: string, questionId: string): Promise<void> =>
  insert("interview_answers", {
    id,
    response_id: responseId,
    question_id: questionId,
    question_rev: 1,
    disposition: "answered",
    answer_text: "RA synthetic answer 1",
    source: "form",
  });

const seedArtefact = (id: string, respondentId: string, status: string): Promise<void> =>
  insert("interview_artefacts", {
    id,
    respondent_id: respondentId,
    r2_key: `interview-artefacts/${respondentId}/${id}`,
    file_name: "ra721-synthetic.pdf",
    content_type: "application/pdf",
    size_bytes: 1024,
    sha256: "0".repeat(64),
    status,
  });

/**
 * The seed set: two guides plus NS under respondent 1 (three different guide ids, so the
 * (respondent_id, guide_id) unique index holds), a second respondent, an in-progress response and
 * a withdrawn respondent.
 */
async function seedAll(): Promise<void> {
  await seedCohort("icoh-ra721-4", "A4");
  await seedCohort("icoh-ra721-3", "A3");
  await seedRespondent({ id: "irsp-ra721-1", cohortId: "icoh-ra721-4" });
  await seedRespondent({ id: "irsp-ra721-2", cohortId: "icoh-ra721-4", organisationName: "RA 721 Second Firm" });
  await seedRespondent({ id: "irsp-ra721-3", cohortId: "icoh-ra721-4" });
  await seedRespondent({ id: "irsp-ra721-w", cohortId: "icoh-ra721-4", status: "withdrawn" });

  await seedResponse({ id: "iex-ra721-4", respondentId: "irsp-ra721-1", guideId: "A4" });
  await seedResponse({ id: "iex-ra721-3", respondentId: "irsp-ra721-1", guideId: "A3" });
  await seedResponse({
    id: "iex-ra721-ns", respondentId: "irsp-ra721-1", guideId: "NS", kind: "needs_survey", bankVersion: "NS@1",
  });
  await seedResponse({ id: "iex-ra721-2", respondentId: "irsp-ra721-2", guideId: "A4" });
  await seedResponse({ id: "iex-ra721-p", respondentId: "irsp-ra721-3", guideId: "A4", status: "in_progress" });
  await seedResponse({ id: "iex-ra721-w", respondentId: "irsp-ra721-w", guideId: "A4" });

  await seedAnswer("ians-ra721-1", "iex-ra721-4", "A4.01");
  await seedAnswer("ians-ra721-2", "iex-ra721-2", "A4.01");

  await seedArtefact("iart-ra721-1", "irsp-ra721-1", "stored");
  await seedArtefact("iart-ra721-2", "irsp-ra721-2", "stored");
  await seedArtefact("iart-ra721-3", "irsp-ra721-1", "delete_pending");
}

/** The raw verdict rows, so NULL evidence columns and recorded_at are asserted, not only the record. */
async function readVerdicts(responseId: string): Promise<Row[]> {
  const { results } = await d1.prepare(
    "SELECT * FROM interview_verdicts WHERE response_id = ?1 ORDER BY rowid",
  ).bind(responseId).all<Row>();
  return results ?? [];
}

async function countVerdicts(): Promise<number> {
  const row = await d1.prepare("SELECT COUNT(*) AS n FROM interview_verdicts").first<{ n: number }>();
  return Number(row?.n ?? 0);
}

/** A body through the shipped schema, so the nullable defaults and the one-link refine apply. */
function parseBody(overrides: Partial<VerdictBody>): VerdictBody {
  return verdictBodySchema.parse({
    hypothesisId: "H5",
    verdict: "supports",
    evidenceText: "RA synthetic evidence text",
    ...overrides,
  });
}

// ---------------------------------------------------------------- cases

describe("recordVerdict (EBATT-721 Sprint 4)", () => {
  it("case 1: the guide's goal hypotheses, and none for NS or a non-guide", () => {
    expect(goalHypothesesFor("A4")).toEqual(["H5", "H9"]);
    expect(goalHypothesesFor("A3")).toEqual(["H1", "H4", "H7", "H11"]);
    expect(goalHypothesesFor("NS")).toEqual([]);
    expect(goalHypothesesFor("ZZ")).toEqual([]);
  });

  it("case 2: a second verdict for the same hypothesis replaces the row and moves recorded_at", async () => {
    await seedAll();

    const first = await recordVerdict(d1, "iex-ra721-4", parseBody({
      verdict: "supports", evidenceText: "RA synthetic supports text", evidenceAnswerId: "ians-ra721-1",
    }), OPERATOR);

    expect(first.kind).toBe("recorded");
    if (first.kind !== "recorded") return;
    expect(first.verdict).toMatchObject({
      responseId: "iex-ra721-4",
      hypothesisId: "H5",
      verdict: "supports",
      evidenceText: "RA synthetic supports text",
      evidenceAnswerId: "ians-ra721-1",
      evidenceArtefactId: null,
      recordedBy: OPERATOR,
    });
    expect(typeof first.verdict.recordedAt).toBe("string");
    expect(first.verdict.recordedAt.length).toBeGreaterThan(0);
    expect(await countVerdicts()).toBe(1);

    // Deterministic: pin recorded_at between the writes, never compare against the wall clock.
    await d1.prepare("UPDATE interview_verdicts SET recorded_at = '2020-01-01 00:00:00' WHERE response_id = ?1")
      .bind("iex-ra721-4").run();

    const second = await recordVerdict(d1, "iex-ra721-4", parseBody({
      verdict: "contradicts", evidenceText: "RA synthetic contradicts text",
    }), OPERATOR);

    expect(second.kind).toBe("recorded");
    if (second.kind !== "recorded") return;
    expect(second.verdict.id).toBe(first.verdict.id);
    expect(second.verdict.verdict).toBe("contradicts");
    expect(second.verdict.evidenceAnswerId).toBeNull();
    expect(await countVerdicts()).toBe(1);
    const [raw] = await readVerdicts("iex-ra721-4");
    expect(raw?.recorded_at).not.toBe("2020-01-01 00:00:00");
  });

  it("case 3: a question tag, a K-id or another guide's goal is refused with the guide's H-ids", async () => {
    await seedAll();

    for (const hypothesisId of ["H15", "K7", "H1"]) {
      const outcome = await recordVerdict(d1, "iex-ra721-4", parseBody({ hypothesisId }), OPERATOR);
      expect(outcome).toEqual({ kind: "hypothesis_not_in_guide", goalHypotheses: ["H5", "H9"] });
    }
    expect(await countVerdicts()).toBe(0);

    const otherGuide = await recordVerdict(d1, "iex-ra721-3", parseBody({ hypothesisId: "H5" }), OPERATOR);
    expect(otherGuide).toEqual({
      kind: "hypothesis_not_in_guide", goalHypotheses: ["H1", "H4", "H7", "H11"],
    });
    expect(await countVerdicts()).toBe(0);
  });

  it("case 4: no hypothesis is a goal on an NS response; the valid list is empty", async () => {
    await seedAll();

    for (const hypothesisId of ["H5", "H9", "H1"]) {
      const outcome = await recordVerdict(d1, "iex-ra721-ns", parseBody({ hypothesisId }), OPERATOR);
      expect(outcome).toEqual({ kind: "hypothesis_not_in_guide", goalHypotheses: [] });
    }
    expect(await countVerdicts()).toBe(0);
  });

  it("case 5: only an answer of the same response is accepted as evidence", async () => {
    await seedAll();

    const own = await recordVerdict(d1, "iex-ra721-4", parseBody({ evidenceAnswerId: "ians-ra721-1" }), OPERATOR);
    expect(own.kind).toBe("recorded");
    if (own.kind === "recorded") expect(own.verdict.evidenceAnswerId).toBe("ians-ra721-1");

    await d1.prepare("DELETE FROM interview_verdicts").run();
    const foreign = await recordVerdict(d1, "iex-ra721-4", parseBody({ evidenceAnswerId: "ians-ra721-2" }), OPERATOR);
    expect(foreign).toEqual({ kind: "evidence_not_found" });
    expect(await countVerdicts()).toBe(0);

    const missing = await recordVerdict(d1, "iex-ra721-4", parseBody({ evidenceAnswerId: "ians-ra721-missing" }), OPERATOR);
    expect(missing).toEqual({ kind: "evidence_not_found" });
    expect(await countVerdicts()).toBe(0);
  });

  it("case 6: only a stored artefact of the same respondent is accepted as evidence", async () => {
    await seedAll();

    const own = await recordVerdict(d1, "iex-ra721-4", parseBody({
      verdict: "no_evidence", evidenceArtefactId: "iart-ra721-1",
    }), OPERATOR);
    expect(own.kind).toBe("recorded");
    if (own.kind === "recorded") expect(own.verdict.evidenceArtefactId).toBe("iart-ra721-1");

    await d1.prepare("DELETE FROM interview_verdicts").run();
    const otherRespondent = await recordVerdict(d1, "iex-ra721-4", parseBody({
      evidenceArtefactId: "iart-ra721-2",
    }), OPERATOR);
    expect(otherRespondent).toEqual({ kind: "evidence_not_found" });

    const deletePending = await recordVerdict(d1, "iex-ra721-4", parseBody({
      evidenceArtefactId: "iart-ra721-3",
    }), OPERATOR);
    expect(deletePending).toEqual({ kind: "evidence_not_found" });
    expect(await countVerdicts()).toBe(0);
  });

  it("case 7: a missing response and a withdrawn respondent's response are not found", async () => {
    await seedAll();

    expect(await recordVerdict(d1, "iex-ra721-missing", parseBody({}), OPERATOR)).toEqual({ kind: "not_found" });
    expect(await recordVerdict(d1, "iex-ra721-w", parseBody({}), OPERATOR)).toEqual({ kind: "not_found" });
    expect(await countVerdicts()).toBe(0);
  });

  it("case 8: the shipped schema refuses both links, empty text, over-long values and unknown keys", async () => {
    const base = { hypothesisId: "H5", verdict: "supports", evidenceText: "RA synthetic evidence text" };

    const both = verdictBodySchema.safeParse({
      ...base, evidenceAnswerId: "ians-ra721-1", evidenceArtefactId: "iart-ra721-1",
    });
    expect(both.success).toBe(false);
    if (!both.success) {
      expect(both.error.issues.map((issue) => issue.path.join("."))).toContain("evidenceArtefactId");
    }
    expect(verdictBodySchema.safeParse({ ...base, evidenceText: "" }).success).toBe(false);
    expect(verdictBodySchema.safeParse({ ...base, evidenceText: "   " }).success).toBe(false);
    expect(verdictBodySchema.safeParse({ ...base, hypothesisId: "H1234567890123456" }).success).toBe(false);
    expect(verdictBodySchema.safeParse({ ...base, evidenceText: "x".repeat(2_001) }).success).toBe(false);
    expect(verdictBodySchema.safeParse({ ...base, verdict: "maybe" }).success).toBe(false);
    // zod's unrecognized_keys issue carries an empty path, so only the outcome is asserted here.
    expect(verdictBodySchema.safeParse({ ...base, evidence: "extra" }).success).toBe(false);
  });

  it("case 9: no_evidence is accepted and stored verbatim", async () => {
    await seedAll();

    const outcome = await recordVerdict(d1, "iex-ra721-4", parseBody({ verdict: "no_evidence" }), OPERATOR);

    expect(outcome.kind).toBe("recorded");
    if (outcome.kind === "recorded") expect(outcome.verdict.verdict).toBe("no_evidence");
    const [raw] = await readVerdicts("iex-ra721-4");
    expect(raw?.verdict).toBe("no_evidence");
  });

  it("case 9b (A2): an in_progress response is refused until its stored status is complete", async () => {
    await seedAll();

    const refused = await recordVerdict(d1, "iex-ra721-p", parseBody({}), OPERATOR);
    expect(refused).toEqual({ kind: "response_not_complete" });
    expect(await countVerdicts()).toBe(0);

    await d1.prepare("UPDATE interview_responses SET status = 'complete' WHERE id = 'iex-ra721-p'").run();
    const accepted = await recordVerdict(d1, "iex-ra721-p", parseBody({}), OPERATOR);

    expect(accepted.kind).toBe("recorded");
    expect(await countVerdicts()).toBe(1);
  });
});
