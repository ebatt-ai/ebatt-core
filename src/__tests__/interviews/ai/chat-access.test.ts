/**
 * EBATT-722 Sprint 2, SPEC §5 S2 cases 6-8 (plan §18.5), adapted for A3: `ai` is offered only for
 * an `ai_enabled` cohort once `INTERVIEW_AI_MODE_RELEASED` is true (released for owner testing
 * 2026-12-01, EBATT-AI-RELEASE; R-7 approved the interviewer wording `script@1` on 2026-12-04), and the unreleased branch stays reachable through
 * the defaulted `released` parameter (decision S2-D1). The key reader pins the two sources and
 * their precedence.
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import { INTERVIEW_ACTIVE_CONSENT_VERSION } from "@/lib/interviews/content/consent-texts";
import { RESPONDENT_MODES_ON_OFFER } from "@/lib/interviews/consent-queries";
import type { InterviewConsent } from "@/lib/interviews/response-types";
import type { InterviewRouteEnv } from "@/lib/interviews/route-context";
import {
  INTERVIEW_AI_MODE_RELEASED,
  boundAnthropicKey,
  chatAccessRefusal,
  interviewModesOnOffer,
} from "@/lib/interviews/ai/chat-access";

/** A complete current consent row; overrides change one field at a time. */
function consent(overrides: Partial<InterviewConsent> = {}): InterviewConsent {
  return {
    id: "icons-722",
    respondentId: "iresp-722",
    consentTextVersion: INTERVIEW_ACTIVE_CONSENT_VERSION,
    modes: ["form"],
    method: "self",
    recordedBy: null,
    acceptedAt: "2026-11-16T00:00:00Z",
    supersededAt: null,
    noticeGivenMethod: null,
    noticeGivenAt: null,
    ...overrides,
  };
}

/** A route env with the required DB binding; `extra` adds an optional binding. */
function routeEnv(extra: Record<string, unknown> = {}): InterviewRouteEnv {
  return { DB: {} as D1Database, ...extra } as InterviewRouteEnv;
}

const ORIGINAL_KEY = process.env.ANTHROPIC_API_KEY;

beforeEach(() => {
  delete process.env.ANTHROPIC_API_KEY;
});

afterEach(() => {
  if (ORIGINAL_KEY === undefined) delete process.env.ANTHROPIC_API_KEY;
  else process.env.ANTHROPIC_API_KEY = ORIGINAL_KEY;
});

describe("EBATT-722 Sprint 2 — chat access", () => {
  it("offers ai only on an enabled cohort and only once released", () => {
    expect(INTERVIEW_AI_MODE_RELEASED).toBe(true);
    expect(interviewModesOnOffer(false)).toEqual(["form", "upload"]);
    expect(interviewModesOnOffer(true)).toEqual(["form", "upload", "ai"]);
    expect(interviewModesOnOffer(true, true)).toEqual(["form", "upload", "ai"]);
    expect(interviewModesOnOffer(true, false)).toEqual(["form", "upload"]);
    expect(interviewModesOnOffer(false)).toEqual(RESPONDENT_MODES_ON_OFFER);
    expect(interviewModesOnOffer(false)).toEqual([...RESPONDENT_MODES_ON_OFFER]);
  });

  it("EBATT-AI-RELEASE: the AI mode is released for owner testing after R-7 approved script@1", () => {
    // The flag is released, but a cohort still has to be AI-enabled (owner ruling 2026-12-01);
    // the `released` seam stays covered with `false` so the unreleased path remains tested.
    expect(INTERVIEW_AI_MODE_RELEASED).toBe(true);
    expect(interviewModesOnOffer(true)).toEqual(["form", "upload", "ai"]);
    expect(interviewModesOnOffer(true, false)).toEqual(["form", "upload"]);
  });

  it("refuses a disabled cohort before the consent, then a missing or stale consent", () => {
    expect(chatAccessRefusal(false, consent({ modes: ["form", "ai"] }))).toBe("ai_not_enabled");
    expect(chatAccessRefusal(true, null)).toBe("ai_not_consented");
    expect(chatAccessRefusal(true, consent({ modes: ["form", "ai"], supersededAt: "2026-11-16T01:00:00Z" })))
      .toBe("ai_not_consented");
    expect(chatAccessRefusal(true, consent({ modes: ["form"] }))).toBe("ai_not_consented");
    expect(chatAccessRefusal(true, consent({ modes: ["form", "ai"] }))).toBeNull();
  });

  it("reads the key from process.env first, then the env binding, and never returns whitespace", () => {
    expect(boundAnthropicKey(routeEnv())).toBeNull();
    process.env.ANTHROPIC_API_KEY = "  ";
    expect(boundAnthropicKey(routeEnv({ ANTHROPIC_API_KEY: "sk-a" }))).toBeNull();
    delete process.env.ANTHROPIC_API_KEY;
    expect(boundAnthropicKey(routeEnv({ ANTHROPIC_API_KEY: "  sk-a  " }))).toBe("sk-a");
    process.env.ANTHROPIC_API_KEY = "sk-b";
    expect(boundAnthropicKey(routeEnv({ ANTHROPIC_API_KEY: "sk-a" }))).toBe("sk-b");
    delete process.env.ANTHROPIC_API_KEY;
    expect(boundAnthropicKey(routeEnv({ ANTHROPIC_API_KEY: 42 }))).toBeNull();
  });
});
