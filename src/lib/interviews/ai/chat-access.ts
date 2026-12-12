/**
 * Which consent modes `GET /me` offers and who may chat (EBATT-722 Sprint 2, SPEC §4, §5 S2, A3).
 *
 * `ai` is offered only when the cohort has `ai_enabled = 1` **and** `INTERVIEW_AI_MODE_RELEASED`:
 * the chat screen shipped with EBATT-732 and the owner released it for owner testing on 2026-12-01
 * (`ai` is still offered only for a cohort with `ai_enabled = 1`). The interviewer rules are
 * `script@1`, which the owner approved on 2026-12-04 (R-7). The server says exactly what the
 * respondent can use (Claim ↔ Effect, PRD §6). The chat route re-checks the cohort switch and the
 * respondent's own consent on every turn regardless of what was offered.
 *
 * The key reader never logs and never returns the key to a caller.
 */
import { isConsentCurrent, RESPONDENT_MODES_ON_OFFER } from "../consent-queries";
import type { InterviewConsent } from "../response-types";
import type { InterviewRouteEnv } from "../route-context";
import type { InterviewConsentMode } from "../vocab";

/**
 * EBATT-AI-RELEASE: released for owner testing on 2026-12-01. The chat screen shipped with
 * EBATT-732; the interviewer rules are `script@1`, approved 2026-12-04 (R-7), so `ai` is offered
 * only on a cohort an admin has ticked (an operating rule, not code). The `released` parameter
 * remains the test seam.
 */
export const INTERVIEW_AI_MODE_RELEASED = true;

/** A3 + decision S2-D1: `released` is the test seam; every production call passes one argument. */
export function interviewModesOnOffer(
  aiEnabled: boolean,
  released: boolean = INTERVIEW_AI_MODE_RELEASED,
): readonly InterviewConsentMode[] {
  return aiEnabled && released ? [...RESPONDENT_MODES_ON_OFFER, "ai"] : RESPONDENT_MODES_ON_OFFER;
}

export type ChatAccessRefusal = "ai_not_enabled" | "ai_not_consented";

/** Cohort switch first, then the respondent's own current consent (`ai` among its modes). */
export function chatAccessRefusal(aiEnabled: boolean, consent: InterviewConsent | null): ChatAccessRefusal | null {
  if (!aiEnabled) return "ai_not_enabled";
  if (!isConsentCurrent(consent) || !consent?.modes.includes("ai")) return "ai_not_consented";
  return null;
}

/**
 * The two sources `getAIEnv` reads (`src/lib/ai/provider.ts:55-56`), without its DB coupling.
 * `process.env` first (opennext bridges Worker bindings there), then the env binding. A
 * whitespace-only value reads null and shadows a valid binding; that is the spec's pinned behaviour
 * (SPEC §5 S2 case 8), so the precedence is not "improved" here.
 */
export function boundAnthropicKey(env: InterviewRouteEnv): string | null {
  const bound = (env as InterviewRouteEnv & { ANTHROPIC_API_KEY?: unknown }).ANTHROPIC_API_KEY;
  const key = process.env.ANTHROPIC_API_KEY ?? (typeof bound === "string" ? bound : undefined);
  return key && key.trim() !== "" ? key.trim() : null;
}
