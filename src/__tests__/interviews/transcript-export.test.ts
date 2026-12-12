/**
 * EBATT-868 Sprint 2, SPEC §5 test case 1: the transcript export library.
 *
 * The seven columns, the seq order, the empty flow cells of a pre-0113 row and the formula
 * neutralisation all come from the stored row through the shared `csvDocument`; this suite pins
 * that the library projects exactly the columns it names and does not re-implement the writer.
 */
import { describe, expect, it } from "vitest";
import type { InterviewMessageFlow } from "@/lib/interviews/ai/transcript-store";
import {
  TRANSCRIPT_EXPORT_COLUMNS, transcriptExportCsv, transcriptExportRows,
} from "@/lib/interviews/transcript-export";

function message(overrides: Partial<InterviewMessageFlow> = {}): InterviewMessageFlow {
  return {
    id: "msg-1",
    responseId: "resp-1",
    seq: 1,
    role: "respondent",
    content: "Hello",
    modelId: null,
    toolCalls: null,
    createdAt: "2026-11-10T09:00:00Z",
    questionId: null,
    kind: null,
    ...overrides,
  };
}

describe("EBATT-868 Sprint 2 — transcript export library", () => {
  it("names exactly the seven stored columns, in order", () => {
    expect([...TRANSCRIPT_EXPORT_COLUMNS]).toEqual([
      "seq", "role", "questionId", "kind", "content", "modelId", "createdAt",
    ]);
  });

  it("copies and sorts rows ascending by seq, projecting exactly the seven columns", () => {
    const given = [
      message({ id: "m3", seq: 3, role: "interviewer", content: "third", questionId: "A4.04", kind: "re_ask" }),
      message({ id: "m1", seq: 1, role: "interviewer", content: "first", questionId: "A4.03", kind: "ask" }),
    ];
    const rows = transcriptExportRows(given);

    expect(rows.map((row) => row.seq)).toEqual([1, 3]);
    expect(Object.keys(rows[0]).sort()).toEqual([...TRANSCRIPT_EXPORT_COLUMNS].sort());
    expect(given.map((row) => row.seq)).toEqual([3, 1]);
  });

  it("writes the exact header and one data line for a stored row", () => {
    const csv = transcriptExportCsv([
      message({ seq: 2, role: "respondent", content: "Hello", questionId: "A4.03", kind: "answer" }),
    ]);

    expect(csv).toBe(
      "seq,role,questionId,kind,content,modelId,createdAt\r\n"
      + "2,respondent,A4.03,answer,Hello,,2026-11-10T09:00:00Z\r\n",
    );
  });

  it("leaves questionId and kind empty for a pre-0113 row", () => {
    const csv = transcriptExportCsv([
      message({ seq: 4, role: "respondent", content: "old row", questionId: null, kind: null }),
    ]);
    const line = csv.split("\r\n")[1];

    expect(line).toBe("4,respondent,,,old row,,2026-11-10T09:00:00Z");
  });

  it("neutralises a content value beginning =, +, - or @ through the shared writer", () => {
    for (const content of ["=1+1", "+SUM(A1)", "-1", "@cmd"]) {
      const csv = transcriptExportCsv([message({ content })]);
      expect(csv.split("\r\n")[1], content).toContain(`'${content}`);
    }
  });
});
