/**
 * EBATT-721 Sprint 5 cases 1-11, 9b and 11b, plus A2/A3 (SPEC §4.10, §5 S5; plan §S5-6):
 * `tallyByHypothesis`, `od35Counter` and `loadEvidenceBoard` over real SQLite. Migrations 0100 and
 * 0101 are applied to `:memory:` and read through the shared D1 adapter (`./helpers/sqlite-d1`), so
 * A2's `r.status = 'complete'` filter, the `kind = 'interview'` filter, the withdrawn-respondent
 * filter, the `guide_id IN (A3, A4)` candidate set and the recorded-call `EXISTS` run on a real
 * engine rather than a mock.
 *
 * Proves: S-1 counting (complete A3/A4, a recorded call or an operator entry, a verdict for every
 * goal); `no_evidence` satisfies a goal; A3's disjoint buckets and the exact `OD35_NOTE`; the
 * per-hypothesis response/organisation tally; and that an in-progress, A2, `needs_survey` or
 * withdrawn row never reaches the board. Does NOT prove the route's auth chain
 * (admin-interview-evidence-route.test.ts) or the Worker's D1 engine (Sprint 5's probe).
 *
 * Fixtures are synthetic (`ra721-*`, A1); no snapshot assertion anywhere (A1).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import type { InterviewVerdictValue } from "@/lib/interviews/vocab";
import { createSqliteD1, migrationSql } from "./helpers/sqlite-d1";

vi.mock("server-only", () => ({}));   // evidence-tally → content/question-tags.ts

import {
  OD35_GUIDES, OD35_NOTE, OD35_TARGET, UNNAMED_ORGANISATION,
  loadEvidenceBoard, od35Counter, tallyByHypothesis,
  type EvidenceVerdictRow, type Od35CandidateRow,
} from "@/lib/interviews/evidence-tally";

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

const COHORT = "icoh-ra721-5";

const seedCohort = (guideId = "A4"): Promise<void> =>
  insert("interview_cohorts", {
    id: COHORT, kind: "invited", guide_id: guideId, name: "RA 721 evidence cohort", created_by: "u-ra721",
  });

interface RespondentSeed {
  id: string;
  organisationName?: string;
  source?: string;
  status?: string;
}

const seedRespondent = (seed: RespondentSeed): Promise<void> =>
  insert("interview_respondents", {
    id: seed.id,
    invitation_id: null,
    cohort_id: COHORT,
    source: seed.source ?? "invitation",
    email: `${seed.id}@e2e.invalid`,
    person_name: "RA 721 Synthetic Person",
    organisation_name: seed.organisationName ?? "RA 721 Synthetic Firm",
    role_title: "Synthetic Engineer",
    channel_role: "installer",
    country: "NZ",
    sectors_json: null,
    status: seed.status ?? "active",
  });

interface ResponseSeed {
  id: string;
  respondentId: string;
  guideId?: string;
  kind?: string;
  status?: string;
}

const seedResponse = (seed: ResponseSeed): Promise<void> => {
  const guideId = seed.guideId ?? "A4";
  const status = seed.status ?? "complete";
  return insert("interview_responses", {
    id: seed.id,
    respondent_id: seed.respondentId,
    kind: seed.kind ?? "interview",
    guide_id: guideId,
    bank_version: `${guideId}@2`,
    mode: "form",
    status,
    completion_basis: status === "complete" ? "respondent_submitted" : null,
    started_at: "2026-11-10 09:00:00",
    completed_at: status === "complete" ? "2026-11-10 09:30:00" : null,
  });
};

/** A review row; `callHeldAt` NULL is the "no recorded call" shape case 11 needs. */
const seedReview = (id: string, responseId: string, callHeldAt: string | null): Promise<void> =>
  insert("interview_reviews", {
    id, response_id: responseId, call_held_at: callHeldAt, call_held_by: callHeldAt === null ? null : "u-ra721",
    recorded_by: "u-ra721",
  });

const seedVerdict = (
  id: string, responseId: string, hypothesisId: string, verdict: string,
): Promise<void> =>
  insert("interview_verdicts", {
    id, response_id: responseId, hypothesis_id: hypothesisId, verdict,
    evidence_text: "RA synthetic evidence text", recorded_by: "u-ra721",
  });

/**
 * The seed set: one respondent with an A4, an A3 and an NS response; an operator-entry respondent
 * with an A4; a respondent with an A2 response and an in-progress A4; a respondent with A4 verdicts
 * but no recorded call; and a withdrawn respondent. One response per (respondent, guide) — the
 * 0100:118 unique index.
 */
async function seedAll(): Promise<void> {
  await seedCohort();
  await seedRespondent({ id: "irsp-ra721-1", organisationName: "RA 721 Synthetic Firm" });
  await seedRespondent({ id: "irsp-ra721-2", organisationName: "RA 721 Operator Firm", source: "operator_entry" });
  await seedRespondent({ id: "irsp-ra721-3", organisationName: "RA 721 Third Firm" });
  await seedRespondent({ id: "irsp-ra721-4", organisationName: "RA 721 No Call Firm" });
  await seedRespondent({ id: "irsp-ra721-w", organisationName: "RA 721 Withdrawn Firm", status: "withdrawn" });

  await seedResponse({ id: "iex-ra721-4", respondentId: "irsp-ra721-1", guideId: "A4" });
  await seedResponse({ id: "iex-ra721-3", respondentId: "irsp-ra721-1", guideId: "A3" });
  await seedResponse({
    id: "iex-ra721-ns", respondentId: "irsp-ra721-1", guideId: "NS", kind: "needs_survey",
  });
  await seedResponse({ id: "iex-ra721-op", respondentId: "irsp-ra721-2", guideId: "A4" });
  await seedResponse({ id: "iex-ra721-2", respondentId: "irsp-ra721-3", guideId: "A2" });
  await seedResponse({ id: "iex-ra721-p", respondentId: "irsp-ra721-3", guideId: "A4", status: "in_progress" });
  await seedResponse({ id: "iex-ra721-nc", respondentId: "irsp-ra721-4", guideId: "A4" });
  await seedResponse({ id: "iex-ra721-w", respondentId: "irsp-ra721-w", guideId: "A4" });

  await seedReview("irev-ra721-4", "iex-ra721-4", "2026-11-09");
  await seedReview("irev-ra721-3", "iex-ra721-3", "2026-11-09");
  await seedReview("irev-ra721-p", "iex-ra721-p", "2026-11-09");
  await seedReview("irev-ra721-ns", "iex-ra721-ns", "2026-11-09");
  // A2 has a recorded call and every goal verdict, so only the guide_id IN (A3, A4) filter excludes
  // it; the withdrawn respondent's A4 response likewise has a call, so only p.status = 'active' does.
  await seedReview("irev-ra721-2", "iex-ra721-2", "2026-11-09");
  await seedReview("irev-ra721-w", "iex-ra721-w", "2026-11-09");
  await seedReview("irev-ra721-nc", "iex-ra721-nc", null);

  await seedVerdict("iver-ra721-4a", "iex-ra721-4", "H5", "supports");
  await seedVerdict("iver-ra721-4b", "iex-ra721-4", "H9", "no_evidence");
  await seedVerdict("iver-ra721-3a", "iex-ra721-3", "H1", "supports");
  await seedVerdict("iver-ra721-3b", "iex-ra721-3", "H4", "supports");
  await seedVerdict("iver-ra721-3c", "iex-ra721-3", "H7", "supports");
  await seedVerdict("iver-ra721-3d", "iex-ra721-3", "H11", "supports");
  await seedVerdict("iver-ra721-opa", "iex-ra721-op", "H5", "supports");
  await seedVerdict("iver-ra721-opb", "iex-ra721-op", "H9", "supports");
  await seedVerdict("iver-ra721-2a", "iex-ra721-2", "H3", "supports");
  await seedVerdict("iver-ra721-2b", "iex-ra721-2", "H8", "contradicts");
  await seedVerdict("iver-ra721-2c", "iex-ra721-2", "H12", "supports");
  await seedVerdict("iver-ra721-pa", "iex-ra721-p", "H5", "contradicts");
  await seedVerdict("iver-ra721-pb", "iex-ra721-p", "H9", "supports");
  await seedVerdict("iver-ra721-ns", "iex-ra721-ns", "H2", "supports");
  await seedVerdict("iver-ra721-nca", "iex-ra721-nc", "H5", "supports");
  await seedVerdict("iver-ra721-ncb", "iex-ra721-nc", "H9", "supports");
  await seedVerdict("iver-ra721-wa", "iex-ra721-w", "H5", "supports");
  await seedVerdict("iver-ra721-wb", "iex-ra721-w", "H9", "supports");
}

const countVerdicts = async (responseId: string): Promise<number> => {
  const row = await d1.prepare("SELECT COUNT(*) AS n FROM interview_verdicts WHERE response_id = ?1")
    .bind(responseId).first<{ n: number }>();
  return Number(row?.n ?? 0);
};

// ---------------------------------------------------------------- pure-function fixtures

const candidate = (overrides: Partial<Od35CandidateRow> = {}): Od35CandidateRow => ({
  responseId: "iex-ra721-4", guideId: "A4", respondentId: "irsp-ra721-1",
  source: "invitation", callRecorded: 1, ...overrides,
});

const verdictRow = (
  hypothesisId: string, verdict: InterviewVerdictValue, responseId = "iex-ra721-4",
  organisation: string | null = "RA 721 Synthetic Firm",
): EvidenceVerdictRow => ({ hypothesisId, verdict, responseId, organisation });

// ---------------------------------------------------------------- cases

describe("od35Counter (EBATT-721 Sprint 5)", () => {
  it("case 1: a complete A4 response with a recorded call and both goal verdicts counts", () => {
    const counter = od35Counter(
      [candidate()],
      [verdictRow("H5", "supports"), verdictRow("H9", "no_evidence")],
    );

    expect(counter.counted).toBe(1);
    expect(counter.responseIds).toEqual(["iex-ra721-4"]);
    expect(counter.distinctRespondents).toBe(1);
    expect(counter.inProduct).toBe(1);
    expect(counter.operatorEntry).toBe(0);
    expect(counter.inProduct + counter.operatorEntry).toBe(counter.counted);
  });

  it("case 2: verdicts alone, or a call with only one goal recorded, do not count", () => {
    const verdicts = [verdictRow("H5", "supports"), verdictRow("H9", "supports")];
    expect(od35Counter([candidate({ callRecorded: 0 })], verdicts).counted).toBe(0);
    expect(od35Counter([candidate()], [verdictRow("H5", "supports")]).counted).toBe(0);
  });

  it("case 3: an operator entry with both goal verdicts and no call is the operator's bucket", () => {
    const counter = od35Counter(
      [candidate({ source: "operator_entry", callRecorded: 0 })],
      [verdictRow("H5", "supports"), verdictRow("H9", "supports")],
    );

    expect(counter.counted).toBe(1);
    expect(counter.inProduct).toBe(0);
    expect(counter.operatorEntry).toBe(1);
  });

  it("case 4: a no_evidence verdict satisfies a goal", () => {
    const counter = od35Counter(
      [candidate()],
      [verdictRow("H5", "no_evidence"), verdictRow("H9", "supports")],
    );
    expect(counter.counted).toBe(1);
  });

  it("case 5: an A3 response needs all four of H1, H4, H7 and H11", () => {
    const three = ["H1", "H4", "H7"].map((h) => verdictRow(h, "supports", "iex-ra721-3"));
    const four = [...three, verdictRow("H11", "supports", "iex-ra721-3")];
    const a3 = candidate({ responseId: "iex-ra721-3", guideId: "A3" });

    expect(od35Counter([a3], three).counted).toBe(0);
    expect(od35Counter([a3], four).counted).toBe(1);
  });

  it("case 6: one respondent's counted A3 and A4 responses give counted 2 and one respondent", () => {
    const counter = od35Counter(
      [candidate(), candidate({ responseId: "iex-ra721-3", guideId: "A3" })],
      [
        verdictRow("H5", "supports"), verdictRow("H9", "supports"),
        verdictRow("H1", "supports", "iex-ra721-3"), verdictRow("H4", "supports", "iex-ra721-3"),
        verdictRow("H7", "supports", "iex-ra721-3"), verdictRow("H11", "supports", "iex-ra721-3"),
      ],
    );

    expect(counter.counted).toBe(2);
    expect(counter.distinctRespondents).toBe(1);
    expect(counter.inProduct + counter.operatorEntry).toBe(2);
  });

  it("case 8: A3's note is verbatim, the target and guides are fixed, and no string claims a hold was lifted", () => {
    const counter = od35Counter(
      [candidate(), candidate({ responseId: "iex-ra721-op", source: "operator_entry", callRecorded: 0 })],
      [
        verdictRow("H5", "supports"), verdictRow("H9", "supports"),
        verdictRow("H5", "supports", "iex-ra721-op"), verdictRow("H9", "supports", "iex-ra721-op"),
      ],
    );

    expect(OD35_NOTE).toBe(
      "A tally of complete A3 or A4 responses that have a recorded confirming call, or were entered "
      + "by the operator, and a verdict for every goal hypothesis. It changes no document and lifts "
      + "no hold. Whether an in-product response counts toward OD-35, and lifting the hold, are the "
      + "owner's recorded decisions.",
    );
    expect(counter.target).toBe(2);
    expect(counter.guides).toEqual(["A3", "A4"]);
    expect(counter.inProduct + counter.operatorEntry).toBe(counter.counted);
    expect(counter.note).toContain("lifts no hold");

    const source = readFileSync(join(process.cwd(), "src/lib/interviews/evidence-tally.ts"), "utf-8");
    for (const forbidden of [
      /hold (?:is|was) lifted/, /hypothesis (?:is|was) confirmed/,
      /S-1 (?:is|has been) met/, /R-4 (?:is|has been) decided/,
    ]) {
      expect(source).not.toMatch(forbidden);
    }
  });
});

describe("tallyByHypothesis (EBATT-721 Sprint 5)", () => {
  it("case 7: counts responses, groups organisations case-insensitively and sorts H5 before H15", () => {
    const unknownVerdict = "maybe" as unknown as InterviewVerdictValue;
    const tally = tallyByHypothesis([
      verdictRow("H5", "supports", "iex-ra721-1", "RA 721 Synthetic Firm"),
      verdictRow("H5", "supports", "iex-ra721-2", " ra 721 synthetic firm "),
      verdictRow("H5", "supports", "iex-ra721-3", null),
      verdictRow("H15", "no_evidence", "iex-ra721-4", "RA 721 Synthetic Firm"),
      verdictRow("H15", unknownVerdict, "iex-ra721-5", "RA 721 Synthetic Firm"),
    ]);

    expect(tally.map((entry) => entry.hypothesisId)).toEqual(["H5", "H15"]);
    const [h5, h15] = tally;
    expect(h5.supports.responses).toBe(3);
    expect(h5.supports.organisations).toEqual(["RA 721 Synthetic Firm", UNNAMED_ORGANISATION]);
    expect(h15.noEvidence.responses).toBe(1);
    expect(h15.noEvidence.organisations).toEqual(["RA 721 Synthetic Firm"]);
  });
});

describe("loadEvidenceBoard (EBATT-721 Sprint 5)", () => {
  it("case 9: an in-progress, A2, needs_survey or withdrawn row is never a candidate", async () => {
    await seedAll();
    const board = await loadEvidenceBoard(d1);

    expect(board.od35.responseIds.sort()).toEqual(
      ["iex-ra721-3", "iex-ra721-4", "iex-ra721-op"].sort(),
    );
    for (const excluded of ["iex-ra721-p", "iex-ra721-2", "iex-ra721-ns", "iex-ra721-w", "iex-ra721-nc"]) {
      expect(board.od35.responseIds, excluded).not.toContain(excluded);
    }
    expect(board.od35.counted).toBe(3);
    expect(board.od35.distinctRespondents).toBe(2);
    // The withdrawn respondent's A4 response carries a recorded call and both goal verdicts, so its
    // H5 "supports" row would reach the tally without the p.status = 'active' filter. The A2 response
    // is likewise complete with a call and every A2 goal verdict, so only the guide filter excludes it.
    const h5 = board.hypotheses.find((entry) => entry.hypothesisId === "H5");
    expect(h5?.supports.organisations.slice().sort()).toEqual(
      ["RA 721 No Call Firm", "RA 721 Operator Firm", "RA 721 Synthetic Firm"],
    );
    expect(h5?.supports.organisations).not.toContain("RA 721 Withdrawn Firm");
    expect(h5?.supports.organisations).not.toContain("RA 721 Third Firm");
    expect(board.od35.target).toBe(OD35_TARGET);
    expect(board.od35.guides).toEqual(OD35_GUIDES);
    expect(board.od35.note).toBe(OD35_NOTE);
  });

  it("case 10: a verdict on a needs_survey response is not in the tally", async () => {
    await seedAll();
    const board = await loadEvidenceBoard(d1);

    expect(await countVerdicts("iex-ra721-ns")).toBe(1);
    expect(board.hypotheses.map((entry) => entry.hypothesisId)).not.toContain("H2");
  });

  it("case 11: a review row with a NULL call_held_at does not count as a call", async () => {
    await seedAll();
    const board = await loadEvidenceBoard(d1);

    expect(await countVerdicts("iex-ra721-nc")).toBe(2);
    expect(board.od35.responseIds).not.toContain("iex-ra721-nc");
  });

  it("case 9b (A2): a verdict on an in_progress response appears only once the stored status is complete", async () => {
    await seedAll();
    const before = await loadEvidenceBoard(d1);
    const h5Before = before.hypotheses.find((entry) => entry.hypothesisId === "H5");
    expect(h5Before?.contradicts.responses).toBe(0);

    await d1.prepare("UPDATE interview_responses SET status = 'complete' WHERE id = ?1")
      .bind("iex-ra721-p").run();

    const after = await loadEvidenceBoard(d1);
    const h5After = after.hypotheses.find((entry) => entry.hypothesisId === "H5");
    expect(h5After?.contradicts.responses).toBe(1);
    expect(h5After?.contradicts.organisations).toEqual(["RA 721 Third Firm"]);
    expect(after.od35.responseIds).toContain("iex-ra721-p");
  });

  it("case 11b (A3): the SQL mix yields counted === inProduct + operatorEntry with both buckets non-zero", async () => {
    await seedAll();
    const board = await loadEvidenceBoard(d1);

    expect(board.od35.counted).toBe(3);
    expect(board.od35.inProduct).toBe(2);
    expect(board.od35.operatorEntry).toBe(1);
    expect(board.od35.inProduct + board.od35.operatorEntry).toBe(board.od35.counted);
  });
});
