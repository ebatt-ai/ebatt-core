/**
 * EBATT-731 Sprint 1 — the console's live-entry request library (spec §4.1, Sprint 1 cases 1-18).
 *
 * Cases 1-10 exercise the builders and `liveEntryBody`'s form-owned refusals; case 11 proves the
 * body passes the server's own `operatorEntrySchema` (the shipped EBATT-726 contract); cases 12-14
 * pin the mirrored limits, the attestation wording and the disposition labels. Cases 15-18 read
 * both sources as text: the library's import rule, the re-export identity from `operator-api.ts`,
 * the D6 name prefix and the A10 re-export in `generated/types.ts`.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as operatorApi from "@/lib/interviews/operator-api";
import {
  LIVE_ENTRY_ANSWER_MAX, LIVE_ENTRY_CONSENT_VERSION, LIVE_ENTRY_DISPOSITION_LABELS,
  LIVE_ENTRY_PRESENT_MAX, LIVE_ENTRY_TEXT_MAX,
  OPERATOR_INTERVIEWS_API, emptyLiveEntryRespondent, liveEntryAttestationText, liveEntryBankRequest,
  liveEntryBody, liveEntryConsentNoticeText, liveEntryLocalDate, liveEntryRecordedText,
  liveEntryRefusalText, liveEntryRequest, liveEntryVocabLabel,
} from "@/lib/interviews/operator-api";
import * as entryApi from "@/lib/interviews/operator-entry-api";
import type {
  LiveEntryAnswerDraft, LiveEntryBodyInput, LiveEntryRespondentDraft, LiveEntryResult,
} from "@/lib/interviews/operator-api";
import { ANSWER_TEXT_MAX_CHARS } from "@/lib/interviews/answer-writer";
import { bankSet } from "@/lib/interviews/content/question-bank";
import { INTERVIEW_LIVE_ENTRY_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { operatorEntryProblem } from "@/lib/interviews/operator-entry";
import { OPERATOR_ENTRY_MESSAGES, PRESENT_NAMES_MAX, operatorEntrySchema } from "@/lib/interviews/operator-entry-schema";
import { PROFILE_TEXT_MAX_CHARS } from "@/lib/interviews/respondent-bodies";
import {
  INTERVIEW_ANSWER_DISPOSITIONS,
  INTERVIEW_CALL_MEDIA,
  INTERVIEW_CHANNEL_ROLES,
  INTERVIEW_SECTORS,
} from "@/lib/interviews/vocab";

const BANK = bankSet("A4")!;
const QUESTION_IDS = BANK.questions.map((question) => question.id);
const TODAY = "2026-11-02";
const DATE = "2026-11-01";

/** A valid respondent draft; each case overrides only the field it is about. */
function draft(overrides: Partial<LiveEntryRespondentDraft> = {}): LiveEntryRespondentDraft {
  return {
    ...emptyLiveEntryRespondent(),
    channelRole: "installer",
    sectors: ["solar_hybrid"],
    date: DATE,
    medium: "phone",
    presentNames: "Ann",
    noticeGivenMethod: "read_aloud",
    noticeGivenDate: DATE,
    attested: true,
    ...overrides,
  };
}

/** Every question answered with padded text, except the ids in `overrides`. */
function allAnswered(overrides: Readonly<Record<string, LiveEntryAnswerDraft>> = {})
  : Record<string, LiveEntryAnswerDraft> {
  const answers: Record<string, LiveEntryAnswerDraft> = {};
  for (const id of QUESTION_IDS) answers[id] = { disposition: "answered", text: `  ${id} answer  ` };
  return { ...answers, ...overrides };
}

/** One form-owned refusal's result for a draft that is valid apart from the overridden field. */
function refusal(respondent: Partial<LiveEntryRespondentDraft>,
  answers: Readonly<Record<string, LiveEntryAnswerDraft>> = allAnswered()): ReturnType<typeof liveEntryBody> {
  return liveEntryBody({
    cohortId: "cohort-731",
    guideId: "A4",
    consentTextVersion: "consent@1",
    today: TODAY,
    respondent: draft(respondent),
    questionIds: QUESTION_IDS,
    answers,
  });
}

/** The full case-3 input, so case 11 can assert the very body its schema check receives. */
function fullInput(overrides: Partial<LiveEntryBodyInput> = {}): LiveEntryBodyInput {
  return {
    cohortId: "cohort-731",
    guideId: "A4",
    consentTextVersion: "consent@1",
    today: TODAY,
    respondent: draft({ personName: "  Pat  ", organisationName: " Org ", presentNames: " Ann \n\n Bo " }),
    questionIds: QUESTION_IDS,
    answers: allAnswered({ "A4.06": { disposition: "declined", text: "" } }),
    ...overrides,
  };
}

/** Block and line comments removed, as operator-api.test.ts:78 does (copied, never imported). */
function stripComments(source: string): string {
  return source
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/[^\n]*/g, "$1");
}

describe("EBATT-731 Sprint 1 — the live-entry builders", () => {
  it("case 1: liveEntryBankRequest sends the guide and the tag-free respondent view", () => {
    const request = liveEntryBankRequest("A4");
    expect(request).toEqual({
      path: "/api/v1/admin/interviews/bank?guide=A4&view=respondent",
      init: { method: "GET" },
    });
    expect(request.path.startsWith(OPERATOR_INTERVIEWS_API)).toBe(true);
  });

  it("case 2: liveEntryRequest posts the body as JSON to the responses route", () => {
    const typed = liveEntryBody(fullInput());
    expect(typed.ok).toBe(true);
    if (!typed.ok) return;
    const request = liveEntryRequest(typed.body);
    expect(request.path).toBe("/api/v1/admin/interviews/responses");
    expect(request.init.method).toBe("POST");
    expect(new Headers(request.init.headers).get("content-type")).toBe("application/json");
    expect(JSON.parse(String(request.init.body))).toEqual(typed.body);
  });
});

describe("EBATT-731 Sprint 1 — liveEntryBody builds the server's body", () => {
  it("case 3: a full draft becomes the expected body in bank order, with trimmed text and names", () => {
    const outcome = liveEntryBody(fullInput());
    expect(outcome.ok).toBe(true);
    expect(outcome).toEqual({
      ok: true,
      body: {
        cohortId: "cohort-731",
        guideId: "A4",
        consentTextVersion: "consent@1",
        consentAttested: true,
        noticeGiven: { method: "read_aloud", date: DATE },
        respondent: {
          channelRole: "installer",
          sectors: ["solar_hybrid"],
          personName: "Pat",
          organisationName: "Org",
        },
        interview: { date: DATE, medium: "phone", presentNames: ["Ann", "Bo"] },
        answers: QUESTION_IDS.map((questionId) => (questionId === "A4.06"
          ? { questionId, disposition: "declined" }
          : { questionId, disposition: "answered", answerText: `${questionId} answer` })),
      },
    });
    if (!outcome.ok) return;
    const declined = outcome.body.answers.find((answer) => answer.questionId === "A4.06");
    expect(declined).not.toHaveProperty("answerText");
    for (const key of ["email", "roleTitle", "country", "sectorOther"]) {
      expect(outcome.body.respondent, key).not.toHaveProperty(key);
    }
  });

  it("case 4: whitespace-only person, organisation and other sector are absent, never empty strings", () => {
    const outcome = liveEntryBody(fullInput({
      respondent: draft({ personName: "   ", organisationName: "\t", sectorOther: "  " }),
    }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    for (const key of ["personName", "organisationName", "sectorOther"]) {
      expect(outcome.body.respondent, key).not.toHaveProperty(key);
    }
  });

  it("case 5: a null disposition or a missing draft leaves that question out of the body", () => {
    const answers: Record<string, LiveEntryAnswerDraft> = {
      ...allAnswered(), "A4.03": { disposition: null, text: "ignored" },
    };
    delete answers["A4.07"];
    const outcome = liveEntryBody(fullInput({ answers }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const ids = outcome.body.answers.map((answer) => answer.questionId);
    expect(ids).not.toContain("A4.03");
    expect(ids).not.toContain("A4.07");
    expect(ids).toEqual(QUESTION_IDS.filter((id) => id !== "A4.03" && id !== "A4.07"));
  });

  it("case 6: each form-owned refusal returns its exact sentence, in the fixed order", () => {
    expect(refusal({ attested: false })).toEqual({ ok: false, message: "Tick the attestation before recording." });
    expect(refusal({ channelRole: null })).toEqual({ ok: false, message: "Choose the person's channel role." });
    expect(refusal({ sectors: [], sectorOther: "  " }))
      .toEqual({ ok: false, message: "Choose at least one sector or name another." });
    expect(refusal({ date: "" })).toEqual({ ok: false, message: "Enter the date of the interview." });
    expect(refusal({ date: "2026-11-03" }))
      .toEqual({ ok: false, message: "The interview date cannot be after today." });
    expect(refusal({ medium: null })).toEqual({ ok: false, message: "Choose how the interview was held." });
    expect(refusal({ presentNames: "  \n " }))
      .toEqual({ ok: false, message: "Name at least one person who was present." });
    const eleven = Array.from({ length: 11 }, (_, index) => `Person ${index + 1}`).join("\n");
    expect(refusal({ presentNames: eleven }))
      .toEqual({ ok: false, message: "Name at most 10 people who were present." });
    expect(refusal({ personName: "x".repeat(201) }))
      .toEqual({ ok: false, message: "Each name and the other sector are at most 200 characters." });
    expect(refusal({ noticeGivenMethod: null }))
      .toEqual({ ok: false, message: "Choose how you gave the consent notice." });
    expect(refusal({ noticeGivenDate: "" }))
      .toEqual({ ok: false, message: "Enter the date you gave the consent notice." });
    expect(refusal({ noticeGivenDate: "2026-11-03" }))
      .toEqual({ ok: false, message: "The notice date cannot be after today." });
    expect(liveEntryBody(fullInput({ answers: {} })))
      .toEqual({ ok: false, message: "Record a disposition for at least one question." });
  });

  it("case 6c: C5 — the notice checks sit after every existing refusal, so that order is unchanged", () => {
    expect(refusal({ noticeGivenMethod: null, channelRole: null }))
      .toEqual({ ok: false, message: "Choose the person's channel role." });
    expect(refusal({ noticeGivenMethod: null, noticeGivenDate: "2026-11-03" }))
      .toEqual({ ok: false, message: "Choose how you gave the consent notice." });
  });

  it("case 6b: with every respondent field missing, the attestation sentence wins", () => {
    expect(liveEntryBody(fullInput({ respondent: emptyLiveEntryRespondent(), answers: {} })))
      .toEqual({ ok: false, message: "Tick the attestation before recording." });
  });

  it("case 7: A5 — a date after today is refused, a date equal to today is accepted", () => {
    expect(refusal({ date: "2026-11-03" }).ok).toBe(false);
    expect(refusal({ date: TODAY }).ok).toBe(true);
  });

  it("case 8: A5 — at most 10 present names and 200 characters per name and for the other sector", () => {
    const ten = Array.from({ length: 10 }, (_, index) => `Person ${index + 1}`).join("\n");
    expect(refusal({ presentNames: ten }).ok).toBe(true);
    for (const field of ["personName", "organisationName"] as const) {
      expect(refusal({ [field]: "x".repeat(201) }).ok).toBe(false);
      expect(refusal({ [field]: "x".repeat(200) }).ok).toBe(true);
    }
    expect(refusal({ sectors: [], sectorOther: "y".repeat(201) }).ok).toBe(false);
    expect(refusal({ sectors: [], sectorOther: "y".repeat(200) }).ok).toBe(true);
    expect(refusal({ presentNames: "z".repeat(201) }).ok).toBe(false);
    expect(refusal({ presentNames: "z".repeat(200) }).ok).toBe(true);
  });

  it("case 9: A5 — the other sector alone satisfies the sector rule", () => {
    const outcome = refusal({ sectors: [], sectorOther: " Marine " });
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.body.respondent.sectors).toEqual([]);
    expect(outcome.body.respondent.sectorOther).toBe("Marine");
    expect(refusal({ sectors: [], sectorOther: "   " }))
      .toEqual({ ok: false, message: "Choose at least one sector or name another." });
  });

  it("case 10: A5 — zero dispositions is refused and no body is returned", () => {
    const outcome = liveEntryBody(fullInput({ answers: {} }));
    expect(outcome).toEqual({ ok: false, message: "Record a disposition for at least one question." });
    expect(outcome).not.toHaveProperty("body");
  });
});

describe("EBATT-731 Sprint 1 — the body passes the shipped server contract", () => {
  it("case 11: case 3, case 9 and the 200-character body all pass operatorEntrySchema", () => {
    const bodies = [
      liveEntryBody(fullInput()),
      refusal({ sectors: [], sectorOther: " Marine " }),
      refusal({ personName: "x".repeat(200) }),
    ];
    for (const outcome of bodies) {
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) continue;
      const parsed = operatorEntrySchema.safeParse(outcome.body);
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true);
    }
  });

  it("case 11b: a missing core question still passes the schema and operatorEntryProblem names it", () => {
    const outcome = liveEntryBody(fullInput({
      answers: allAnswered({ "A4.05": { disposition: null, text: "" } }),
    }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(operatorEntrySchema.safeParse(outcome.body).success).toBe(true);
    expect(operatorEntryProblem(BANK, outcome.body.answers))
      .toEqual({ code: "core_question_missing", questionIds: ["A4.05"] });
  });
});

describe("EBATT-731 Sprint 1 — mirrored limits and wording", () => {
  it("case 12: the limits mirror the server modules' constants", () => {
    expect(LIVE_ENTRY_TEXT_MAX).toBe(PROFILE_TEXT_MAX_CHARS);
    expect(LIVE_ENTRY_PRESENT_MAX).toBe(PRESENT_NAMES_MAX);
    expect(LIVE_ENTRY_ANSWER_MAX).toBe(ANSWER_TEXT_MAX_CHARS);
  });

  it("case 13: A2 — the attestation names the live variant and never claims the respondent consented", () => {
    const text = liveEntryAttestationText();
    expect(text).toContain("consent@2-live");
    expect(text).toContain("by the method and on the date recorded above");
    expect(text).toContain("attested by the operator");
    expect(text).not.toMatch(/respondent (consented|gave consent)/i);
    expect(LIVE_ENTRY_CONSENT_VERSION).toBe(INTERVIEW_LIVE_ENTRY_CONSENT_VERSION);
  });

  it("case 14: the disposition labels cover exactly the dispositions", () => {
    expect(Object.keys(LIVE_ENTRY_DISPOSITION_LABELS).sort())
      .toEqual([...INTERVIEW_ANSWER_DISPOSITIONS].sort());
  });
});

describe("EBATT-731 Sprint 1 — sources and re-exports", () => {
  it("case 15: the library imports only whole-statement relative import type statements", () => {
    const source = readFileSync(join(process.cwd(), "src/lib/interviews/operator-entry-api.ts"), "utf-8");
    const body = stripComments(source);

    const imports = body.match(/^[ \t]*import\b[^;]*?["'][^"']+["']/gm) ?? [];
    expect(imports.length).toBeGreaterThan(0);
    for (const statement of imports) {
      expect(statement.trimStart().startsWith("import type "), statement.trim()).toBe(true);
    }

    const reexports = [...body.matchAll(/^[ \t]*export\b[^;]*?\bfrom\s*["']([^"']+)["']/gm)];
    expect(reexports).toEqual([]);

    const specifiers = imports.map((statement) => statement.match(/["']([^"']+)["']/)?.[1] ?? "");
    for (const specifier of specifiers) {
      expect(specifier.startsWith("./"), specifier).toBe(true);
      expect(specifier.includes("server-only"), specifier).toBe(false);
      expect(specifier.includes("comms"), specifier).toBe(false);
      expect(specifier.includes("content/question"), specifier).toBe(false);
    }
  });

  it("case 16: every runtime export of the library is the same object through operator-api", () => {
    const keys = Object.keys(entryApi);
    expect(keys.length).toBeGreaterThanOrEqual(8);
    const source = readFileSync(join(process.cwd(), "src/lib/interviews/operator-api.ts"), "utf-8");
    const own = new Set([...source.matchAll(/^export (?:const|function|interface|type) (\w+)/gm)].map((m) => m[1]));
    for (const key of keys) {
      expect((operatorApi as Record<string, unknown>)[key], key).toBe((entryApi as Record<string, unknown>)[key]);
      expect(own.has(key), key).toBe(false);
    }
  });

  it("case 17: D6 — every runtime export and every exported declaration carries the live-entry prefix", () => {
    for (const key of Object.keys(entryApi)) expect(key).toMatch(/liveEntry|LiveEntry|LIVE_ENTRY_/);
    const source = readFileSync(join(process.cwd(), "src/lib/interviews/operator-entry-api.ts"), "utf-8");
    const declared = [...source.matchAll(/^export (?:interface|type|function|const) (\w+)/gm)].map((m) => m[1]);
    expect(declared.length).toBeGreaterThan(0);
    for (const name of declared) expect(name).toMatch(/liveEntry|LiveEntry|LIVE_ENTRY_/);
  });

  it("case 18: A10 — generated/types.ts re-exports the four live-entry types", () => {
    const source = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");
    expect(source).toContain('from "@/lib/interviews/operator-entry-api"; // EBATT-731 Sprint 1 (A10)');
    for (const name of ["LiveEntryRespondentDraft", "LiveEntryAnswerDraft", "LiveEntryBodyInput", "LiveEntryBodyOutcome"]) {
      expect(source).toContain(name);
    }
  });
});

describe("EBATT-731 Sprint 2 — vocabulary label, local date and consent notice", () => {
  it("case 19: liveEntryVocabLabel replaces underscores and leaves the other vocabularies underscore-free", () => {
    expect(liveEntryVocabLabel("solar_hybrid")).toBe("solar hybrid");
    expect(liveEntryVocabLabel("oem_publisher")).toBe("oem publisher");
    expect(liveEntryVocabLabel("phone")).toBe("phone");
    for (const value of [...INTERVIEW_SECTORS, ...INTERVIEW_CHANNEL_ROLES, ...INTERVIEW_CALL_MEDIA]) {
      expect(liveEntryVocabLabel(value), value).not.toContain("_");
    }
  });

  it("case 20: liveEntryLocalDate reads the local calendar date, never the UTC one", () => {
    expect(liveEntryLocalDate(new Date(2026, 0, 5, 23, 30))).toBe("2026-01-05");
    expect(liveEntryLocalDate(new Date(2026, 10, 17, 0, 1))).toBe("2026-11-17");
  });

  it("case 21: A2 — the draft notice names the version and is null once approved", () => {
    expect(liveEntryConsentNoticeText({ version: "consent@1", legalStatus: "draft" }))
      .toBe("This entry records consent notice consent@1. "
        + "Its wording is a draft, not approved by legal review.");
    expect(liveEntryConsentNoticeText({ version: "consent@2", legalStatus: "approved" })).toBeNull();
  });

  it("case 22: A2 Claim ↔ Effect — the notice and the attestation never say the respondent consented", () => {
    const notice = liveEntryConsentNoticeText({ version: "consent@1", legalStatus: "draft" });
    expect(notice).not.toBeNull();
    for (const text of [notice as string, liveEntryAttestationText()]) {
      expect(text).not.toMatch(/respondent (consented|gave consent)/i);
    }
  });
});

describe("EBATT-731 Sprint 3 — refusal and recorded sentences", () => {
  it("case 23: liveEntryRefusalText adds the ids an answer-rule refusal names, each once", () => {
    expect(liveEntryRefusalText("Every core question of the guide needs a disposition", {
      code: "core_question_missing", questionIds: ["A4.05", 7, "A4.05"],
    })).toBe("Every core question of the guide needs a disposition: A4.05");
    for (const details of [{}, { questionIds: "A4.05" }, { questionIds: [] }]) {
      expect(liveEntryRefusalText("A refusal", details)).toBe("A refusal");
    }
  });

  it("case 24: the server's own refusal details read as the sentence the form shows", () => {
    const outcome = liveEntryBody(fullInput({
      answers: allAnswered({ "A4.05": { disposition: null, text: "" } }),
    }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const problem = operatorEntryProblem(BANK, outcome.body.answers);
    expect(problem).not.toBeNull();
    if (problem === null) return;
    expect(liveEntryRefusalText(OPERATOR_ENTRY_MESSAGES[problem.code], { ...problem }))
      .toBe("Every core question of the guide needs a disposition: A4.05");
  });

  it("case 25: liveEntryRecordedText reads every figure from the server's result", () => {
    const result: LiveEntryResult = {
      respondentId: "r1", responseId: "s1", cohortId: "c1", guideId: "A4", bankVersion: "A4@2",
      source: "operator_entry", consentMethod: "operator_attested", status: "complete", answerCount: 12,
    };
    expect(liveEntryRecordedText(result)).toBe("Recorded: 12 answers to guide A4 (A4@2). "
      + "Consent is recorded as attested by the operator, not given by the respondent.");
    expect(liveEntryRecordedText({ ...result, guideId: "A3", bankVersion: "A3@1", answerCount: 3 }))
      .toContain("3 answers to guide A3 (A3@1)");
  });

  it("case 26: Claim ↔ Effect — the recorded sentence never says the respondent consented", () => {
    const result: LiveEntryResult = {
      respondentId: "r1", responseId: "s1", cohortId: "c1", guideId: "A4", bankVersion: "A4@2",
      source: "operator_entry", consentMethod: "operator_attested", status: "complete", answerCount: 12,
    };
    expect(liveEntryRecordedText(result)).not.toMatch(/respondent (consented|gave consent)/i);
  });
});

describe("EBATT-731 Sprint 4 — field sentences", () => {
  it("case 27: an invalid_body field path reads its sentence, repeats once, unknown paths anonymous", () => {
    expect(liveEntryRefusalText("Invalid request body", { fields: ["respondent.sectors"] }))
      .toBe("Name at least one sector or the other sector.");
    expect(liveEntryRefusalText("Invalid request body", { fields: ["interview.presentNames.3"] }))
      .toBe("Name at least one person present.");
    expect(liveEntryRefusalText("Invalid request body", { fields: ["answers.2.answerText"] }))
      .toBe("Check the answers you sent.");
    expect(liveEntryRefusalText("Invalid request body", { fields: [""] }))
      .toBe("Send the entry as a JSON object.");
    expect(liveEntryRefusalText("Invalid request body", { fields: ["respondent.email"] }))
      .toBe("The email address is not valid.");
    expect(liveEntryRefusalText("Invalid request body", { fields: ["noticeGiven"] }))
      .toBe("Check how and when you gave the consent notice.");
    expect(liveEntryRefusalText("Invalid request body", { fields: ["noticeGiven.method"] }))
      .toBe("Choose how you gave the consent notice.");
    expect(liveEntryRefusalText("Invalid request body", { fields: ["noticeGiven.date"] }))
      .toBe("The notice date cannot be in the future or invalid.");
    expect(liveEntryRefusalText("Invalid request body", {
      fields: ["respondent.sectors", "respondent.sectors.0", "x", "y"],
    })).toBe("Invalid request body: Name at least one sector or the other sector., another field");
  });

  it("case 28: question ids come first, then the raw field paths", () => {
    expect(liveEntryRefusalText("A refusal", {
      questionIds: ["A4.05"], fields: ["interview.date"],
    })).toBe("A refusal: A4.05, interview.date");
  });

  it("case 29: no typed value is ever echoed, and a non-string entry is dropped", () => {
    const text = liveEntryRefusalText("Invalid request body", { fields: ["Ann Smith"] });
    expect(text).toBe("Invalid request body: another field");
    expect(text).not.toContain("Ann Smith");
    expect(liveEntryRefusalText("Invalid request body", { fields: ["interview.date", 7] }))
      .toBe("The interview date cannot be in the future or invalid.");
  });

  it("case 30: the server's own invalid_body paths read their sentences (review-route.ts:35 parity)", () => {
    const outcome = liveEntryBody(fullInput());
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    const unattested = operatorEntrySchema.safeParse({ ...outcome.body, consentAttested: false });
    expect(unattested.success).toBe(false);
    if (!unattested.success) {
      const fields = unattested.error.issues.map((issue) => issue.path.join("."));
      expect(liveEntryRefusalText("Invalid request body", { fields })).toContain("Tick the consent attestation.");
      expect(liveEntryRefusalText("Invalid request body", { fields })).not.toContain("another field");
    }

    const sectorless = operatorEntrySchema.safeParse({
      ...outcome.body,
      respondent: { ...outcome.body.respondent, sectors: [] },
    });
    expect(sectorless.success).toBe(false);
    if (!sectorless.success) {
      const fields = sectorless.error.issues.map((issue) => issue.path.join("."));
      expect(liveEntryRefusalText("Invalid request body", { fields }))
        .toContain("Name at least one sector or the other sector.");
      expect(liveEntryRefusalText("Invalid request body", { fields })).not.toContain("another field");
    }

    const noticeFuture = operatorEntrySchema.safeParse({
      ...outcome.body, noticeGiven: { method: "read_aloud", date: "2999-12-31" },
    });
    expect(noticeFuture.success).toBe(false);
    if (!noticeFuture.success) {
      const fields = noticeFuture.error.issues.map((issue) => issue.path.join("."));
      expect(fields).toContain("noticeGiven.date");
      expect(liveEntryRefusalText("Invalid request body", { fields }))
        .toBe("The notice date cannot be in the future or invalid.");
    }
  });
});

describe("EBATT-851 Sprint 4 — the optional copy email", () => {
  it("T20: a non-blank email is trimmed, lower-cased and carried in the body", () => {
    const outcome = liveEntryBody(fullInput({
      respondent: draft({ email: "  Pat.Lee@Example.COM  " }),
    }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.body.respondent.email).toBe("pat.lee@example.com");
    expect(operatorEntrySchema.safeParse(outcome.body).success).toBe(true);
  });

  it("T20b: a blank or whitespace-only email is omitted from the body", () => {
    for (const email of ["", "   ", "\t"]) {
      const outcome = liveEntryBody(fullInput({ respondent: draft({ email }) }));
      expect(outcome.ok, JSON.stringify(email)).toBe(true);
      if (!outcome.ok) continue;
      expect(outcome.body.respondent, JSON.stringify(email)).not.toHaveProperty("email");
    }
  });

  it("T21: a malformed address is refused with the server's own sentence", () => {
    for (const email of ["not-an-address", "a@b", "two words@example.com", "@example.com"]) {
      expect(refusal({ email })).toEqual({ ok: false, message: "The email address is not valid." });
    }
  });

  it("T21b: the email check runs after every existing refusal, so the pinned order is unchanged", () => {
    expect(refusal({ email: "not-an-address", attested: false }))
      .toEqual({ ok: false, message: "Tick the attestation before recording." });
    expect(refusal({ email: "not-an-address", channelRole: null }))
      .toEqual({ ok: false, message: "Choose the person's channel role." });
    expect(refusal({ email: "not-an-address", personName: "x".repeat(201) }))
      .toEqual({ ok: false, message: "Each name and the other sector are at most 200 characters." });
  });
});
