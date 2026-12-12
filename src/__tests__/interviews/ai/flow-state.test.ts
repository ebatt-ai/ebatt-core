/**
 * EBATT-853 Sprint 2 — the pure flow-state projection (SPEC §5 Sprint 2 cases 1-11).
 *
 * Cases 1-10 are pure: `deriveFlowState` over a pinned A4@2 set, answer rows and message rows, with
 * no database. Case 11 is real SQLite (`node:sqlite`) with migrations 0100, 0101, 0111, 0112 and
 * 0113 applied: it inserts message rows with only the pre-0113 columns and reads them through the
 * real `listMessages`, proving the old-row fallback end to end. Case 12 (the AI-module census and
 * the no-SDK/no-`@/lib/ai`/no-`console.log` fence) lives in `interview-ai-architecture.test.ts`.
 */
import { afterEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql } from "../helpers/sqlite-d1";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { deriveFlowState, type FlowAnswer, type FlowMessage } from "@/lib/interviews/ai/flow-state";
import { listMessages } from "@/lib/interviews/ai/transcript-store";
import type { InterviewMessageKind, InterviewMessageRole } from "@/lib/interviews/vocab";

const CORE = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

const set = bankSet("A4", "A4@2");
if (!set) throw new Error("the bank has no A4@2 set");

/** One message row in the projection's shape; every case passes `seq` explicitly. */
function message(
  role: InterviewMessageRole,
  questionId: string | null,
  kind: InterviewMessageKind | null,
  seq: number,
): FlowMessage {
  return { seq, role, questionId, kind };
}

/** One answer row in the projection's shape (only `questionId` is read). */
function answer(questionId: string): FlowAnswer {
  return { questionId };
}

describe("EBATT-853 — deriveFlowState pure cases", () => {
  it("1: with no messages and no answers, the cursor is the first core question", () => {
    const state = deriveFlowState(set, [], []);
    expect(state.cursorQuestionId).toBe("A4.01");
    expect(state.openQuestionIds).toEqual(CORE);
    expect(state.passedQuestionIds).toEqual([]);
    expect(state.nonAdvancingReplies).toBe(0);
  });

  it("2: an ask for A4.01 makes A4.01 the cursor", () => {
    const state = deriveFlowState(set, [], [message("interviewer", "A4.01", "ask", 1)]);
    expect(state.cursorQuestionId).toBe("A4.01");
  });

  it("3: an answer for A4.01 advances the cursor to A4.02 and closes A4.01", () => {
    const state = deriveFlowState(set, [answer("A4.01")], []);
    expect(state.cursorQuestionId).toBe("A4.02");
    expect(state.openQuestionIds).not.toContain("A4.01");
    expect(state.openQuestionIds).toContain("A4.02");
  });

  it("4: refusal and other against A4.02 count twice and leave the cursor in place", () => {
    const messages = [
      message("interviewer", "A4.02", "skip_offer", 1),
      message("respondent", "A4.02", "refusal", 2),
      message("respondent", "A4.02", "other", 3),
    ];
    const state = deriveFlowState(set, [], messages);
    expect(state.cursorQuestionId).toBe("A4.02");
    expect(state.nonAdvancingReplies).toBe(2);
  });

  it("5: a later ask for A4.03 passes unanswered A4.02, which stays open", () => {
    const messages = [
      message("interviewer", "A4.02", "ask", 1),
      message("interviewer", "A4.03", "ask", 2),
    ];
    const state = deriveFlowState(set, [answer("A4.01")], messages);
    expect(state.cursorQuestionId).toBe("A4.03");
    expect(state.passedQuestionIds).toEqual(["A4.02"]);
    expect(state.openQuestionIds).toContain("A4.02");
  });

  it("6: a form answer for A4.02 while it is asked advances the cursor past it", () => {
    const state = deriveFlowState(set, [answer("A4.02")], [
      message("interviewer", "A4.02", "ask", 1),
    ]);
    expect(state.cursorQuestionId).toBe("A4.03");
    expect(state.openQuestionIds).not.toContain("A4.02");
    expect(state.passedQuestionIds).not.toContain("A4.02");
  });

  it("7: every core question answered leaves no cursor and no open or passed questions", () => {
    const state = deriveFlowState(set, CORE.map(answer), []);
    expect(state.cursorQuestionId).toBeNull();
    expect(state.openQuestionIds).toEqual([]);
    expect(state.passedQuestionIds).toEqual([]);
    expect(state.nonAdvancingReplies).toBe(0);
  });

  it("8: a close row leaves no cursor and puts every open question in both lists", () => {
    const state = deriveFlowState(set, [answer("A4.01")], [
      message("interviewer", "A4.02", "ask", 1),
      message("interviewer", "A4.02", "close", 2),
    ]);
    expect(state.cursorQuestionId).toBeNull();
    expect(state.openQuestionIds).toContain("A4.02");
    expect(state.passedQuestionIds).toEqual(state.openQuestionIds);
    expect(state.passedQuestionIds).not.toContain("A4.01");
  });

  it("9: unread and choice against the cursor do not spend the allowance", () => {
    const messages = [
      message("interviewer", "A4.01", "ask", 1),
      message("respondent", "A4.01", "unread", 2),
      message("respondent", "A4.01", "choice", 3),
    ];
    const state = deriveFlowState(set, [], messages);
    expect(state.cursorQuestionId).toBe("A4.01");
    expect(state.nonAdvancingReplies).toBe(0);
  });

  it("10: a respondent row naming another question does not count against the cursor", () => {
    const messages = [
      message("interviewer", "A4.01", "ask", 1),
      message("respondent", "A4.02", "refusal", 2),
    ];
    const state = deriveFlowState(set, [], messages);
    expect(state.cursorQuestionId).toBe("A4.01");
    expect(state.nonAdvancingReplies).toBe(0);
  });
});

describe("EBATT-853 — deriveFlowState over old-shaped rows (node:sqlite)", () => {
  let db: SqliteDb | undefined;

  afterEach(() => {
    db?.close();
    db = undefined;
  });

  it("11: pre-0113 message rows read NULL flow columns and derive the first unanswered question", async () => {
    db = openSqlite(":memory:");
    db.exec("PRAGMA foreign_keys = ON");
    db.exec(migrationSql("interview-capture-core"));
    db.exec(migrationSql("interview-capture-transcript-artefacts"));
    db.exec(migrationSql("interview-cohort-closed-at"));
    db.exec(migrationSql("interview-copy-email-outcome"));
    db.exec(migrationSql("interview-message-flow"));
    const d1: D1Database = createSqliteD1(db).db;
    const responseId = "ires-853-flow";
    db.exec(`
      INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
        VALUES ('icoh-853-flow', 'invited', 'A4', 'EBATT-853 flow cohort', 'u-operator-853');
      INSERT INTO interview_invitations
        (id, cohort_id, email, channel_role, status, created_by)
        VALUES ('iinv-853-flow', 'icoh-853-flow', 'ra853-flow@e2e.invalid', 'installer', 'sent', 'u-operator-853');
      INSERT INTO interview_respondents (id, invitation_id, cohort_id, source)
        VALUES ('irsp-853-flow', 'iinv-853-flow', 'icoh-853-flow', 'invited');
      INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
        VALUES ('${responseId}', 'irsp-853-flow', 'A4', 'A4@2', 'in_progress');
      INSERT INTO interview_messages (id, response_id, seq, role, content)
        VALUES ('imsg-853-flow-1', '${responseId}', 1, 'interviewer', 'Old question?'),
               ('imsg-853-flow-2', '${responseId}', 2, 'respondent', 'Old answer.');
    `);

    const rows = await listMessages(d1, responseId);
    expect(rows.map((row) => row.questionId)).toEqual([null, null]);
    expect(rows.map((row) => row.kind)).toEqual([null, null]);

    const state = deriveFlowState(set, [], rows);
    expect(state.cursorQuestionId).toBe("A4.01");
    expect(state.openQuestionIds).toEqual(CORE);
    expect(state.passedQuestionIds).toEqual([]);
    expect(state.nonAdvancingReplies).toBe(0);
  });
});
