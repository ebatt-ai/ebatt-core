/**
 * EBATT-721 Sprint 2 cases 1-8 and A5 (SPEC §4.4, §5 S2; plan §7): `getResponseDetail` over real
 * SQLite. Migrations 0100, 0101, 0113 and 0114 are applied to `:memory:` and read through the shared
 * D1 adapter (`./helpers/sqlite-d1`), so the aliased SELECTs including the 0113 flow columns, the
 * `status = 'active'` filter, the A5 `status = 'stored'` artefact filter, the current-consent read
 * and `listAnswers`' ordering run on a real engine.
 *
 * Proves: the pinned set in operator view (A4@2 = 12 questions, A4@1 = 8), the A4.08 tag and the
 * A4 goal hypotheses; answers in `created_at, rowid` order with `answerText` and `aiSummary` apart;
 * transcript ordered by `seq` with a parsed, a malformed and a NULL `tool_calls_json`; only stored
 * artefacts and never a storage key; the review's 1/0/NULL mapping; verdicts in insertion order
 * with every column; and the three null paths (missing id, withdrawn respondent, NS guide).
 * Does NOT prove: the route's auth chain (admin-interview-response-route.test.ts) or the Worker's
 * D1 engine (the Sprint 5 probe's RA-721b leg).
 *
 * Fixtures are synthetic (`ra721-*`, A1); no snapshot assertion anywhere (A1).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "./helpers/sqlite-d1";

vi.mock("server-only", () => ({}));   // response-detail → content/question-tags.ts imports "server-only"

import { getResponseDetail } from "@/lib/interviews/response-detail";

type Row = Record<string, unknown>;

const OPERATOR = "u-ra721-operator";
const MISSING = "iex-ra721-missing";

/** One bound INSERT; the column names are constants of this file, never caller text. */
async function insert(d1: D1Database, table: string, row: Row): Promise<void> {
  const columns = Object.keys(row);
  const sql = `INSERT INTO ${table} (${columns.join(", ")}) VALUES (${columns.map(() => "?").join(", ")})`;
  await d1.prepare(sql).bind(...Object.values(row)).run();
}

let handle: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  handle = openSqlite(":memory:");
  handle.exec("PRAGMA foreign_keys = ON");
  handle.exec(migrationSql("interview-capture-core"));
  handle.exec(migrationSql("interview-capture-transcript-artefacts"));
  handle.exec(migrationSql("interview-message-flow"));
  handle.exec(migrationSql("interview-consent-notice-given"));
  d1 = createSqliteD1(handle).db;
});

afterEach(() => {
  handle.close();
});

// ---------------------------------------------------------------- seed helpers

const seedCohort = (id: string, guideId = "A4"): Promise<void> =>
  insert(d1, "interview_cohorts", {
    id, kind: "invited", guide_id: guideId, name: `RA 721 cohort ${id}`, created_by: OPERATOR,
  });

const seedInvitation = (id: string, cohortId: string, organisation: string | null): Promise<void> =>
  insert(d1, "interview_invitations", {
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
  sectorsJson?: string | null;
}

const seedRespondent = (seed: RespondentSeed): Promise<void> =>
  insert(d1, "interview_respondents", {
    id: seed.id,
    cohort_id: seed.cohortId,
    invitation_id: seed.invitationId ?? null,
    source: seed.source ?? "invitation",
    email: `${seed.id}@e2e.invalid`,
    person_name: "RA 721 Synthetic Person",
    organisation_name: seed.organisation ?? null,
    role_title: "Synthetic Engineer",
    channel_role: "installer",
    country: "GB",
    sectors_json: seed.sectorsJson === undefined ? null : seed.sectorsJson,
    status: seed.status ?? "active",
  });

interface ConsentSeed {
  id: string;
  respondentId: string;
  method: "self" | "operator_attested";
  version?: string;
  noticeGivenMethod?: "read_aloud" | "emailed" | null;
  noticeGivenAt?: string | null;
}

const seedConsent = (seed: ConsentSeed): Promise<void> =>
  insert(d1, "interview_consents", {
    id: seed.id,
    respondent_id: seed.respondentId,
    consent_text_version: seed.version ?? "consent@2-live",
    modes_json: "[]",
    method: seed.method,
    recorded_by: seed.method === "operator_attested" ? OPERATOR : null,
    notice_given_method: seed.noticeGivenMethod ?? null,
    notice_given_at: seed.noticeGivenAt ?? null,
  });

interface ResponseSeed {
  id: string;
  respondentId: string;
  guideId: string;
  bankVersion?: string;
  startedAt: string;
  kind?: string;
  status?: string;
  completedAt?: string | null;
}

const seedResponse = (seed: ResponseSeed): Promise<void> =>
  insert(d1, "interview_responses", {
    id: seed.id,
    respondent_id: seed.respondentId,
    kind: seed.kind ?? "interview",
    guide_id: seed.guideId,
    bank_version: seed.bankVersion ?? `${seed.guideId}@2`,
    mode: "form",
    status: seed.status ?? "in_progress",
    completion_basis: seed.status === "complete" ? "respondent_submitted" : null,
    started_at: seed.startedAt,
    completed_at: seed.completedAt ?? null,
  });

interface AnswerSeed {
  id: string;
  responseId: string;
  questionId: string;
  answerText: string | null;
  aiSummary?: string | null;
  createdAt: string;
}

const seedAnswer = (seed: AnswerSeed): Promise<void> =>
  insert(d1, "interview_answers", {
    id: seed.id,
    response_id: seed.responseId,
    question_id: seed.questionId,
    question_rev: 1,
    disposition: "answered",
    answer_text: seed.answerText,
    source: "form",
    ai_summary: seed.aiSummary ?? null,
    ai_summary_model: seed.aiSummary === undefined || seed.aiSummary === null ? null : "ra721-model",
    created_at: seed.createdAt,
    updated_at: seed.createdAt,
  });

interface ReviewSeed {
  responseId: string;
  modelChangeOccurred: number | null;
  callHeldAt?: string | null;
  createdAt: string;
}

const seedReview = (seed: ReviewSeed): Promise<void> =>
  insert(d1, "interview_reviews", {
    id: `irev-ra721-${seed.responseId}`,
    response_id: seed.responseId,
    call_held_at: seed.callHeldAt ?? null,
    call_held_by: OPERATOR,
    call_medium: "video",
    call_notes: "RA synthetic call note",
    closing_payment_form: "invoice",
    closing_no_number: "RA721-NO-1",
    surprised_text: "RA synthetic surprise",
    model_change_occurred: seed.modelChangeOccurred,
    model_change_note: "RA synthetic model note",
    recorded_by: OPERATOR,
    created_at: seed.createdAt,
    updated_at: seed.createdAt,
  });

interface VerdictSeed {
  id: string;
  responseId: string;
  hypothesisId: string;
  evidenceAnswerId?: string | null;
  evidenceArtefactId?: string | null;
  recordedAt: string;
}

const seedVerdict = (seed: VerdictSeed): Promise<void> =>
  insert(d1, "interview_verdicts", {
    id: seed.id,
    response_id: seed.responseId,
    hypothesis_id: seed.hypothesisId,
    verdict: "supports",
    evidence_text: "RA synthetic evidence",
    evidence_answer_id: seed.evidenceAnswerId ?? null,
    evidence_artefact_id: seed.evidenceArtefactId ?? null,
    recorded_by: OPERATOR,
    recorded_at: seed.recordedAt,
  });

interface MessageSeed {
  id: string;
  responseId: string;
  seq: number;
  content: string;
  toolCallsJson?: string | null;
  questionId?: string | null;
  kind?: string | null;
  createdAt: string;
}

const seedMessage = (seed: MessageSeed): Promise<void> =>
  insert(d1, "interview_messages", {
    id: seed.id,
    response_id: seed.responseId,
    seq: seed.seq,
    role: seed.seq % 2 === 1 ? "interviewer" : "respondent",
    content: seed.content,
    model_id: "ra721-model",
    tool_calls_json: seed.toolCallsJson === undefined ? null : seed.toolCallsJson,
    question_id: seed.questionId ?? null,
    kind: seed.kind ?? null,
    created_at: seed.createdAt,
  });

interface ArtefactSeed {
  id: string;
  respondentId: string;
  r2Key: string;
  status?: string;
  createdAt: string;
}

const seedArtefact = (seed: ArtefactSeed): Promise<void> =>
  insert(d1, "interview_artefacts", {
    id: seed.id,
    respondent_id: seed.respondentId,
    response_id: null,
    question_id: "A4.01",
    r2_key: seed.r2Key,
    file_name: "ra721-datasheet.pdf",
    content_type: "application/pdf",
    size_bytes: 1024,
    sha256: "ra721000000000000000000000000000000000000000000000000000000000001",
    description: "RA synthetic artefact",
    uploaded_by: OPERATOR,
    status: seed.status ?? "stored",
    created_at: seed.createdAt,
  });

/** One complete A4@2 response for an active respondent, with an invitation fallback organisation. */
async function seedA4Response(): Promise<void> {
  await seedCohort("icoh-ra721-1");
  await seedInvitation("iinv-ra721-1", "icoh-ra721-1", "RA 721 Invited Firm");
  await seedRespondent({
    id: "irsp-ra721-1", cohortId: "icoh-ra721-1", invitationId: "iinv-ra721-1",
    organisation: "RA 721 Synthetic Firm", sectorsJson: '["installer","solar_hybrid"]',
  });
  await seedResponse({
    id: "iex-ra721-a4", respondentId: "irsp-ra721-1", guideId: "A4",
    status: "complete", startedAt: "2026-11-10 09:00:00", completedAt: "2026-11-10 09:30:00",
  });
}

// ---------------------------------------------------------------- cases

describe("getResponseDetail (EBATT-721 Sprint 2)", () => {
  it("case 1: an A4@2 response carries the operator view of the pinned set", async () => {
    await seedA4Response();

    const detail = await getResponseDetail(d1, "iex-ra721-a4");

    expect(detail).not.toBeNull();
    expect(detail!.response.id).toBe("iex-ra721-a4");
    expect(detail!.bank).not.toBeNull();
    expect(detail!.bank!.view).toBe("operator");
    expect(detail!.bank!.guideId).toBe("A4");
    expect(detail!.bank!.version).toBe("A4@2");
    expect(detail!.bank!.currentVersion).toBe("A4@2");
    expect(detail!.bank!.questions).toHaveLength(12);
    const a408 = detail!.bank!.questions.find((question) => question.id === "A4.08");
    expect(a408?.tags).toEqual(["H15"]);
    expect(detail!.bank!.goalHypotheses).toEqual(["H5", "H9"]);
    expect(detail!.respondent).toMatchObject({
      id: "irsp-ra721-1",
      cohortId: "icoh-ra721-1",
      source: "invitation",
      email: "irsp-ra721-1@e2e.invalid",
      personName: "RA 721 Synthetic Person",
      organisationName: "RA 721 Synthetic Firm",
      roleTitle: "Synthetic Engineer",
      channelRole: "installer",
      country: "GB",
      sectors: ["installer", "solar_hybrid"],
      sectorOther: null,
    });
    expect(detail!.consent).toBeNull();
    expect(detail!.answers).toEqual([]);
    expect(detail!.transcript).toEqual([]);
    expect(detail!.artefacts).toEqual([]);
    expect(detail!.review).toBeNull();
    expect(detail!.verdicts).toEqual([]);
  });

  it("case 2: an A4@1 response gets the A4@1 set, not the current one", async () => {
    await seedA4Response();
    await seedRespondent({ id: "irsp-ra721-v1", cohortId: "icoh-ra721-1" });
    await seedResponse({
      id: "iex-ra721-a4-v1", respondentId: "irsp-ra721-v1", guideId: "A4",
      bankVersion: "A4@1", startedAt: "2026-11-11 09:00:00",
    });

    const detail = await getResponseDetail(d1, "iex-ra721-a4-v1");

    expect(detail!.bank!.version).toBe("A4@1");
    expect(detail!.bank!.currentVersion).toBe("A4@2");
    expect(detail!.bank!.questions).toHaveLength(8);
    expect(detail!.bank!.questions.map((question) => question.id)).not.toContain("A4.08");
  });

  it("case 3: answers come back oldest first with answerText and aiSummary apart", async () => {
    await seedA4Response();
    await seedAnswer({
      id: "ians-ra721-2", responseId: "iex-ra721-a4", questionId: "A4.02",
      answerText: "RA synthetic answer 2", aiSummary: "RA synthetic summary 2",
      createdAt: "2026-11-10 09:02:00",
    });
    await seedAnswer({
      id: "ians-ra721-1", responseId: "iex-ra721-a4", questionId: "A4.01",
      answerText: "RA synthetic answer 1", aiSummary: "RA synthetic summary 1",
      createdAt: "2026-11-10 09:01:00",
    });
    await seedAnswer({
      id: "ians-ra721-3", responseId: "iex-ra721-a4", questionId: "A4.03",
      answerText: "RA synthetic answer 3", aiSummary: null,
      createdAt: "2026-11-10 09:03:00",
    });

    const detail = await getResponseDetail(d1, "iex-ra721-a4");
    const answers = detail!.answers;

    expect(answers.map((answer) => answer.id)).toEqual([
      "ians-ra721-1", "ians-ra721-2", "ians-ra721-3",
    ]);
    expect(answers.map((answer) => answer.answerText)).toEqual([
      "RA synthetic answer 1", "RA synthetic answer 2", "RA synthetic answer 3",
    ]);
    expect(answers.map((answer) => answer.aiSummary)).toEqual([
      "RA synthetic summary 1", "RA synthetic summary 2", null,
    ]);
    for (const answer of answers) {
      expect(answer.answerText ?? "").not.toContain("RA synthetic summary");
      expect(answer.aiSummary ?? "").not.toContain("RA synthetic answer");
    }
  });

  it("case 4: the transcript is ordered by seq, carries the flow columns, and a bad or NULL tool_calls_json reads null", async () => {
    await seedA4Response();
    await seedMessage({
      id: "imsg-ra721-3", responseId: "iex-ra721-a4", seq: 3, content: "RA synthetic line 3",
      toolCallsJson: null, questionId: "A4.04", kind: "answer", createdAt: "2026-11-10 09:03:00",
    });
    await seedMessage({
      id: "imsg-ra721-1", responseId: "iex-ra721-a4", seq: 1, content: "RA synthetic line 1",
      toolCallsJson: '[{"name":"ra721_tool"}]', questionId: "A4.03", kind: "ask",
      createdAt: "2026-11-10 09:01:00",
    });
    await seedMessage({
      id: "imsg-ra721-2", responseId: "iex-ra721-a4", seq: 2, content: "RA synthetic line 2",
      toolCallsJson: "{not json", createdAt: "2026-11-10 09:02:00",
    });

    const detail = await getResponseDetail(d1, "iex-ra721-a4");
    const transcript = detail!.transcript;

    expect(transcript.map((message) => message.seq)).toEqual([1, 2, 3]);
    expect(transcript.map((message) => message.id)).toEqual([
      "imsg-ra721-1", "imsg-ra721-2", "imsg-ra721-3",
    ]);
    expect(transcript[0].toolCalls).toEqual([{ name: "ra721_tool" }]);
    expect(transcript[1].toolCalls).toBeNull();
    expect(transcript[2].toolCalls).toBeNull();
    expect(transcript[0].modelId).toBe("ra721-model");
    expect("toolCallsJson" in transcript[0]).toBe(false);
    expect(transcript[0]).toMatchObject({ questionId: "A4.03", kind: "ask" });
    expect(transcript[2]).toMatchObject({ questionId: "A4.04", kind: "answer" });
    // A row seeded without either flow column (a pre-0113 row) reads both as null.
    expect(transcript[1].questionId).toBeNull();
    expect(transcript[1].kind).toBeNull();
  });

  it("case 5 (A5): only stored artefact rows are served, and no storage key leaves the server", async () => {
    await seedA4Response();
    await seedRespondent({ id: "irsp-ra721-2", cohortId: "icoh-ra721-1" });
    await seedArtefact({
      id: "iart-ra721-stored", respondentId: "irsp-ra721-1",
      r2Key: "interview-artefacts/irsp-ra721-1/iart-ra721-stored",
      status: "stored", createdAt: "2026-11-10 09:04:00",
    });
    await seedArtefact({
      id: "iart-ra721-pending", respondentId: "irsp-ra721-1",
      r2Key: "interview-artefacts/irsp-ra721-1/iart-ra721-pending",
      status: "delete_pending", createdAt: "2026-11-10 09:05:00",
    });
    await seedArtefact({
      id: "iart-ra721-other", respondentId: "irsp-ra721-2",
      r2Key: "interview-artefacts/irsp-ra721-2/iart-ra721-other",
      status: "stored", createdAt: "2026-11-10 09:06:00",
    });

    const detail = await getResponseDetail(d1, "iex-ra721-a4");

    expect(detail!.artefacts.map((artefact) => artefact.id)).toEqual(["iart-ra721-stored"]);
    const [artefact] = detail!.artefacts;
    expect("r2Key" in artefact).toBe(false);
    const serialised = JSON.stringify(detail!.artefacts);
    expect(serialised).not.toContain("r2Key");
    expect(serialised).not.toContain("r2_key");
    expect(serialised).not.toContain("interview-artefacts/");
    expect(artefact.fileName).toBe("ra721-datasheet.pdf");
    expect(artefact.status).toBe("stored");
  });

  it("case 6: the review is null with no row, and modelChangeOccurred maps 1/0/NULL", async () => {
    await seedA4Response();
    await seedRespondent({ id: "irsp-ra721-2", cohortId: "icoh-ra721-1" });
    await seedResponse({
      id: "iex-ra721-review-yes", respondentId: "irsp-ra721-2", guideId: "A4",
      startedAt: "2026-11-11 09:00:00",
    });
    await seedResponse({
      id: "iex-ra721-review-no", respondentId: "irsp-ra721-2", guideId: "A3",
      startedAt: "2026-11-12 09:00:00",
    });
    await seedReview({
      responseId: "iex-ra721-a4", modelChangeOccurred: 1, callHeldAt: "2026-11-14",
      createdAt: "2026-11-14 10:00:00",
    });
    await seedReview({
      responseId: "iex-ra721-review-yes", modelChangeOccurred: 0, createdAt: "2026-11-14 10:00:00",
    });
    await seedReview({
      responseId: "iex-ra721-review-no", modelChangeOccurred: null, createdAt: "2026-11-14 10:00:00",
    });

    const reviewed = await getResponseDetail(d1, "iex-ra721-a4");
    expect(reviewed!.review).toMatchObject({
      responseId: "iex-ra721-a4",
      callHeldAt: "2026-11-14",
      callHeldBy: OPERATOR,
      callMedium: "video",
      callNotes: "RA synthetic call note",
      closingPaymentForm: "invoice",
      closingNoNumber: "RA721-NO-1",
      surprisedText: "RA synthetic surprise",
      modelChangeOccurred: true,
      modelChangeNote: "RA synthetic model note",
      recordedBy: OPERATOR,
    });

    expect((await getResponseDetail(d1, "iex-ra721-review-yes"))!.review!.modelChangeOccurred).toBe(false);
    expect((await getResponseDetail(d1, "iex-ra721-review-no"))!.review!.modelChangeOccurred).toBeNull();
  });

  it("case 7: verdicts come back in insertion order with every column", async () => {
    // Inserted in the opposite order to recorded_at, so the assertion proves ORDER BY rowid.
    await seedA4Response();
    await seedVerdict({
      id: "iver-ra721-2", responseId: "iex-ra721-a4", hypothesisId: "H9",
      evidenceAnswerId: "ians-ra721-1", evidenceArtefactId: "iart-ra721-stored",
      recordedAt: "2026-11-14 11:00:00",
    });
    await seedVerdict({
      id: "iver-ra721-1", responseId: "iex-ra721-a4", hypothesisId: "H5",
      recordedAt: "2026-11-14 10:00:00",
    });

    const detail = await getResponseDetail(d1, "iex-ra721-a4");

    expect(detail!.verdicts).toEqual([
      {
        id: "iver-ra721-2",
        responseId: "iex-ra721-a4",
        hypothesisId: "H9",
        verdict: "supports",
        evidenceText: "RA synthetic evidence",
        evidenceAnswerId: "ians-ra721-1",
        evidenceArtefactId: "iart-ra721-stored",
        recordedBy: OPERATOR,
        recordedAt: "2026-11-14 11:00:00",
      },
      {
        id: "iver-ra721-1",
        responseId: "iex-ra721-a4",
        hypothesisId: "H5",
        verdict: "supports",
        evidenceText: "RA synthetic evidence",
        evidenceAnswerId: null,
        evidenceArtefactId: null,
        recordedBy: OPERATOR,
        recordedAt: "2026-11-14 10:00:00",
      },
    ]);
  });

  it("case 8: a missing id and a withdrawn respondent are null; an NS response carries no bank", async () => {
    await seedA4Response();
    await seedRespondent({
      id: "irsp-ra721-withdrawn", cohortId: "icoh-ra721-1",
      source: "operator_entry", status: "withdrawn",
    });
    await seedResponse({
      id: "iex-ra721-withdrawn", respondentId: "irsp-ra721-withdrawn", guideId: "A4",
      status: "complete", startedAt: "2026-11-13 09:00:00",
    });
    await seedCohort("icoh-ra721-ns", "NS");
    await seedRespondent({ id: "irsp-ra721-ns", cohortId: "icoh-ra721-ns", source: "user_registration" });
    await seedResponse({
      id: "iex-ra721-ns", respondentId: "irsp-ra721-ns", guideId: "NS", kind: "needs_survey",
      startedAt: "2026-11-14 09:00:00",
    });
    await seedAnswer({
      id: "ians-ra721-ns", responseId: "iex-ra721-ns", questionId: "NS.01",
      answerText: "RA synthetic answer 1", createdAt: "2026-11-14 09:01:00",
    });

    expect(await getResponseDetail(d1, MISSING)).toBeNull();
    expect(await getResponseDetail(d1, "iex-ra721-withdrawn")).toBeNull();

    const ns = await getResponseDetail(d1, "iex-ra721-ns");
    expect(ns).not.toBeNull();
    expect(ns!.bank).toBeNull();
    expect(ns!.response.guideId).toBe("NS");
    expect(ns!.answers.map((answer) => answer.id)).toEqual(["ians-ra721-ns"]);
    expect(ns!.transcript).toEqual([]);
    expect(ns!.artefacts).toEqual([]);
    expect(ns!.verdicts).toEqual([]);
  });

  it("case 9: the current consent and its notice details are served, and absent fields are null", async () => {
    await seedA4Response();
    await seedRespondent({ id: "irsp-ra721-no-consent", cohortId: "icoh-ra721-1" });
    await seedResponse({
      id: "iex-ra721-no-consent", respondentId: "irsp-ra721-no-consent", guideId: "A4",
      startedAt: "2026-11-15 09:00:00",
    });
    await seedRespondent({ id: "irsp-ra721-self", cohortId: "icoh-ra721-1" });
    await seedResponse({
      id: "iex-ra721-self", respondentId: "irsp-ra721-self", guideId: "A4",
      startedAt: "2026-11-15 09:00:00",
    });
    await seedConsent({
      id: "icons-ra721-operator", respondentId: "irsp-ra721-1", method: "operator_attested",
      noticeGivenMethod: "read_aloud", noticeGivenAt: "2026-11-15",
    });
    await seedConsent({
      id: "icons-ra721-self", respondentId: "irsp-ra721-self", method: "self",
    });

    const operator = await getResponseDetail(d1, "iex-ra721-a4");
    expect(operator!.consent).toMatchObject({
      id: "icons-ra721-operator",
      respondentId: "irsp-ra721-1",
      consentTextVersion: "consent@2-live",
      method: "operator_attested",
      recordedBy: OPERATOR,
      noticeGivenMethod: "read_aloud",
      noticeGivenAt: "2026-11-15",
    });

    const noConsent = await getResponseDetail(d1, "iex-ra721-no-consent");
    expect(noConsent!.consent).toBeNull();

    const self = await getResponseDetail(d1, "iex-ra721-self");
    expect(self!.consent).toMatchObject({
      consentTextVersion: "consent@2-live",
      method: "self",
      recordedBy: null,
      noticeGivenMethod: null,
      noticeGivenAt: null,
    });
  });
});
