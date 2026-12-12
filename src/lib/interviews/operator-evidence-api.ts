/**
 * The interview console's evidence request library (EBATT-730 Sprint 6 onward, PRD §7.9, §8 IC_S12):
 * the verdict builder and form helpers (Sprint 6), then the evidence board and export builders
 * (Sprints 8 and 9). A sibling of operator-review-api.ts, which reached 250 of its 300 lines in
 * Sprint 5. operator-api.ts re-exports this file whole below the review library, so the forms and the
 * §8.A probe send the same requests. Every import is a whole-statement relative `import type`, so tsx
 * loads this file without the @/ alias; operator-evidence-api.test.ts pins that. Types reach this file
 * through generated/types.ts and response-types.ts (EBATT-728 A4(e)), never from content/question-tags.
 */
import type { OperatorRequest } from "./operator-api";
import type { EvidenceBoard, Od35Counter, VerdictBody } from "../../../generated/types";
import type { InterviewVerdict } from "./response-types";
import type { InterviewVerdictValue } from "./vocab";

const REVIEW_API = "/api/v1/admin/interviews";
const responsePath = (id: string): string => `${REVIEW_API}/responses/${encodeURIComponent(id)}`;

/** Mirrors VERDICT_EVIDENCE_MAX (verdict-queries.ts:19, a server module); a unit test pins equality. */
export const OPERATOR_VERDICT_EVIDENCE_MAX = 2_000;

/** PUT .../responses/[id]/verdicts 200 (verdicts/route.ts:23). */
export interface VerdictResult {
  verdict: InterviewVerdict;
}

/** One verdict row's state: verdict "" is none chosen (A7); link "" is none, else "answer:<id>" or "artefact:<id>". */
export interface VerdictFormInput {
  hypothesisId: string;
  verdict: InterviewVerdictValue | "";
  evidenceText: string;
  link: string;
}

/** The body to send, or the reason the row cannot be sent. */
export type VerdictFormOutcome = { ok: true; body: VerdictBody } | { ok: false; message: string };

/** PUT .../responses/[id]/verdicts with the JSON body (verdicts/route.ts:39-61). */
export function verdictRequest(responseId: string, body: VerdictBody): OperatorRequest {
  return {
    path: `${responsePath(responseId)}/verdicts`,
    init: {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    },
  };
}

/** The stored verdict's link as the select's value. */
export function verdictLinkValue(verdict: Pick<InterviewVerdict, "evidenceAnswerId" | "evidenceArtefactId">): string {
  if (verdict.evidenceAnswerId !== null) return `answer:${verdict.evidenceAnswerId}`;
  return verdict.evidenceArtefactId === null ? "" : `artefact:${verdict.evidenceArtefactId}`;
}

/** The stored verdict as row state; no stored verdict is the blank row (A7: nothing pre-filled). */
export function verdictFormInput(hypothesisId: string, stored: InterviewVerdict | null): VerdictFormInput {
  return {
    hypothesisId,
    verdict: stored?.verdict ?? "",
    evidenceText: stored?.evidenceText ?? "",
    link: stored === null ? "" : verdictLinkValue(stored),
  };
}

/** The PUT body one verdict row sends (verdict-queries.ts:23-32): at most one link. */
export function verdictFormBody(input: VerdictFormInput): VerdictFormOutcome {
  if (input.verdict === "") return { ok: false, message: "Choose a verdict." };
  const evidenceText = input.evidenceText.trim();
  if (evidenceText === "") return { ok: false, message: "Write the evidence sentence." };
  if (evidenceText.length > OPERATOR_VERDICT_EVIDENCE_MAX) {
    return { ok: false, message: `The evidence sentence is over ${OPERATOR_VERDICT_EVIDENCE_MAX} characters.` };
  }
  const separator = input.link.indexOf(":");
  const kind = separator < 0 ? "" : input.link.slice(0, separator);
  const id = separator < 0 ? "" : input.link.slice(separator + 1);
  return {
    ok: true,
    body: {
      hypothesisId: input.hypothesisId,
      verdict: input.verdict,
      evidenceText,
      evidenceAnswerId: kind === "answer" && id !== "" ? id : null,
      evidenceArtefactId: kind === "artefact" && id !== "" ? id : null,
    },
  };
}

/** GET .../evidence 200 is the EvidenceBoard record (evidence/route.ts:26). */
export type EvidenceResult = EvidenceBoard;

/** GET .../evidence (evidence/route.ts:16-29): admin role, no query parameters. */
export function evidenceRequest(): OperatorRequest {
  return { path: `${REVIEW_API}/evidence`, init: { method: "GET" } };
}

/** "n of 2": the counted tally against the target, nothing more (evidence-tally.ts:32-44). */
export function od35Progress(counter: Pick<Od35Counter, "counted" | "target">): string {
  return `${counter.counted} of ${counter.target}`;
}

/** A5 (PROVISIONAL wording, A13): shown once the tally reaches its target; it lifts nothing. */
export const OD35_TARGET_REACHED_SENTENCE =
  "The tally has reached the target. Lifting the hold is the owner's recorded decision; this console does not record it.";

/** Mirrors EXPORT_ROW_LIMIT and EXPORT_CHAR_LIMIT (export.ts:21, :23); a unit test pins equality. */
export const OPERATOR_EXPORT_ROW_LIMIT = 2_000;
export const OPERATOR_EXPORT_CHAR_LIMIT = 4_000_000;

/** The export route's two formats (export/route.ts:29). */
export type ExportFormat = "csv" | "json";

/** GET .../export (export/route.ts:27-31): super_admin, cohortId required (A1), identity only when asked. */
export function exportRequest(cohortId: string, format: ExportFormat, includeIdentity: boolean): OperatorRequest {
  const query = new URLSearchParams({
    cohortId,
    format,
    includeIdentity: String(includeIdentity),
  });
  return { path: `${REVIEW_API}/export?${query.toString()}`, init: { method: "GET" } };
}
