/**
 * EBATT-732 Sprint 1, SPEC §5 cases 1-8 plus A5's wording case (plan §3 Phase 1.2).
 *
 * The library is what the S3 hook and the §8.A probe both send, so these cases pin the request
 * shape, the offer predicate, every refusal the chat route emits today, and the two rules that keep
 * the file loadable under tsx (types only) and its copy honest (no claim that an answer was stored).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { INTERVIEW_CHAT_MAX_MESSAGE_CHARS } from "@/lib/interviews/ai/limits";
import { activeConsentText } from "@/lib/interviews/content/consent-texts";
import {
  CHAT_BUTTON_LABELS,
  CHAT_FALLBACK_BANNERS,
  INTERVIEW_CHAT_MAX_CHARS,
  INTERVIEW_CHAT_PATH,
  chatChoiceRequest,
  chatOpenRequest,
  chatOutcome,
  chatRequest,
  interviewerOffered,
  parseChatReply,
} from "@/lib/interviews/interview-chat-request";
import type { ChatChoice, ChatReplyKind } from "@/lib/interviews/interview-chat-request";
import { INTERVIEWER_BUTTONS } from "@/lib/interviews/ai/interviewer-script";
import type { RespondentMeView } from "@/lib/interviews/respondent-state";
import { INTERVIEW_SECTORS } from "@/lib/interviews/vocab";

function meView(over: Partial<RespondentMeView> = {}): RespondentMeView {
  return {
    stage: "answering",
    consent: { text: activeConsentText(), accepted: null, current: true },
    modesOnOffer: ["form"],
    sectors: { options: INTERVIEW_SECTORS, picked: [], other: null },
    profile: { organisationName: null, roleTitle: null, country: null },
    guides: [],
    answers: [],
    progress: { total: 12, remaining: [] },
    completedAt: null,
    copyEmail: null,
    completionRewardCredits: null,
    ...over,
  };
}

/** The full 403/503/429 envelope the route's `chatRefusal` builds. */
function envelope(code: string, extra: Record<string, unknown> = {}, message?: string): unknown {
  return {
    success: false,
    error: {
      type: "internal_error",
      message: message ?? "refused",
      details: { code, ...extra },
    },
    metadata: { status: 503, requestId: "req-732" },
  };
}

describe("EBATT-732 Sprint 1 — the chat request library", () => {
  it("case 1: chatRequest sends { text } only, the text word for word", () => {
    const request = chatRequest("a\nb ü");
    expect(request.path).toBe(INTERVIEW_CHAT_PATH);
    expect(request.path).toBe("/api/v1/interviews/me/chat");
    expect(request.init.method).toBe("POST");
    expect(request.init.headers).toEqual({ "content-type": "application/json" });
    expect(typeof request.init.body).toBe("string");
    const parsed: unknown = JSON.parse(request.init.body as string);
    expect(Object.keys(parsed as Record<string, unknown>)).toEqual(["text"]);
    expect((parsed as { text: string }).text).toBe("a\nb ü");
    // Never trimmed: the route stores the text exactly as received.
    const padded = JSON.parse(chatRequest("  padded  ").init.body as string) as { text: string };
    expect(padded.text).toBe("  padded  ");
  });

  it("case 2: the character mirror equals the server's own limit", () => {
    expect(INTERVIEW_CHAT_MAX_CHARS).toBe(INTERVIEW_CHAT_MAX_MESSAGE_CHARS);
    expect(INTERVIEW_CHAT_MAX_CHARS).toBe(4_000);
  });

  it("case 3: interviewerOffered needs all four conditions", () => {
    const offered = meView({
      modesOnOffer: ["form", "upload", "ai"],
      consent: {
        text: activeConsentText(),
        accepted: { version: "v1", modes: ["form", "ai"], acceptedAt: "2026-11-18T00:00:00Z" },
        current: true,
      },
    });
    expect(interviewerOffered(offered)).toBe(true);

    expect(interviewerOffered(meView({ ...offered, stage: "consent" }))).toBe(false);
    expect(interviewerOffered(meView({ ...offered, modesOnOffer: ["form", "upload"] }))).toBe(false);
    expect(interviewerOffered(meView({
      ...offered,
      consent: { ...offered.consent, current: false },
    }))).toBe(false);
    expect(interviewerOffered(meView({
      ...offered,
      consent: {
        ...offered.consent,
        accepted: { version: "v1", modes: ["form"], acceptedAt: "2026-11-18T00:00:00Z" },
      },
    }))).toBe(false);
    expect(interviewerOffered(meView({
      ...offered,
      consent: { ...offered.consent, accepted: null },
    }))).toBe(false);
  });

  it("case 4: a 503 is a fallback with the ai_unavailable banner, even with no JSON", () => {
    const full = chatOutcome(503, envelope("ai_unavailable", { fallback: "form", seq: 1 }));
    expect(full).toEqual({
      kind: "fallback",
      code: "ai_unavailable",
      banner: CHAT_FALLBACK_BANNERS.ai_unavailable,
    });
    expect(chatOutcome(503, null)).toEqual(full);
    expect(chatOutcome(503, "<html>Service Unavailable</html>")).toEqual(full);
  });

  it("case 5: the three fallback reasons keep their own banners, an unknown code gets the default", () => {
    for (const code of ["ai_not_enabled", "ai_not_consented", "turn_budget_spent"]) {
      const outcome = chatOutcome(403, envelope(code, { fallback: "form" }));
      expect(outcome).toMatchObject({ kind: "fallback", code });
      expect((outcome as { banner: string }).banner).toBe(CHAT_FALLBACK_BANNERS[code]);
    }
    const unknown = chatOutcome(403, envelope("deck_expired", { fallback: "form" }));
    expect(unknown.kind).toBe("fallback");
    expect((unknown as { banner: string }).banner).toBe(
      "The AI interviewer is not available. Continue with the form: answers already recorded are filled in.",
    );
    expect((unknown as { banner: string }).banner).not.toBe(CHAT_FALLBACK_BANNERS.ai_unavailable);
  });

  it("case 6: a 409 opens the form and a 401/404 re-reads GET /me", () => {
    for (const code of ["nothing_remaining", "response_complete", "response_not_writable"]) {
      expect(chatOutcome(409, envelope(code))).toEqual({ kind: "form", code });
    }
    expect(chatOutcome(409, null)).toEqual({ kind: "form", code: null });
    expect(chatOutcome(401, null)).toEqual({ kind: "reload", status: 401 });
    expect(chatOutcome(404, null)).toEqual({ kind: "reload", status: 404 });
  });

  it("case 7: a rate limit is retryable and other refusals carry the server's own message", () => {
    expect(chatOutcome(429, envelope(
      "turn_rate_exceeded", { retryAfterSec: 12 }, "Too many messages; wait a moment",
    ))).toEqual({ kind: "retry", message: "Too many messages; wait a moment", retryAfterSec: 12 });
    expect(chatOutcome(429, envelope("turn_rate_exceeded"))).toEqual({
      kind: "retry", message: "refused", retryAfterSec: null,
    });
    expect(chatOutcome(400, envelope("message_too_long", { maxChars: 4_000 }, "That message is too long")))
      .toEqual({ kind: "error", message: "That message is too long" });
    expect(chatOutcome(500, envelope("internal_error", {}, "The interview could not be saved")))
      .toEqual({ kind: "error", message: "The interview could not be saved" });
    expect(chatOutcome(400, { success: false, error: { details: { code: "text_required" } } })).toEqual({
      kind: "error", message: "The message may not have been sent. Try again.",
    });
    expect(chatOutcome(500, null)).toEqual({
      kind: "error", message: "The message may not have been sent. Try again.",
    });
  });

  it("case 8: every import is a whole-statement import type, and no banner overclaims", () => {
    const source = readFileSync(
      join(process.cwd(), "src/lib/interviews/interview-chat-request.ts"), "utf-8",
    );
    const importLines = source.split("\n").filter((line) => /^\s*import\b/.test(line));
    expect(importLines.length).toBeGreaterThan(0);
    const runtimeImports = importLines.filter((line) => !/^\s*import\s+type\s/.test(line));
    expect(
      runtimeImports,
      `the probe loads this file under tsx, which does not resolve the @/ alias; ` +
        `every import must be import type: ${runtimeImports.join(" | ")}`,
    ).toEqual([]);
    expect(source, "a dynamic import is a runtime import too").not.toMatch(/\bimport\s*\(/);

    for (const [key, banner] of Object.entries(CHAT_FALLBACK_BANNERS)) {
      expect(banner, key).not.toMatch(/saved|recorded your|stored/i);
    }
  });

  it("A5: the fallback text never says the message was not sent", () => {
    const outcome = chatOutcome(500, null);
    expect(outcome).toEqual({ kind: "error", message: "The message may not have been sent. Try again." });
    expect((outcome as { message: string }).message).not.toContain("was not sent");
  });

  it("case 9: the open and choice builders send only their own key", () => {
    const open = chatOpenRequest();
    expect(open.path).toBe(INTERVIEW_CHAT_PATH);
    expect(open.init.method).toBe("POST");
    expect(open.init.headers).toEqual({ "content-type": "application/json" });
    expect(open.init.body).toBe("{}");

    for (const choice of ["declined", "not_applicable", "that_is_my_answer"] as const) {
      const request = chatChoiceRequest(choice);
      expect(request.path).toBe(INTERVIEW_CHAT_PATH);
      expect(request.init.method).toBe("POST");
      const parsed = JSON.parse(request.init.body as string) as Record<string, unknown>;
      expect(parsed).toEqual({ choice });
    }
  });

  it("case 10: parseChatReply accepts every kind, null and string ids, and empty/full buttons", () => {
    const kinds: ChatReplyKind[] = ["ask", "re_ask", "skip_offer", "close"];
    for (const kind of kinds) {
      for (const [questionId, buttons] of [
        [null, []],
        ["A4.01", ["declined", "not_applicable"]],
        ["A4.02", ["declined", "not_applicable", "that_is_my_answer"]],
      ] as const) {
        const reply = {
          reply: "Question 1 of 12.",
          kind,
          questionId,
          buttons: [...buttons],
        };
        expect(parseChatReply({ success: true, result: reply, metadata: {} })).toEqual(reply);
      }
    }
  });

  it("case 11: parseChatReply rejects anything that is not a well-formed successful reply", () => {
    const good = {
      success: true,
      result: {
        reply: "Question 1 of 12.",
        kind: "ask",
        questionId: "A4.01",
        buttons: ["declined"],
      },
    };
    const rejected: unknown[] = [
      null,
      "not json",
      { success: false, result: good.result },
      { success: true, result: null },
      { success: true, result: { ...good.result, reply: 12 } },
      { success: true, result: { ...good.result, kind: "shout" } },
      { success: true, result: { ...good.result, questionId: undefined } },
      { success: true, result: { ...good.result, questionId: 7 } },
      { success: true, result: { ...good.result, buttons: "declined" } },
      { success: true, result: { ...good.result, buttons: ["maybe"] } },
    ];
    for (const envelope of rejected) expect(parseChatReply(envelope)).toBeNull();
    expect(parseChatReply(good)).not.toBeNull();
  });

  it("case 12: the button labels equal the script's own labels", () => {
    const expected: Record<ChatChoice, string> = {
      declined: INTERVIEWER_BUTTONS.prefer_not_to_say,
      not_applicable: INTERVIEWER_BUTTONS.doesnt_apply,
      that_is_my_answer: INTERVIEWER_BUTTONS.that_is_my_answer,
    };
    expect(CHAT_BUTTON_LABELS).toEqual(expected);
  });
});
