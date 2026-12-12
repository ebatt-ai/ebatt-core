/**
 * EBATT-726 Sprint 2: the operator live-entry body contract (SPEC §4.2, §5 S2; plan §16.7).
 * Pure Zod — no D1, no mocks and no snapshot. Fixtures are synthetic (`ra726-*` ids, `*@e2e.invalid`
 * addresses, "RA synthetic …" text; A9). The schema never applies the full-set, duplicate or text
 * rules: those are `operatorEntryProblem`'s 400 with `questionIds`, which case 10 pins.
 */
import { describe, expect, it } from "vitest";
import type { ZodIssue } from "zod";
import {
  OPERATOR_ENTRY_ANSWERS_MAX, OPERATOR_ENTRY_MESSAGES, OPERATOR_ENTRY_STANDARD, PRESENT_NAMES_MAX,
  operatorEntrySchema,
} from "@/lib/interviews/operator-entry-schema";

/** A4@2's twelve core questions: A4.01-A4.11 plus CC.01. */
const A4_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

interface RawAnswer {
  questionId: string;
  disposition: string;
  answerText?: string;
  [key: string]: unknown;
}

/** The raw JSON body shape, loose enough for each case to add or break one field. */
interface RawBody {
  cohortId: string;
  guideId: string;
  consentTextVersion: string;
  consentAttested: boolean;
  noticeGiven: Record<string, unknown>;
  respondent: Record<string, unknown>;
  interview: Record<string, unknown>;
  answers: RawAnswer[];
  [key: string]: unknown;
}

/** A full A4 body: one answer per core question, the second declined, one sector plus sectorOther. */
function validBody(): RawBody {
  return {
    cohortId: "ra726-cohort-a4",
    guideId: "A4",
    consentTextVersion: "consent@1",
    consentAttested: true,
    noticeGiven: { method: "read_aloud", date: "2026-11-09" },
    respondent: {
      channelRole: "installer",
      sectors: ["telecom_standby"],
      sectorOther: "RA synthetic microgrid",
      personName: "RA Synthetic Person",
      organisationName: "RA Synthetic Firm",
      email: "ra726-respondent@e2e.invalid",
      roleTitle: "RA synthetic role",
      country: "RA synthetic country",
    },
    interview: {
      date: "2026-11-10",
      medium: "in_person",
      presentNames: ["RA Synthetic Person"],
    },
    answers: A4_IDS.map((questionId, index): RawAnswer => (index === 1
      ? { questionId, disposition: "declined" }
      : { questionId, disposition: "answered", answerText: `RA synthetic answer ${questionId}` })),
  };
}

/** The issues a mutation of the valid body produces; empty when the body parses. */
function errorsAfter(mutate: (body: RawBody) => void): ZodIssue[] {
  const body = validBody();
  mutate(body);
  const parsed = operatorEntrySchema.safeParse(body);
  return parsed.success ? [] : parsed.error.issues;
}

/** The dotted issue paths a mutation produces. */
function pathsAfter(mutate: (body: RawBody) => void): string[] {
  return errorsAfter(mutate).map((issue) => issue.path.join("."));
}

/** The unknown keys a mutation adds, as `<object path>.<key>`; zod reports them in `issue.keys`. */
function unknownFields(mutate: (body: RawBody) => void): string[] {
  return errorsAfter(mutate).flatMap((issue) => {
    if (issue.code !== "unrecognized_keys") return [];
    const prefix = issue.path.length === 0 ? "" : `${issue.path.join(".")}.`;
    return issue.keys.map((key) => `${prefix}${key}`);
  });
}

/** The body without one top-level key. */
function withoutKey(body: RawBody, key: string): Record<string, unknown> {
  const copy: Record<string, unknown> = { ...body };
  delete copy[key];
  return copy;
}

describe("operatorEntrySchema (EBATT-726 Sprint 2)", () => {
  it("case 1: a full A4 body parses unchanged", () => {
    const body = validBody();

    const parsed = operatorEntrySchema.safeParse(body);

    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data).toEqual(body);
    expect(parsed.data.answers).toHaveLength(12);
    expect(parsed.data.answers.filter((answer) => answer.disposition === "declined")).toHaveLength(1);
  });

  it("case 2: the email is trimmed and lower-cased", () => {
    const body = validBody();
    body.respondent.email = "  RA726-Respondent@E2E.Invalid  ";

    const parsed = operatorEntrySchema.safeParse(body);

    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.respondent.email).toBe("ra726-respondent@e2e.invalid");
  });

  it("case 3: an unknown key at any level is refused and named", () => {
    expect(unknownFields((body) => { body.extra = true; })).toContain("extra");
    expect(unknownFields((body) => { body.respondent.extra = true; })).toContain("respondent.extra");
    expect(unknownFields((body) => { body.interview.extra = true; })).toContain("interview.extra");
    expect(unknownFields((body) => { body.answers[0].extra = true; })).toContain("answers.0.extra");
  });

  it("case 4: consentAttested must be the literal true", () => {
    expect(pathsAfter((body) => { body.consentAttested = false; })).toContain("consentAttested");
    expect(operatorEntrySchema.safeParse(withoutKey(validBody(), "consentAttested")).success).toBe(false);
  });

  it("case 5: only the seven bank guides are accepted, never NS or an unknown guide", () => {
    expect(pathsAfter((body) => { body.guideId = "NS"; })).toContain("guideId");
    expect(pathsAfter((body) => { body.guideId = "A9"; })).toContain("guideId");
  });

  it("case 6: sectors may be empty only when sectorOther is given and non-blank", () => {
    const issues = errorsAfter((body) => {
      body.respondent.sectors = [];
      body.respondent = { ...body.respondent };
      delete body.respondent.sectorOther;
    });
    expect(issues.some((issue) => issue.path.join(".") === "respondent.sectors"
      && issue.message === "Name at least one sector or sectorOther")).toBe(true);

    expect(pathsAfter((body) => { body.respondent.sectorOther = "  "; })).toContain("respondent.sectorOther");

    const otherOnly = validBody();
    otherOnly.respondent.sectors = [];
    expect(operatorEntrySchema.safeParse(otherOnly).success).toBe(true);
  });

  it("case 7: the interview date must be a real calendar date and not after UTC tomorrow", () => {
    expect(pathsAfter((body) => { body.interview.date = "2026-02-30"; })).toContain("interview.date");
    expect(pathsAfter((body) => { body.interview.date = "2026-13-01"; })).toContain("interview.date");
    expect(pathsAfter((body) => { body.interview.date = "10/11/2026"; })).toContain("interview.date");

    const future = errorsAfter((body) => { body.interview.date = "2999-12-31"; });
    expect(future.some((issue) => issue.path.join(".") === "interview.date"
      && issue.message === "interview date is in the future")).toBe(true);

    const past = validBody();
    past.interview.date = "2020-01-01";
    expect(operatorEntrySchema.safeParse(past).success).toBe(true);
  });

  it("case 8: the medium and the present names are bounded", () => {
    expect(pathsAfter((body) => { body.interview.medium = "carrier_pigeon"; })).toContain("interview.medium");
    expect(pathsAfter((body) => { body.interview.presentNames = []; })).toContain("interview.presentNames");
    const eleven = Array.from({ length: 11 }, (_, index) => `RA synthetic person ${index}`);
    expect(pathsAfter((body) => { body.interview.presentNames = eleven; })).toContain("interview.presentNames");
  });

  it("case 9: the answers array, question id, disposition and text length are bounded", () => {
    expect(pathsAfter((body) => { body.answers = []; })).toContain("answers");

    const fortyOne = Array.from({ length: 41 }, (_, index): RawAnswer => ({
      questionId: `A4.${String((index % 11) + 1).padStart(2, "0")}`,
      disposition: "answered",
      answerText: `RA synthetic answer ${index}`,
    }));
    expect(pathsAfter((body) => { body.answers = fortyOne; })).toContain("answers");

    expect(pathsAfter((body) => { body.answers[0].questionId = "A4.1"; })).toContain("answers.0.questionId");
    expect(pathsAfter((body) => { body.answers[0].disposition = "skipped"; })).toContain("answers.0.disposition");

    const tooLong = "x".repeat(10_001);
    expect(pathsAfter((body) => { body.answers[0].answerText = tooLong; })).toContain("answers.0.answerText");
  });

  it("case 10: the text rules belong to the writer, not the schema", () => {
    const answeredWithoutText = validBody();
    delete answeredWithoutText.answers[0].answerText;
    expect(operatorEntrySchema.safeParse(answeredWithoutText).success).toBe(true);

    const declinedWithText = validBody();
    declinedWithText.answers[1].answerText = "RA synthetic note";
    expect(operatorEntrySchema.safeParse(declinedWithText).success).toBe(true);
  });

  it("case 11: one sentence per problem code, never a question id or an address", () => {
    const codes: (keyof typeof OPERATOR_ENTRY_MESSAGES)[] = [
      "duplicate_question", "question_not_in_set", "answer_text_required",
      "answer_text_unexpected", "core_question_missing",
    ];

    expect(Object.keys(OPERATOR_ENTRY_MESSAGES).sort()).toEqual([...codes].sort());
    for (const code of codes) {
      const message = OPERATOR_ENTRY_MESSAGES[code];
      expect(message.trim(), code).not.toBe("");
      expect(message, code).not.toMatch(/A[1-7]\.\d{2}/);
      expect(message, code).not.toContain("@");
    }
  });

  it("case 12: the three constants are the spec's", () => {
    expect(OPERATOR_ENTRY_STANDARD).toBe("EBATT-726");
    expect(OPERATOR_ENTRY_ANSWERS_MAX).toBe(40);
    expect(PRESENT_NAMES_MAX).toBe(10);
  });
});

describe("operatorEntrySchema A4 note (EBATT-726 Sprint 5)", () => {
  it("case 13: a blank or malformed address fails, a padded mixed-case one parses lower-case", () => {
    // A4's guards compare this exact stored value: the schema is the only normaliser.
    expect(pathsAfter((body) => { body.respondent.email = "   "; })).toContain("respondent.email");
    expect(pathsAfter((body) => { body.respondent.email = "not-an-address"; })).toContain("respondent.email");

    const padded = validBody();
    padded.respondent.email = "  RA726-Respondent@E2E.Invalid  ";
    const parsed = operatorEntrySchema.safeParse(padded);
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.respondent.email).toBe("ra726-respondent@e2e.invalid");
  });
});

describe("operatorEntrySchema noticeGiven (EBATT-852 Sprint 2)", () => {
  it("case 14: noticeGiven is required; a body without it is refused at noticeGiven", () => {
    // SPEC §5 S3: the required flip lands with every in-repo client sending the object.
    const omitted = operatorEntrySchema.safeParse(withoutKey(validBody(), "noticeGiven"));
    expect(omitted.success).toBe(false);
    if (omitted.success) return;
    expect(omitted.error.issues.map((issue) => issue.path.join("."))).toContain("noticeGiven");
    expect(pathsAfter((body) => { delete body.noticeGiven.method; })).toContain("noticeGiven.method");
    expect(pathsAfter((body) => { delete body.noticeGiven.date; })).toContain("noticeGiven.date");
  });

  it("case 15: a valid noticeGiven round-trips unchanged", () => {
    const body = validBody();

    const parsed = operatorEntrySchema.safeParse(body);

    expect(parsed.success).toBe(true);
    if (!parsed.success) return;
    expect(parsed.data.noticeGiven).toEqual({ method: "read_aloud", date: "2026-11-09" });
  });

  it("case 16: an unknown method is refused at noticeGiven.method", () => {
    expect(pathsAfter((body) => { body.noticeGiven.method = "carrier_pigeon"; }))
      .toContain("noticeGiven.method");
  });

  it("case 17: a bad or future notice date is refused at noticeGiven.date with its own message", () => {
    expect(pathsAfter((body) => { body.noticeGiven.date = "2026-02-30"; })).toContain("noticeGiven.date");

    const future = errorsAfter((body) => { body.noticeGiven.date = "2999-12-31"; });
    expect(future.some((issue) => issue.path.join(".") === "noticeGiven.date"
      && issue.message === "notice given date is in the future")).toBe(true);
  });

  it("case 18: an unknown key inside noticeGiven is named noticeGiven.extra", () => {
    expect(unknownFields((body) => { body.noticeGiven.extra = true; })).toContain("noticeGiven.extra");
  });
});
