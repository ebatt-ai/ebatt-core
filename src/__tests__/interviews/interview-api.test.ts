/**
 * EBATT-716 Sprint 1, SPEC §5 cases 1-6: the `/interview` request library.
 *
 * Case 6 pins the property the §8.A probe depends on — this module loads under tsx, so every
 * import in it must be a whole-statement `import type` (the alias need not resolve at runtime).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ANSWER_TEXT_MAX_CHARS, formAnswerProblem } from "@/lib/interviews/answer-writer";
import { respondentAnswerSchema, respondentStartSchema } from "@/lib/interviews/respondent-bodies";
import {
  INTERVIEW_ANSWER_MAX_CHARS, INTERVIEW_ANSWERS_PATH, INTERVIEW_ARTEFACTS_PATH,
  INTERVIEW_COMPLETE_PATH, INTERVIEW_ME_PATH, INTERVIEW_UPLOAD_ACCEPT, INTERVIEW_UPLOAD_MAX_BYTES,
  INTERVIEW_WITHDRAW_PATH, answerBody, answerRequest, artefactDeleteRequest, artefactUploadRequest,
  artefactsRequest, completeRequest, meRequest, sendInterviewRequest, skipBody, startBody, startRequest,
  withdrawRequest,
} from "@/lib/interviews/interview-api";
import { artefactDeleteSchema } from "@/lib/interviews/artefact-bodies";
import { INTERVIEW_ARTEFACT_ACCEPT, INTERVIEW_ARTEFACT_MAX_BYTES } from "@/lib/interviews/artefact-files";

/** The fallback the module uses when a refusal carries no readable message. */
const FALLBACK_MESSAGE = "The request failed. Reload the page and try again.";

const START_INPUT = {
  consentTextVersion: "consent@1",
  modes: ["form"] as const,
  sectors: ["solar_hybrid"] as const,
  sectorOther: "",
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("EBATT-716 Sprint 1 — request builders", () => {
  it("case 1: meRequest is a GET on the /me path", () => {
    expect(INTERVIEW_ME_PATH).toBe("/api/v1/interviews/me");
    expect(meRequest()).toEqual({ path: "/api/v1/interviews/me", init: { method: "GET" } });
  });

  it("case 2: start, answer and complete carry their method and a JSON body only where there is one", () => {
    const start = startRequest(startBody(START_INPUT));
    expect(start.path).toBe(INTERVIEW_ME_PATH);
    expect(start.init.method).toBe("POST");
    expect(new Headers(start.init.headers).get("content-type")).toBe("application/json");
    expect(typeof start.init.body).toBe("string");

    const answer = answerRequest(answerBody("A4", "A4.01", "x"));
    expect(answer.path).toBe(INTERVIEW_ANSWERS_PATH);
    expect(answer.init.method).toBe("PUT");
    expect(new Headers(answer.init.headers).get("content-type")).toBe("application/json");
    expect(typeof answer.init.body).toBe("string");

    const complete = completeRequest();
    expect(complete.path).toBe(INTERVIEW_COMPLETE_PATH);
    expect(complete.init.method).toBe("POST");
    expect(complete.init.body).toBeUndefined();
  });

  it("case 11: withdrawRequest is a POST with the route's exact confirmation body (EBATT-720)", () => {
    expect(INTERVIEW_WITHDRAW_PATH).toBe("/api/v1/interviews/me/withdraw");
    expect(withdrawRequest()).toEqual({
      path: "/api/v1/interviews/me/withdraw",
      init: {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: '{"confirm":true}',
      },
    });
  });
});

describe("EBATT-716 Sprint 1 — body builders", () => {
  it("case 3: startBody omits a blank other, trims a non-blank one and de-duplicates sectors", () => {
    const blank = startBody({ ...START_INPUT, sectorOther: "" });
    expect("sectorOther" in blank).toBe(false);
    expect(respondentStartSchema.safeParse(blank).success).toBe(true);

    const spaces = startBody({ ...START_INPUT, sectorOther: "  " });
    expect("sectorOther" in spaces).toBe(false);
    expect(respondentStartSchema.safeParse(spaces).success).toBe(true);

    const other = startBody({ ...START_INPUT, sectorOther: "  Off-grid islands  " });
    expect(other.sectorOther).toBe("Off-grid islands");
    expect(respondentStartSchema.safeParse(other).success).toBe(true);

    const dedup = startBody({
      ...START_INPUT,
      sectors: ["solar_hybrid", "solar_hybrid", "telecom_standby"],
    });
    expect(dedup.sectors).toEqual(["solar_hybrid", "telecom_standby"]);
    expect(respondentStartSchema.safeParse(dedup).success).toBe(true);
  });

  it("case 4: answerBody sends the text unchanged, and null is a declined body with no text", () => {
    const answered = answerBody("A4", "A4.01", "  x\n");
    expect(answered).toEqual({
      questionId: "A4.01", disposition: "answered", answerText: "  x\n", guideId: "A4",
    });
    expect(respondentAnswerSchema.safeParse(answered).success).toBe(true);
    expect(formAnswerProblem(answered)).toBeNull();

    const declined = answerBody("A4", "A4.02", null);
    expect(declined).toEqual({ questionId: "A4.02", disposition: "declined", guideId: "A4" });
    expect(Object.keys(declined)).not.toContain("answerText");
    expect(respondentAnswerSchema.safeParse(declined).success).toBe(true);
    expect(formAnswerProblem(declined)).toBeNull();
  });

  it("EBATT-854 case 15: skipBody sends a no-text not_applicable body the route accepts", () => {
    const skipped = skipBody("A4", "A4.01", "not_applicable");
    expect(skipped).toEqual({ questionId: "A4.01", disposition: "not_applicable", guideId: "A4" });
    expect(Object.keys(skipped)).not.toContain("answerText");
    expect(respondentAnswerSchema.safeParse(skipped).success).toBe(true);
    expect(formAnswerProblem(skipped)).toBeNull();

    const declined = skipBody("A4", "A4.02", "declined");
    expect(declined).toEqual({ questionId: "A4.02", disposition: "declined", guideId: "A4" });
    expect(respondentAnswerSchema.safeParse(declined).success).toBe(true);
    expect(formAnswerProblem(declined)).toBeNull();
  });
});

describe("EBATT-716 Sprint 1 — sendInterviewRequest", () => {
  it("case 5a: a 200 envelope resolves to its result", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ success: true, result: { stage: "consent" } }), { status: 200 })));
    const call = await sendInterviewRequest<{ stage: string }>(meRequest());
    expect(call).toEqual({ ok: true, status: 200, result: { stage: "consent" } });
  });

  it("case 5b: a 404 envelope keeps the refusal code, message and details", async () => {
    const error = {
      message: "No invitation for this address.",
      details: { code: "invitation_not_found", signedInAs: "ra716-uninvited@e2e.invalid" },
    };
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(JSON.stringify({ success: false, error }), { status: 404 })));
    const call = await sendInterviewRequest(meRequest());
    expect(call).toEqual({ ok: false, status: 404, code: "invitation_not_found", ...error });
  });

  it("case 5c: a non-JSON 502 is the fallback message with no code", async () => {
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response("<html>bad gateway</html>", { status: 502 })));
    const call = await sendInterviewRequest(meRequest());
    expect(call.ok).toBe(false);
    if (call.ok) throw new Error("a 502 HTML page must not parse as success");
    expect(call.status).toBe(502);
    expect(call.code).toBeNull();
    expect(call.message).toBe(FALLBACK_MESSAGE);
    expect(call.details).toEqual({});
  });

  it("case 5d: a rejected fetch is status 0 and never throws", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("connect ECONNREFUSED");
    }));
    const call = await sendInterviewRequest(meRequest());
    expect(call).toMatchObject({ ok: false, status: 0, code: null });
  });
});

describe("EBATT-716 Sprint 1 — tsx-loadable under the probe", () => {
  it("case 6: mirrors ANSWER_TEXT_MAX_CHARS and imports types only", () => {
    expect(INTERVIEW_ANSWER_MAX_CHARS).toBe(ANSWER_TEXT_MAX_CHARS);
    const source = readFileSync(
      join(process.cwd(), "src/lib/interviews/interview-api.ts"), "utf-8",
    );
    const importLines = source.split("\n").filter((line) => /^\s*import\b/.test(line));
    expect(importLines.length).toBeGreaterThan(0);
    const runtimeImports = importLines.filter((line) => !/^\s*import\s+type\s/.test(line));
    expect(
      runtimeImports,
      `interview-api.ts runs under tsx, which does not resolve the @/ alias; ` +
        `every import must be import type: ${runtimeImports.join(" | ")}`,
    ).toEqual([]);
    expect(source, "a dynamic import is a runtime import too").not.toMatch(/\bimport\s*\(/);
  });
});

describe("EBATT-727 Sprint 4 — artefact request builders", () => {
  const FILE = new Blob(["%PDF-1.7\nra727 synthetic\n"], { type: "application/pdf" });

  it("case 12: an upload is a POST whose form holds the file, question, trimmed description and A6", () => {
    const upload = artefactUploadRequest({
      file: FILE, fileName: "quote.pdf", questionId: "A4.03", description: "  RA synthetic  ",
    });

    expect(upload.path).toBe(INTERVIEW_ARTEFACTS_PATH);
    expect(upload.path).toBe("/api/v1/interviews/me/artefacts");
    expect(upload.init.method).toBe("POST");
    expect(upload.init.body).toBeInstanceOf(FormData);
    expect(new Headers(upload.init.headers).get("content-type")).toBeNull();

    const form = upload.init.body as FormData;
    const file = form.get("file");
    expect(file).toBeInstanceOf(File);
    expect((file as File).name).toBe("quote.pdf");
    expect((file as File).type).toBe("application/pdf");
    expect(form.get("questionId")).toBe("A4.03");
    expect(form.get("description")).toBe("RA synthetic");
    // A6: the server refuses an upload without the share confirmation.
    expect(form.get("confirmShare")).toBe("true");

    const review = artefactUploadRequest({
      file: FILE, fileName: "quote.pdf", questionId: null, description: "   ",
    });
    const reviewForm = review.init.body as FormData;
    expect(reviewForm.get("questionId")).toBeNull();
    expect(reviewForm.get("description")).toBeNull();
    expect(reviewForm.get("confirmShare")).toBe("true");
  });

  it("case 13: the delete is a JSON DELETE the route's schema accepts, and the list is a GET", () => {
    const id = "iart_11111111-1111-4111-8111-111111111111";
    const remove = artefactDeleteRequest(id);

    expect(remove.path).toBe(INTERVIEW_ARTEFACTS_PATH);
    expect(remove.init.method).toBe("DELETE");
    expect(new Headers(remove.init.headers).get("content-type")).toBe("application/json");
    const body: unknown = JSON.parse(String(remove.init.body));
    expect(artefactDeleteSchema.safeParse(body).success).toBe(true);
    expect(body).toEqual({ artefactId: id });

    expect(artefactsRequest()).toEqual({
      path: "/api/v1/interviews/me/artefacts", init: { method: "GET" },
    });
  });

  it("case 14: the upload caps mirror the route's own constants", () => {
    expect(INTERVIEW_UPLOAD_MAX_BYTES).toBe(INTERVIEW_ARTEFACT_MAX_BYTES);
    expect(INTERVIEW_UPLOAD_ACCEPT).toBe(INTERVIEW_ARTEFACT_ACCEPT);
  });
});
