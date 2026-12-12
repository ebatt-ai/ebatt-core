/**
 * EBATT-BUGFIX-2844: the retained surface of `answer-from-transcript.ts`. The old transcript
 * answer writer was removed once the EBATT-859 scripted turn became the only production writer;
 * what remains is the separator `scorer.test.ts` pins and the guarded AI answer upsert
 * `turn-writer.ts` executes.
 */
import { describe, expect, it } from "vitest";
import {
  TRANSCRIPT_ANSWER_SEPARATOR,
  UPSERT_AI_ANSWER_SQL,
} from "@/lib/interviews/ai/answer-from-transcript";

describe("answer-from-transcript — the retained surface", () => {
  it("keeps the answer separator the eval scorer copies", () => {
    expect(TRANSCRIPT_ANSWER_SEPARATOR).toBe("\n\n");
  });

  it("keeps the guarded AI answer upsert", () => {
    expect(UPSERT_AI_ANSWER_SQL).toContain("ON CONFLICT(response_id, question_id) DO UPDATE");
    expect(UPSERT_AI_ANSWER_SQL).toContain("WHERE interview_answers.source = 'ai'");
    expect(UPSERT_AI_ANSWER_SQL).toContain("json_each(c.modes_json)");
    expect(UPSERT_AI_ANSWER_SQL).toContain("json_each.value = 'ai'");
    expect(UPSERT_AI_ANSWER_SQL).toContain("RETURNING id");
  });
});
