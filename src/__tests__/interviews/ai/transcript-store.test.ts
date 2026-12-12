/**
 * EBATT-722 Sprint 1, SPEC §5 S1 cases 1-7 plus A7's character sum and the MAX-vs-counter case
 * (plan Phase 1.3). The store is exercised over real SQLite (`node:sqlite`) with migrations 0100
 * and 0101 applied — never a mock — through the shared adapter in `../helpers/sqlite-d1.ts`, whose
 * `RETURNING` path is what `appendMessage` reads.
 *
 * The lost-seq retry is NOT reproducible here: `node:sqlite` is single-threaded and the seq is
 * computed inside the statement, so a same-seq conflict cannot be forced. The MAX + 1 case pins the
 * seq source; the retry itself is verified by code reading and by the Sprint 5 probe's real D1 row.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openSqlite, type SqliteDb } from "../../../../scripts/lib/local-d1-sqlite";
import type { D1Database } from "@/lib/cloudflare-types";
import { createSqliteD1, migrationSql, type RunLog } from "../helpers/sqlite-d1";
import {
  appendMessage,
  countRespondentTurns,
  listMessages,
  messagesBySeq,
  transcriptChars,
} from "@/lib/interviews/ai/transcript-store";

const COHORT_ID = "icoh-722";
const GATE_ID = "igate-722";
const CONTENT = " leading, trailing and an apostrophe\nsecond line ";

let db: SqliteDb;
let d1: D1Database;
let runs: RunLog[];
let seeded = 0;

beforeEach(() => {
  db = openSqlite(":memory:");
  db.exec("PRAGMA foreign_keys = ON");
  db.exec(migrationSql("interview-capture-core"));
  db.exec(migrationSql("interview-capture-transcript-artefacts"));
  db.exec(migrationSql("interview-message-flow"));
  ({ db: d1, runs } = createSqliteD1(db));
  seeded = 0;
  db.exec(`
    INSERT INTO interview_cohorts (id, kind, guide_id, name, created_by)
    VALUES ('${COHORT_ID}', 'invited', 'A4', 'EBATT-722 transcript cohort', 'u-operator-722');
    INSERT INTO interview_gate_confirmations
      (id, cohort_id, checklist_version, consent_text_version, items_json, confirmed_by)
    VALUES ('${GATE_ID}', '${COHORT_ID}', 'v1', 'v1', '["a"]', 'u-operator-722');
  `);
});

afterEach(() => {
  db.close();
});

interface SeedOptions {
  invitationStatus?: string;
  respondentStatus?: string;
  responseStatus?: string;
  guideId?: string;
}

/** One invitation → respondent → response chain, through `db.exec` with this file's own constants. */
function seedChain(over: SeedOptions = {}): { invitationId: string; respondentId: string; responseId: string } {
  seeded += 1;
  const suffix = String(seeded);
  const invitationId = `iinv-722-${suffix}`;
  const respondentId = `iresp-722-${suffix}`;
  const responseId = `iresponse-722-${suffix}`;
  const invitationStatus = over.invitationStatus ?? "sent";
  const respondentStatus = over.respondentStatus ?? "active";
  const responseStatus = over.responseStatus ?? "in_progress";
  const guideId = over.guideId ?? "A4";
  db.exec(`
    INSERT INTO interview_invitations
      (id, cohort_id, email, channel_role, status, gate_confirmation_id, created_by)
    VALUES ('${invitationId}', '${COHORT_ID}', 'ra722-${suffix}@e2e.invalid', 'installer',
            '${invitationStatus}', '${GATE_ID}', 'u-operator-722');
    INSERT INTO interview_respondents (id, invitation_id, cohort_id, source, status)
    VALUES ('${respondentId}', '${invitationId}', '${COHORT_ID}', 'invited', '${respondentStatus}');
    INSERT INTO interview_responses (id, respondent_id, guide_id, bank_version, status)
    VALUES ('${responseId}', '${respondentId}', '${guideId}', 'A4@2', '${responseStatus}');
  `);
  return { invitationId, respondentId, responseId };
}

/** The response's stored row count, read straight from SQLite. */
function rowCount(responseId: string): number {
  const rows = db
    .prepare(`SELECT COUNT(*) AS n FROM interview_messages WHERE response_id = '${responseId}'`)
    .all();
  return Number(rows[0].n);
}

describe("EBATT-722 Sprint 1 — transcript store append", () => {
  it("takes seqs 1, 2, 3 per response and stores content byte-equal", async () => {
    const { responseId } = seedChain();
    expect(await appendMessage(d1, { responseId, role: "respondent", content: CONTENT })).toBe(1);
    expect(
      await appendMessage(d1, { responseId, role: "interviewer", content: "Question?", modelId: "model-x" }),
    ).toBe(2);
    expect(await appendMessage(d1, { responseId, role: "respondent", content: "third" })).toBe(3);

    const rows = await listMessages(d1, responseId);
    expect(rows.map((row) => row.seq)).toEqual([1, 2, 3]);
    expect(rows.map((row) => row.role)).toEqual(["respondent", "interviewer", "respondent"]);
    expect(rows[0].content).toBe(CONTENT);
    expect(rows[1].modelId).toBe("model-x");
    expect(rows[0].modelId).toBeNull();

    const stored = db
      .prepare(`SELECT content FROM interview_messages WHERE response_id = '${responseId}' AND seq = 1`)
      .all();
    expect(stored[0].content).toBe(CONTENT);
  });

  it("starts each response at 1", async () => {
    const { respondentId, responseId } = seedChain();
    const second = seedChain({ guideId: "A1" });
    // The same respondent's second guide set is a second response of the same person.
    db.exec(`UPDATE interview_responses SET respondent_id = '${respondentId}' WHERE id = '${second.responseId}'`);
    expect(await appendMessage(d1, { responseId, role: "respondent", content: "one" })).toBe(1);
    expect(await appendMessage(d1, { responseId: second.responseId, role: "respondent", content: "one" })).toBe(1);
  });

  it("writes nothing for a complete response, a withdrawn respondent or a revoked invitation", async () => {
    const completed = seedChain({ responseStatus: "complete" });
    const withdrawn = seedChain({ respondentStatus: "withdrawn" });
    const revoked = seedChain({ invitationStatus: "revoked" });
    for (const { responseId } of [completed, withdrawn, revoked]) {
      expect(rowCount(responseId)).toBe(0);
      expect(await appendMessage(d1, { responseId, role: "respondent", content: "blocked" })).toBeNull();
      expect(rowCount(responseId)).toBe(0);
    }
  });

  it("takes MAX + 1 when a row exists out of band", async () => {
    const { responseId } = seedChain();
    db.exec(`
      INSERT INTO interview_messages (id, response_id, seq, role, content)
      VALUES ('imsg-out-of-band', '${responseId}', 5, 'respondent', 'out of band');
    `);
    expect(await appendMessage(d1, { responseId, role: "respondent", content: "next" })).toBe(6);
  });

  it("round-trips toolCalls and stores NULL for [] and an absent value", async () => {
    const { responseId } = seedChain();
    const toolCalls = [{ toolName: "recordAnswer", input: { questionId: "A4.03" } }];
    await appendMessage(d1, { responseId, role: "interviewer", content: "one", toolCalls });
    await appendMessage(d1, { responseId, role: "interviewer", content: "two", toolCalls: [] });
    await appendMessage(d1, { responseId, role: "respondent", content: "three" });
    const rows = await listMessages(d1, responseId);
    expect(rows[0].toolCalls).toEqual(toolCalls);
    expect(rows[1].toolCalls).toBeNull();
    expect(rows[2].toolCalls).toBeNull();
  });
});

describe("EBATT-722 Sprint 1 — transcript store reads", () => {
  it("counts only the respondent rows", async () => {
    const { responseId } = seedChain();
    await appendMessage(d1, { responseId, role: "respondent", content: "a" });
    await appendMessage(d1, { responseId, role: "interviewer", content: "b" });
    await appendMessage(d1, { responseId, role: "respondent", content: "c" });
    expect(await countRespondentTurns(d1, responseId)).toBe(2);
    expect(await countRespondentTurns(d1, seedChain().responseId)).toBe(0);
  });

  it("returns these seqs in order, never another response's, and runs no SQL for an empty list", async () => {
    const first = seedChain();
    const second = seedChain();
    await appendMessage(d1, { responseId: first.responseId, role: "respondent", content: "one" });
    await appendMessage(d1, { responseId: first.responseId, role: "interviewer", content: "two" });
    await appendMessage(d1, { responseId: first.responseId, role: "respondent", content: "three" });
    await appendMessage(d1, { responseId: second.responseId, role: "respondent", content: "other" });

    const rows = await messagesBySeq(d1, first.responseId, [3, 1]);
    expect(rows.map((row) => row.seq)).toEqual([1, 3]);
    expect(rows.map((row) => row.content)).toEqual(["one", "three"]);
    // Seq 2 exists, but on the other response: the response id is part of the lookup.
    expect(await messagesBySeq(d1, second.responseId, [2])).toEqual([]);

    const before = runs.length;
    expect(await messagesBySeq(d1, first.responseId, [])).toEqual([]);
    expect(runs.length).toBe(before);
  });

  it("sums every role's LENGTH(content) for this response only", async () => {
    const first = seedChain();
    const second = seedChain();
    expect(await transcriptChars(d1, first.responseId)).toBe(0);
    await appendMessage(d1, { responseId: first.responseId, role: "respondent", content: "12345" });
    await appendMessage(d1, { responseId: first.responseId, role: "interviewer", content: "678" });
    await appendMessage(d1, { responseId: second.responseId, role: "respondent", content: "ignored" });
    expect(await transcriptChars(d1, first.responseId)).toBe(8);
    expect(await transcriptChars(d1, second.responseId)).toBe(7);
  });
});

describe("EBATT-853 Sprint 1 — transcript store flow columns (migration 0113)", () => {
  it("round-trips questionId and kind through listMessages and messagesBySeq", async () => {
    const { responseId } = seedChain();
    await appendMessage(d1, {
      responseId,
      role: "interviewer",
      content: "Question?",
      questionId: "A4.02",
      kind: "ask",
    });
    const rows = await listMessages(d1, responseId);
    expect(rows[0].questionId).toBe("A4.02");
    expect(rows[0].kind).toBe("ask");
    const bySeq = await messagesBySeq(d1, responseId, [1]);
    expect(bySeq[0].questionId).toBe("A4.02");
    expect(bySeq[0].kind).toBe("ask");
  });

  it("stores NULL for both flow columns when the caller omits them (today's route path)", async () => {
    const { responseId } = seedChain();
    await appendMessage(d1, { responseId, role: "respondent", content: "no flow fields" });
    const rows = await listMessages(d1, responseId);
    expect(rows[0].questionId).toBeNull();
    expect(rows[0].kind).toBeNull();
  });

  it("reads an out-of-band pre-0113 row with both flow columns null", async () => {
    const { responseId } = seedChain();
    db.exec(`
      INSERT INTO interview_messages (id, response_id, seq, role, content)
      VALUES ('imsg-pre-0113', '${responseId}', 1, 'respondent', 'old shape');
    `);
    const rows = await listMessages(d1, responseId);
    expect(rows).toHaveLength(1);
    expect(rows[0].content).toBe("old shape");
    expect(rows[0].questionId).toBeNull();
    expect(rows[0].kind).toBeNull();
  });
});
