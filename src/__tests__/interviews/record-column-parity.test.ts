/**
 * EBATT-701 Sprint 3: every field of the eleven interview records maps to a real column of
 * migrations 0100, 0101 and 0111, in the same order.
 *
 * Real SQLite (Node 22 `node:sqlite` through scripts/lib/local-d1-sqlite.ts) with
 * `PRAGMA foreign_keys = ON` — openSqlite sets only the busy timeout. The real 0100 migration runs
 * first because 0101's foreign keys name its tables; both are resolved by suffix, so an A1 renumber
 * is a rename and not an edit here.
 *
 * The maps are annotated `Record<keyof T, string>`: `tsc` rejects a record field with no map entry
 * and the excess-property check rejects a map key with no field. That compile-time guard is the
 * reason every map below carries its annotation; the runtime cases check order, coverage and that
 * there are exactly eleven `interview_*` tables. `InterviewLiveMeta` has no table of its own (it is
 * the parsed shape of interview_responses.live_meta_json), so it is deliberately absent here.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { openSqlite, type SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type {
  InterviewCohort, InterviewGateConfirmation, InterviewInvitation,
} from "@/lib/interviews/types";
import type {
  InterviewAnswer, InterviewArtefact, InterviewConsent, InterviewMessage, InterviewRespondent,
  InterviewResponse, InterviewReview, InterviewVerdict,
} from "@/lib/interviews/response-types";

type Row = Record<string, unknown>;

const dir = join(process.cwd(), "migrations");

/** The migration by suffix: an A1 renumber is a rename, not an edit to this file. */
const migration = (suffix: string): string => {
  const files = readdirSync(dir).filter((f) => new RegExp(`^\\d{4}_${suffix}\\.sql$`).test(f));
  if (files.length !== 1) throw new Error(`expected exactly 1 *${suffix}.sql, found ${files.length}`);
  return readFileSync(join(dir, files[0]), "utf-8");
};

const coreSql = migration("interview-capture-core");
const transcriptSql = migration("interview-capture-transcript-artefacts");
const closedAtSql = migration("interview-cohort-closed-at");
const copyEmailSql = migration("interview-copy-email-outcome");
const noticeSql = migration("interview-consent-notice-given");

/** The eleven `interview_*` tables 0100 and 0101 create. */
const EXPECTED_TABLES = [
  "interview_answers",
  "interview_artefacts",
  "interview_cohorts",
  "interview_consents",
  "interview_gate_confirmations",
  "interview_invitations",
  "interview_messages",
  "interview_respondents",
  "interview_responses",
  "interview_reviews",
  "interview_verdicts",
] as const;

const COHORT_COLUMNS: Record<keyof InterviewCohort, string> = {
  id: "id",
  kind: "kind",
  guideId: "guide_id",
  name: "name",
  aiEnabled: "ai_enabled",
  status: "status",
  notes: "notes",
  createdBy: "created_by",
  createdAt: "created_at",
  updatedAt: "updated_at",
  closedAt: "closed_at",
};

const GATE_CONFIRMATION_COLUMNS: Record<keyof InterviewGateConfirmation, string> = {
  id: "id",
  cohortId: "cohort_id",
  checklistVersion: "checklist_version",
  consentTextVersion: "consent_text_version",
  itemIds: "items_json",
  confirmedBy: "confirmed_by",
  confirmedAt: "confirmed_at",
  revokedAt: "revoked_at",
  revokedBy: "revoked_by",
  revokeReason: "revoke_reason",
};

const INVITATION_COLUMNS: Record<keyof InterviewInvitation, string> = {
  id: "id",
  cohortId: "cohort_id",
  email: "email",
  personName: "person_name",
  organisationName: "organisation_name",
  channelRole: "channel_role",
  status: "status",
  gateConfirmationId: "gate_confirmation_id",
  sendAttempts: "send_attempts",
  claimedAt: "claimed_at",
  sentAt: "sent_at",
  sentBy: "sent_by",
  firstOpenedAt: "first_opened_at",
  createdBy: "created_by",
  createdAt: "created_at",
  updatedAt: "updated_at",
};

const RESPONDENT_COLUMNS: Record<keyof InterviewRespondent, string> = {
  id: "id",
  invitationId: "invitation_id",
  cohortId: "cohort_id",
  source: "source",
  userId: "user_id",
  manufacturerUserId: "manufacturer_user_id",
  email: "email",
  personName: "person_name",
  organisationName: "organisation_name",
  roleTitle: "role_title",
  channelRole: "channel_role",
  country: "country",
  sectors: "sectors_json",
  sectorOther: "sector_other",
  status: "status",
  withdrawnAt: "withdrawn_at",
  createdAt: "created_at",
  updatedAt: "updated_at",
};

const CONSENT_COLUMNS: Record<keyof InterviewConsent, string> = {
  id: "id",
  respondentId: "respondent_id",
  consentTextVersion: "consent_text_version",
  modes: "modes_json",
  method: "method",
  recordedBy: "recorded_by",
  acceptedAt: "accepted_at",
  supersededAt: "superseded_at",
  noticeGivenMethod: "notice_given_method",
  noticeGivenAt: "notice_given_at",
};

const RESPONSE_COLUMNS: Record<keyof InterviewResponse, string> = {
  id: "id",
  respondentId: "respondent_id",
  kind: "kind",
  guideId: "guide_id",
  bankVersion: "bank_version",
  mode: "mode",
  status: "status",
  completionBasis: "completion_basis",
  enteredBy: "entered_by",
  liveMeta: "live_meta_json",
  startedAt: "started_at",
  completedAt: "completed_at",
  updatedAt: "updated_at",
  copyEmailStatus: "copy_email_status",
  copyEmailAddress: "copy_email_address",
  copyEmailAt: "copy_email_at",
};

const ANSWER_COLUMNS: Record<keyof InterviewAnswer, string> = {
  id: "id",
  responseId: "response_id",
  questionId: "question_id",
  questionRev: "question_rev",
  disposition: "disposition",
  answerText: "answer_text",
  structured: "structured_json",
  source: "source",
  sourceMessageSeqs: "source_message_seqs_json",
  aiSummary: "ai_summary",
  aiSummaryModel: "ai_summary_model",
  createdAt: "created_at",
  updatedAt: "updated_at",
};

const REVIEW_COLUMNS: Record<keyof InterviewReview, string> = {
  id: "id",
  responseId: "response_id",
  callHeldAt: "call_held_at",
  callHeldBy: "call_held_by",
  callMedium: "call_medium",
  callNotes: "call_notes",
  closingPaymentForm: "closing_payment_form",
  closingNoNumber: "closing_no_number",
  surprisedText: "surprised_text",
  modelChangeOccurred: "model_change_occurred",
  modelChangeNote: "model_change_note",
  recordedBy: "recorded_by",
  createdAt: "created_at",
  updatedAt: "updated_at",
};

const VERDICT_COLUMNS: Record<keyof InterviewVerdict, string> = {
  id: "id",
  responseId: "response_id",
  hypothesisId: "hypothesis_id",
  verdict: "verdict",
  evidenceText: "evidence_text",
  evidenceAnswerId: "evidence_answer_id",
  evidenceArtefactId: "evidence_artefact_id",
  recordedBy: "recorded_by",
  recordedAt: "recorded_at",
};

const MESSAGE_COLUMNS: Record<keyof InterviewMessage, string> = {
  id: "id",
  responseId: "response_id",
  seq: "seq",
  role: "role",
  content: "content",
  modelId: "model_id",
  toolCalls: "tool_calls_json",
  createdAt: "created_at",
};

const ARTEFACT_COLUMNS: Record<keyof InterviewArtefact, string> = {
  id: "id",
  respondentId: "respondent_id",
  responseId: "response_id",
  questionId: "question_id",
  r2Key: "r2_key",
  fileName: "file_name",
  contentType: "content_type",
  sizeBytes: "size_bytes",
  sha256: "sha256",
  description: "description",
  uploadedBy: "uploaded_by",
  status: "status",
  createdAt: "created_at",
};

const COLUMN_MAPS: Record<string, Record<string, string>> = {
  interview_cohorts: COHORT_COLUMNS,
  interview_gate_confirmations: GATE_CONFIRMATION_COLUMNS,
  interview_invitations: INVITATION_COLUMNS,
  interview_respondents: RESPONDENT_COLUMNS,
  interview_consents: CONSENT_COLUMNS,
  interview_responses: RESPONSE_COLUMNS,
  interview_answers: ANSWER_COLUMNS,
  interview_reviews: REVIEW_COLUMNS,
  interview_verdicts: VERDICT_COLUMNS,
  interview_messages: MESSAGE_COLUMNS,
  interview_artefacts: ARTEFACT_COLUMNS,
};

let db: SqliteDb;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(coreSql);
  db.exec(transcriptSql);
  db.exec(closedAtSql);
  db.exec(copyEmailSql);
  db.exec(noticeSql);
});

afterEach(() => {
  db.close();
});

describe("interview record column parity", () => {
  it("should map every field of each of the eleven records to its table's columns, in order, with every column covered", () => {
    for (const [table, map] of Object.entries(COLUMN_MAPS)) {
      const columns = db.prepare(`PRAGMA table_info(${table})`).all() as Row[];
      const names = columns.map((column) => column.name as string);
      expect(names, `${table} columns`).toEqual(Object.values(map));
      expect(new Set(Object.values(map)).size, `${table} distinct columns`).toBe(
        Object.values(map).length,
      );
    }
  });

  it("should cover exactly the eleven interview_* tables, no more and no fewer", () => {
    const rows = db
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'interview_%' ORDER BY name")
      .all() as Row[];
    const tables = rows.map((row) => row.name as string);
    expect(tables).toEqual([...EXPECTED_TABLES]);
    expect(Object.keys(COLUMN_MAPS).sort()).toEqual(tables);
  });
});
