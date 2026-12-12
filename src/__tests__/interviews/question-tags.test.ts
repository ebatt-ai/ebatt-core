/**
 * EBATT-710 Sprint 2, SPEC:487-490 cases 6-9 (amendments A3 and A4). Tags are operator-only
 * (PRD §7.4) and live only in the server-only question-tags.ts; the set module and the respondent
 * view never import it. The tag table is exactly the five markers 01 §5 states and the goal lists
 * are exactly the H-ids on each guide's "Goal:" line (K-ids are not goals).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import {
  INTERVIEW_GUIDE_GOALS, INTERVIEW_QUESTION_TAGS, guideGoalHypotheses, operatorBankView, questionTags,
} from "@/lib/interviews/content/question-tags";
import { bankSet, findQuestion } from "@/lib/interviews/content/question-bank";

const SOURCE = readFileSync(
  join(process.cwd(), "src/lib/interviews/content/question-tags.ts"), "utf-8",
);

describe("EBATT-710 Sprint 2 — server-only tags", () => {
  it("holds exactly the five stated question tags", () => {
    expect(Object.keys(INTERVIEW_QUESTION_TAGS).sort()).toEqual([
      "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
    ]);
    expect(INTERVIEW_QUESTION_TAGS["A4.08"]).toEqual(["H15"]);
    expect(INTERVIEW_QUESTION_TAGS["A4.09"]).toEqual(["OD-38"]);
    expect(INTERVIEW_QUESTION_TAGS["A4.10"]).toEqual(["OD-38"]);
    expect(INTERVIEW_QUESTION_TAGS["A4.11"]).toEqual(["OD-36"]);
    expect(INTERVIEW_QUESTION_TAGS["CC.01"]).toEqual(["H9"]);
    for (const id of Object.keys(INTERVIEW_QUESTION_TAGS)) {
      expect(findQuestion(id), id).not.toBeNull();
      expect(questionTags(id), id).toEqual(INTERVIEW_QUESTION_TAGS[id]);
    }
    expect(questionTags("A4.01")).toEqual([]);
    expect(questionTags("A9.99")).toEqual([]);
  });

  it("holds exactly the guide goal H-ids, with no K-id", () => {
    expect(INTERVIEW_GUIDE_GOALS).toEqual({
      A1: ["H2", "H7", "H8", "H10"], A2: ["H3", "H8", "H12"], A3: ["H1", "H4", "H7", "H11"],
      A4: ["H5", "H9"], A5: ["H6"], A6: ["H4"], A7: ["H4", "H11"],
    });
    for (const goals of Object.values(INTERVIEW_GUIDE_GOALS)) {
      for (const tag of goals) expect(tag).toMatch(/^H\d+$/);
    }
    expect(JSON.stringify(INTERVIEW_GUIDE_GOALS)).not.toMatch(/K\d+/);
    expect(guideGoalHypotheses("A5")).toEqual(["H6"]);
    expect(guideGoalHypotheses("A4")).toEqual(["H5", "H9"]);
  });

  it("builds the operator view with tags and goals and the set's own ids and texts", () => {
    const set = bankSet("A4")!;
    const view = operatorBankView(set);
    expect(view.view).toBe("operator");
    expect(view.version).toBe("A4@2");
    expect(view.currentVersion).toBe("A4@2");
    expect(view.contentStatus).toBe("draft");
    expect(view.goalHypotheses).toEqual(["H5", "H9"]);
    expect(view.questions.map((q) => q.id)).toEqual(set.questions.map((q) => q.id));
    expect(view.questions.map((q) => q.text)).toEqual(set.questions.map((q) => q.text));
    expect(view.questions.find((q) => q.id === "A4.08")!.tags).toEqual(["H15"]);
    expect(view.questions.find((q) => q.id === "A4.01")!.tags).toEqual([]);
  });

  it("starts with the server-only import", () => {
    const withoutHeader = SOURCE.replace(/^\s*\/\*\*[\s\S]*?\*\/\s*/, "");
    const firstLine = withoutHeader.split("\n").find((line) => line.trim() !== "");
    expect(firstLine?.trim()).toBe('import "server-only";');
  });
});
