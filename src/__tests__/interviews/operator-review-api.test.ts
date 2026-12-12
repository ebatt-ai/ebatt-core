/**
 * EBATT-730 Sprint 1 — the console's review request library (plan §4.6 5a).
 *
 * Case 1 asserts the list builder's path and query. Case 2 pins the list limit to the server module's.
 * Case 3 pins both label maps to the vocabularies. Case 4 pins the role note. Case 5 reads the file
 * as text: every import is a whole-statement `import type`, there is no `export … from`, and no
 * comment hides a forbidden specifier. Case 6 proves operator-api's `export *` re-exports the same
 * objects, so a local export of the same name cannot shadow one silently.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import * as operator from "@/lib/interviews/operator-api";
import * as review from "@/lib/interviews/operator-review-api";
import {
  ANSWER_SOURCE_LABELS, ARTEFACT_UNTRUSTED_NOTE, COMPLETION_BASIS_LABELS, MODEL_SUMMARY_LABEL,
  OPERATOR_RECORD_ROLE_NOTE, OPERATOR_RESPONSE_LIST_LIMIT, OPERATOR_REVIEW_SHORT_MAX,
  OPERATOR_REVIEW_TEXT_MAX, RESPONDENT_SOURCE_LABELS, RESPONSE_STATUS_LABELS,
  artefactDownloadRequest, artefactSizeLabel, isStaleRefusal, listResponsesRequest, orderedAnswerRows,
  responseRequest, reviewCallDateMax, reviewFormBody, reviewFormInput, reviewOptionLabel, reviewRefusalText,
  reviewRequest,
  type ReviewFormInput,
} from "@/lib/interviews/operator-review-api";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { operatorBankView } from "@/lib/interviews/content/question-tags";
import type { InterviewAnswer, InterviewReview } from "@/lib/interviews/response-types";
import { REVIEW_LIST_LIMIT } from "@/lib/interviews/review-queries";
import { REVIEW_SHORT_MAX, REVIEW_TEXT_MAX, reviewBodySchema } from "@/lib/interviews/review-writer";
import {
  INTERVIEW_ANSWER_SOURCES, INTERVIEW_CALL_MEDIA, INTERVIEW_COMPLETION_BASES,
  INTERVIEW_PAYMENT_FORMS, INTERVIEW_RESPONDENT_SOURCES, INTERVIEW_RESPONSE_STATUSES,
} from "@/lib/interviews/vocab";

const LIST_PATH = "/api/v1/admin/interviews/responses";

/** Block and line comments removed, as operator-api.test.ts:78-82 does. */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

describe("EBATT-730 Sprint 1 — listResponsesRequest", () => {
  it("case 1: sends only the filters given, with every value round-tripping through URLSearchParams", () => {
    expect(listResponsesRequest({})).toEqual({ path: LIST_PATH, init: { method: "GET" } });
    expect(listResponsesRequest({}).path).not.toContain("?");

    const filtered = listResponsesRequest({ cohortId: "a/b&c", guideId: "A4", status: "complete" });
    const search = new URL(filtered.path, "http://x").searchParams;
    expect([...search.keys()].sort()).toEqual(["cohortId", "guideId", "status"]);
    expect(search.get("cohortId")).toBe("a/b&c");
    expect(search.get("guideId")).toBe("A4");
    expect(search.get("status")).toBe("complete");
    expect(filtered.init.method).toBe("GET");

    const guideOnly = new URL(listResponsesRequest({ guideId: "NS" }).path, "http://x").searchParams;
    expect([...guideOnly.keys()]).toEqual(["guideId"]);
    expect(guideOnly.get("guideId")).toBe("NS");
  });
});

describe("EBATT-730 Sprint 1 — labels, mirrors and copy", () => {
  it("case 2: the operator list limit mirrors the server module's", () => {
    expect(OPERATOR_RESPONSE_LIST_LIMIT).toBe(REVIEW_LIST_LIMIT);
  });

  it("case 3: both label maps cover every vocabulary value and no extra key", () => {
    expect(Object.keys(ANSWER_SOURCE_LABELS).sort()).toEqual([...INTERVIEW_ANSWER_SOURCES].sort());
    for (const source of INTERVIEW_ANSWER_SOURCES) {
      expect(ANSWER_SOURCE_LABELS[source].length, source).toBeGreaterThan(0);
    }
    expect(Object.keys(RESPONSE_STATUS_LABELS).sort()).toEqual([...INTERVIEW_RESPONSE_STATUSES].sort());
    for (const status of INTERVIEW_RESPONSE_STATUSES) {
      expect(RESPONSE_STATUS_LABELS[status].length, status).toBeGreaterThan(0);
    }
  });

  it("case 4: OPERATOR_RECORD_ROLE_NOTE names super_admin and survives raw-HTML matching", () => {
    expect(OPERATOR_RECORD_ROLE_NOTE).toContain("super_admin");
    for (const escaped of ["&", "<", ">", '"', "'"]) {
      expect(OPERATOR_RECORD_ROLE_NOTE).not.toContain(escaped);
    }
  });
});

describe("EBATT-730 Sprint 1 — library import rules and re-export identity", () => {
  it("case 5: every import is a whole-statement import type, with no re-export and no banned specifier", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/interviews/operator-review-api.ts"), "utf-8");
    const body = stripComments(source);

    const imports = body.match(/^[ \t]*import\b[^;]*?["'][^"']+["']/gm) ?? [];
    expect(imports.length).toBeGreaterThan(0);
    for (const statement of imports) {
      expect(statement.trimStart().startsWith("import type "), statement.trim()).toBe(true);
    }

    const reexports = [...body.matchAll(/^[ \t]*export\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)];
    expect(reexports.map((match) => match[1])).toEqual([]);

    const specifiers = imports.map((statement) => statement.match(/["']([^"']+)["']/)?.[1] ?? "");
    for (const specifier of specifiers) {
      expect(specifier.startsWith("@/"), specifier).toBe(false);
      expect(specifier.includes("server-only"), specifier).toBe(false);
      expect(specifier.includes("comms"), specifier).toBe(false);
      expect(specifier.includes("content/question"), specifier).toBe(false);
    }

    expect(source).toContain("A4(e)");
    expect(source).toContain("generated/types.ts");
  });

  it("case 6: every runtime export is the same object through operator-api's export *", () => {
    const names = Object.keys(review);
    expect(names.length).toBeGreaterThanOrEqual(13);
    for (const name of names) {
      expect(operator[name as keyof typeof operator], name).toBe(review[name as keyof typeof review]);
    }
  });
});

describe("EBATT-730 Sprint 2 — responseRequest and the respondent labels", () => {
  it("case 7: encodes the response id into the path and sends a GET", () => {
    expect(responseRequest("resp-1")).toEqual({
      path: `${LIST_PATH}/resp-1`,
      init: { method: "GET" },
    });
    expect(responseRequest("a/b").path).toBe(`${LIST_PATH}/a%2Fb`);
    const odd = responseRequest("x?y#z").path;
    expect(odd).not.toContain("?");
    expect(odd).not.toContain("#");
    expect(odd).toBe(`${LIST_PATH}/x%3Fy%23z`);
  });

  it("case 8: both Sprint 2 label maps cover every vocabulary value and no extra key", () => {
    expect(Object.keys(RESPONDENT_SOURCE_LABELS).sort()).toEqual([...INTERVIEW_RESPONDENT_SOURCES].sort());
    for (const source of INTERVIEW_RESPONDENT_SOURCES) {
      expect(RESPONDENT_SOURCE_LABELS[source].length, source).toBeGreaterThan(0);
    }
    expect(Object.keys(COMPLETION_BASIS_LABELS).sort()).toEqual([...INTERVIEW_COMPLETION_BASES].sort());
    for (const basis of INTERVIEW_COMPLETION_BASES) {
      expect(COMPLETION_BASIS_LABELS[basis].length, basis).toBeGreaterThan(0);
    }
  });
});

/** A full InterviewAnswer: all 13 fields, fixed timestamps. */
function answer(questionId: string, overrides: Partial<InterviewAnswer> = {}): InterviewAnswer {
  return {
    id: `ans-${questionId}`,
    responseId: "resp-1",
    questionId,
    questionRev: 1,
    disposition: "answered",
    answerText: `Answer to ${questionId}`,
    structured: null,
    source: "form",
    sourceMessageSeqs: null,
    aiSummary: null,
    aiSummaryModel: null,
    createdAt: "2026-11-10T09:10:00Z",
    updatedAt: "2026-11-10T09:10:00Z",
    ...overrides,
  };
}

const A4_IDS = [
  "A4.01", "A4.02", "A4.03", "A4.04", "A4.05", "A4.06",
  "A4.07", "A4.08", "A4.09", "A4.10", "A4.11", "CC.01",
];

describe("EBATT-730 Sprint 3 — orderedAnswerRows", () => {
  it("case 9: lists the pinned set in its listed order, then stray answers, with answers matched by question", () => {
    const bank = operatorBankView(bankSet("A4", "A4@2")!);
    const a403 = answer("A4.03");
    const cc01 = answer("CC.01", { answerText: "Two quotes a month" });
    const stray = answer("A9.99");

    const rows = orderedAnswerRows({ bank, answers: [a403, cc01, stray] });

    expect(rows).toHaveLength(13);
    expect(rows.map((row) => row.questionId)).toEqual([...A4_IDS, "A9.99"]);
    expect(rows[11].questionId).toBe("CC.01");
    expect(rows[2].answer).toBe(a403);
    expect(rows[11].answer).toBe(cc01);
    expect(rows[0].answer).toBeNull();
    expect(rows[7].tags).toEqual(["H15"]);
    expect(rows[0].tags).toEqual([]);
    expect(rows[12]).toEqual({ questionId: "A9.99", text: null, tags: [], answer: stray });
  });

  it("case 10: a null bank yields only the stray rows, in the answers' order", () => {
    const first = answer("NS.01");
    const second = answer("NS.02");
    const rows = orderedAnswerRows({ bank: null, answers: [second, first] });
    expect(rows.map((row) => row.questionId)).toEqual(["NS.02", "NS.01"]);
    expect(rows.every((row) => row.text === null && row.tags.length === 0)).toBe(true);
    expect(rows[0].answer).toBe(second);
  });

  it("case 11: a pinned set with no answers yields one row per question, each unanswered", () => {
    const rows = orderedAnswerRows({ bank: operatorBankView(bankSet("A4", "A4@2")!), answers: [] });
    expect(rows.map((row) => row.questionId)).toEqual(A4_IDS);
    expect(rows.every((row) => row.answer === null && row.text !== null)).toBe(true);
  });
});

describe("EBATT-730 Sprint 3 — copy, size and download builders", () => {
  it("case 12: the model-summary label says the summary is not the respondent's words", () => {
    expect(MODEL_SUMMARY_LABEL).toContain("not the respondent's words");
  });

  it("case 13: the untrusted-file note is A2's sentence verbatim", () => {
    expect(ARTEFACT_UNTRUSTED_NOTE).toBe(
      "Files come from respondents and are untrusted. A CSV, XLSX or DOCX file can carry spreadsheet formulas or macros; open it with editing and macros off.",
    );
  });

  it("case 14: the download request path is encoded and sends a GET", () => {
    expect(artefactDownloadRequest("iart-1")).toEqual({
      path: "/api/v1/admin/interviews/artefacts/iart-1/download",
      init: { method: "GET" },
    });
    expect(artefactDownloadRequest("a/b").path).toContain("/artefacts/a%2Fb/download");
    const odd = artefactDownloadRequest("x?y#z").path;
    expect(odd).not.toContain("?");
    expect(odd).not.toContain("#");
  });

  it("case 15: sizes read in whole KB rounded up, never 0 KB for a stored file", () => {
    expect(artefactSizeLabel(0)).toBe("0 KB");
    expect(artefactSizeLabel(1)).toBe("1 KB");
    expect(artefactSizeLabel(1024)).toBe("1 KB");
    expect(artefactSizeLabel(1025)).toBe("2 KB");
    expect(artefactSizeLabel(5 * 1024 * 1024)).toBe("5,120 KB");
  });
});

/** A full InterviewReview fixture: the stored review the form opens filled from. */
const REVIEW_FIXTURE: InterviewReview = {
  id: "irev-1",
  responseId: "resp-1",
  callHeldAt: "2026-11-10",
  callHeldBy: "usr_ops",
  callMedium: "phone",
  callNotes: "Spoke for 20 minutes",
  closingPaymentForm: "per_lead",
  closingNoNumber: "EUR 40 per lead",
  surprisedText: "Asked about quotes",
  modelChangeOccurred: true,
  modelChangeNote: "Lead price matters",
  recordedBy: "usr_ops",
  createdAt: "2026-11-10T09:00:00Z",
  updatedAt: "2026-11-10T09:00:00Z",
};

/** The empty form with the given controls changed. */
function form(overrides: Partial<ReviewFormInput> = {}): ReviewFormInput {
  return { ...reviewFormInput(null), ...overrides };
}

/** The body the form sends, or a thrown fixture refusal. */
function bodyOf(input: ReviewFormInput) {
  const outcome = reviewFormBody(input);
  if (!outcome.ok) throw new Error(`fixture refused: ${outcome.message}`);
  return outcome.body;
}

describe("EBATT-730 Sprint 4 — review helpers", () => {
  it("case 16: the empty form sends no call and five nulls, and has eight empty keys", () => {
    const input = reviewFormInput(null);
    expect(Object.keys(input)).toHaveLength(8);
    expect(Object.values(input).every((value) => value === "")).toBe(true);
    expect(reviewFormBody(input)).toEqual({
      ok: true,
      body: {
        call: null,
        closingPaymentForm: null,
        closingNoNumber: null,
        surprised: null,
        modelChangeOccurred: null,
        modelChangeNote: null,
      },
    });
  });

  it("case 17: a call needs its date and medium; its notes are trimmed and blank means null", () => {
    expect(bodyOf(form({ callDate: "2026-11-10", callMedium: "video", callNotes: "  " })).call)
      .toEqual({ heldAt: "2026-11-10", medium: "video", notes: null });
    expect(bodyOf(form({ callDate: "2026-11-10", callMedium: "video", callNotes: "  kept  " })).call)
      .toEqual({ heldAt: "2026-11-10", medium: "video", notes: "kept" });
  });

  it("case 18: half a call, and notes without a call, each name the missing control", () => {
    expect(reviewFormBody(form({ callDate: "2026-11-10" })))
      .toEqual({ ok: false, message: "Choose how the call was held." });
    expect(reviewFormBody(form({ callMedium: "phone" })))
      .toEqual({ ok: false, message: "Give the date the call was held." });
    expect(reviewFormBody(form({ callNotes: "notes" })))
      .toEqual({ ok: false, message: "Call notes need the call's date and how it was held." });
  });

  it("case 19: the three-state flag, the empty payment form and trimmed text", () => {
    expect(bodyOf(form({ modelChangeOccurred: "yes" })).modelChangeOccurred).toBe(true);
    expect(bodyOf(form({ modelChangeOccurred: "no" })).modelChangeOccurred).toBe(false);
    expect(bodyOf(form({ modelChangeOccurred: "" })).modelChangeOccurred).toBeNull();
    expect(bodyOf(form({ closingPaymentForm: "" })).closingPaymentForm).toBeNull();
    expect(bodyOf(form({
      closingNoNumber: "  EUR 40  ", surprised: "  Quotes  ", modelChangeNote: "  Price  ",
    }))).toMatchObject({ closingNoNumber: "EUR 40", surprised: "Quotes", modelChangeNote: "Price" });
    expect(bodyOf(form({ closingNoNumber: "  ", surprised: "\n", modelChangeNote: " " })))
      .toMatchObject({ closingNoNumber: null, surprised: null, modelChangeNote: null });
  });

  it("case 20: a stored review round-trips into the body, including the false flag and no call", () => {
    expect(bodyOf(reviewFormInput(REVIEW_FIXTURE))).toEqual({
      call: { heldAt: "2026-11-10", medium: "phone", notes: "Spoke for 20 minutes" },
      closingPaymentForm: "per_lead",
      closingNoNumber: "EUR 40 per lead",
      surprised: "Asked about quotes",
      modelChangeOccurred: true,
      modelChangeNote: "Lead price matters",
    });
    const cleared = { ...REVIEW_FIXTURE, modelChangeOccurred: false };
    expect(bodyOf(reviewFormInput(cleared)).modelChangeOccurred).toBe(false);
    const noCall = { ...REVIEW_FIXTURE, callHeldAt: null, callMedium: null, callNotes: null };
    expect(bodyOf(reviewFormInput(noCall)).call).toBeNull();
  });

  it("case 21: both the round-trip body and the empty-form body pass the server's own schema", () => {
    for (const input of [reviewFormInput(REVIEW_FIXTURE), reviewFormInput(null)]) {
      const parsed = reviewBodySchema.safeParse(bodyOf(input));
      expect(parsed.success).toBe(true);
    }
  });

  it("case 22: the review request is a PUT with the JSON body and an encoded id", () => {
    const body = bodyOf(reviewFormInput(REVIEW_FIXTURE));
    expect(reviewRequest("a/b", body)).toEqual({
      path: `${LIST_PATH}/a%2Fb/review`,
      init: {
        method: "PUT",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      },
    });
  });

  it("case 23: both operator maximums mirror the server module's", () => {
    expect(OPERATOR_REVIEW_TEXT_MAX).toBe(REVIEW_TEXT_MAX);
    expect(OPERATOR_REVIEW_SHORT_MAX).toBe(REVIEW_SHORT_MAX);
  });

  it("case 24: every vocabulary value reads as a label without underscores, capitalised", () => {
    expect(reviewOptionLabel("in_person")).toBe("In person");
    expect(reviewOptionLabel("percent_of_orders")).toBe("Percent of orders");
    expect(reviewOptionLabel("phone")).toBe("Phone");
    for (const value of [...INTERVIEW_CALL_MEDIA, ...INTERVIEW_PAYMENT_FORMS]) {
      const label = reviewOptionLabel(value);
      expect(label, value).not.toContain("_");
      expect(label.charAt(0), value).toBe(label.charAt(0).toUpperCase());
    }
  });
});

describe("EBATT-730 Sprint 5 — refusal helpers", () => {
  it("case 25: a stale refusal is the two codes that mean the shown response changed", () => {
    expect(isStaleRefusal("response_not_found")).toBe(true);
    expect(isStaleRefusal("response_not_complete")).toBe(true);
    expect(isStaleRefusal(null)).toBe(false);
    expect(isStaleRefusal("invalid_body")).toBe(false);
    expect(isStaleRefusal("authorization_error")).toBe(false);
    expect(isStaleRefusal("")).toBe(false);
  });

  it("case 26: the refusal text is one sentence per mapped field, else the message then each path once", () => {
    expect(reviewRefusalText("Invalid request body", {})).toBe("Invalid request body");
    expect(reviewRefusalText("Invalid request body", { fields: ["call.heldAt"] }))
      .toBe("The call date cannot be in the future or invalid.");
    expect(reviewRefusalText("Invalid request body", { fields: ["evidenceText"] }))
      .toBe("Give the evidence for this verdict.");
    expect(reviewRefusalText("Invalid request body", { fields: ["call.heldAt", "call.heldAt"] }))
      .toBe("The call date cannot be in the future or invalid.");
    expect(reviewRefusalText("Invalid request body", { fields: ["call.heldAt", "a"] }))
      .toBe("Invalid request body: call.heldAt, a");
    expect(reviewRefusalText("Invalid request body", { fields: ["a", 3, "a", "b"] }))
      .toBe("Invalid request body: a, b");
    expect(reviewRefusalText("Invalid request body", { fields: "a" })).toBe("Invalid request body");
  });

  it("case 27: every review and verdict path reads its own plain sentence, never the path", () => {
    const rows: ReadonlyArray<readonly [string, string]> = [
      ["", "Send the record as a JSON object."],
      ["call", "Give the call a date, how it was held and any notes."],
      ["call.heldAt", "The call date cannot be in the future or invalid."],
      ["call.medium", "Choose how the call was held."],
      ["call.notes", "The call notes must be text, no longer than 4000 characters."],
      ["closingPaymentForm", "Choose a closing payment form."],
      ["closingNoNumber", "The closing no-number must be text, no longer than 200 characters."],
      ["surprised", "The surprised note must be text, no longer than 4000 characters."],
      ["modelChangeOccurred", "Choose whether the guide's model-change condition occurred."],
      ["modelChangeNote", "The model change note must be text, no longer than 4000 characters."],
      ["hypothesisId", "Give the goal hypothesis this verdict is for."],
      ["verdict", "Choose a verdict."],
      ["evidenceText", "Give the evidence for this verdict."],
      ["evidenceAnswerId", "The linked answer is not valid."],
      ["evidenceArtefactId", "Link one answer or one file, not both, and only this response's own."],
    ];
    for (const [path, sentence] of rows) {
      const text = reviewRefusalText("Invalid request body", { fields: [path] });
      expect(text, path).toBe(sentence);
      expect(text, path).not.toContain("Invalid request body");
      if (path.includes(".")) expect(text, path).not.toContain(path);
    }
  });

  it("case 28: the call-date max is the local calendar date as YYYY-MM-DD", () => {
    expect(reviewCallDateMax(new Date(2026, 10, 30, 12))).toBe("2026-11-30");
    expect(reviewCallDateMax(new Date(2027, 0, 1, 0, 1))).toBe("2027-01-01");
  });
});
