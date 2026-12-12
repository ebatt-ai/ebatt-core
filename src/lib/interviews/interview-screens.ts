/**
 * The `/interview` page's screen model (EBATT-716 Sprint 2, SPEC §4.2).
 *
 * Pure and client-safe: every import is a whole-statement `import type`, so this module pulls no
 * server module into the client bundle and amendment A3's rule holds by construction. It maps the
 * GET /me view onto the screens the page renders: one screen per question, pinned-guide order and
 * then the set's own question order (A8: `CC.01` therefore appears once per guide).
 *
 * The load mapping is the page's whole entry-state decision: 401 is "not signed in"; a 404 with
 * `invitation_not_found` and `details.withdrawn === true` is "withdrew earlier" (EBATT-742) and
 * carries the server's date and pending-file count; any other such 404 is "signed in, not invited"
 * and carries the caller's own address; 200 is ready; anything else is an error carrying the
 * server's message.
 */
import type { InterviewCall } from "./interview-api";
import type { RespondentMeView } from "./respondent-state";
import type { RespondentQuestion } from "./respondent-view";

const HTTP_UNAUTHORIZED = 401;   // precedent: src/lib/dc-systems/escalate-client.ts:23
const HTTP_NOT_FOUND = 404;
const INVITATION_NOT_FOUND = "invitation_not_found";

/** One question on its own screen, in pinned-guide order then question order. */
export interface InterviewScreen {
  guideId: string;
  question: RespondentQuestion;
}

export type InterviewAnswerView = RespondentMeView["answers"][number];

export type InterviewLoad =
  | { kind: "loading" }
  | { kind: "signed_out" }
  | { kind: "no_invitation"; signedInAs: string | null }
  | { kind: "withdrawn_earlier"; withdrawnAt: string | null; artefactsPendingDeletion: number }
  | { kind: "error"; message: string }
  | { kind: "ready"; me: RespondentMeView };

/** One screen per question: `me.guides` order, then each set's own question order. */
export function interviewScreens(me: RespondentMeView): InterviewScreen[] {
  return me.guides.flatMap((guide) =>
    guide.questions.map((question) => ({ guideId: guide.guideId, question })));
}

/** The answer row for a screen, matched on guide AND question id: `CC.01` repeats per guide. */
export function answerFor(
  me: RespondentMeView,
  screen: InterviewScreen,
): InterviewAnswerView | null {
  return me.answers.find(
    (answer) => answer.guideId === screen.guideId && answer.questionId === screen.question.id,
  ) ?? null;
}

/**
 * EBATT-850: the stored words a review row shows for an answered row. A decline and a
 * "does not apply" have no words; an answered row with no text falls back to the state label.
 */
export function storedAnswerText(answer: InterviewAnswerView | null): string | null {
  if (answer === null || answer.disposition !== "answered") return null;
  const text = answer.answerText;
  return text !== null && text.trim() !== "" ? text : null;
}

/** Index of the first screen with no answer row; screens.length when every screen has one. */
export function firstOpenScreen(
  me: RespondentMeView,
  screens: readonly InterviewScreen[],
): number {
  const index = screens.findIndex((screen) => answerFor(me, screen) === null);
  return index === -1 ? screens.length : index;
}

/** "3 of 12": 1-based position over the screen count. */
export function screenLabel(index: number, total: number): string {
  return `${index + 1} of ${total}`;
}

/** 401 → signed_out; 404 invitation_not_found → withdrawn_earlier or no_invitation; 200 → ready; else error. */
export function loadFromCall(call: InterviewCall<RespondentMeView>): InterviewLoad {
  if (call.ok) return { kind: "ready", me: call.result };
  if (call.status === HTTP_UNAUTHORIZED) return { kind: "signed_out" };
  if (call.status === HTTP_NOT_FOUND && call.code === INVITATION_NOT_FOUND) return notFoundLoad(call.details);
  return { kind: "error", message: call.message };
}

/**
 * EBATT-742 (A-2): `details.withdrawn === true` is the withdrawn address's 404. A malformed date reads as
 * none and a malformed count as 0, so the page never shows a date or a count the server did not send.
 */
function notFoundLoad(details: Readonly<Record<string, unknown>>): InterviewLoad {
  if (details.withdrawn === true) {
    const { withdrawnAt, artefactsPendingDeletion: pending } = details;
    return {
      kind: "withdrawn_earlier",
      withdrawnAt: typeof withdrawnAt === "string" ? withdrawnAt : null,
      artefactsPendingDeletion: typeof pending === "number" && Number.isInteger(pending) && pending > 0 ? pending : 0,
    };
  }
  const signedInAs = details.signedInAs;
  return { kind: "no_invitation", signedInAs: typeof signedInAs === "string" ? signedInAs : null };
}
