/**
 * One verdict per response and goal hypothesis (EBATT-721 Sprint 4, PRD §7.9, OA-12: the owner's
 * record). The hypothesis must be on the guide's "Goal:" line (question-tags.ts:19, K-ids never are).
 * The INSERT reads the response through its active respondent and checks the linked answer belongs
 * to the same response and the linked artefact to the same respondent, so no verdict points at
 * another person's words. Upsert on the unique (response_id, hypothesis_id) index (0100:168).
 * A2: a verdict needs a complete response (answers stay editable while in_progress), so the WHERE
 * and recordVerdict both require it; the route maps that refusal to 409 response_not_complete.
 */
import { z } from "zod";
import type { D1Database } from "@/lib/cloudflare-types";
import { isBankGuideId } from "./content/question-bank";
import { guideGoalHypotheses } from "./content/question-tags";
import { VERDICT_COLUMNS } from "./response-detail";
import type { InterviewVerdict } from "./response-types";
import { getReviewResponse } from "./review-queries";
import { INTERVIEW_VERDICT_VALUES } from "./vocab";

export const VERDICT_EVIDENCE_MAX = 2_000;
const ID_MAX = 64;
const HYPOTHESIS_ID_MAX = 16;

export const verdictBodySchema = z.object({
  hypothesisId: z.string().trim().min(1).max(HYPOTHESIS_ID_MAX),
  verdict: z.enum(INTERVIEW_VERDICT_VALUES),
  evidenceText: z.string().trim().min(1).max(VERDICT_EVIDENCE_MAX),
  evidenceAnswerId: z.string().min(1).max(ID_MAX).nullable().default(null),
  evidenceArtefactId: z.string().min(1).max(ID_MAX).nullable().default(null),
}).strict().refine(
  (body) => body.evidenceAnswerId === null || body.evidenceArtefactId === null,
  { message: "Link one answer or one artefact, not both", path: ["evidenceArtefactId"] },
);

export type VerdictBody = z.infer<typeof verdictBodySchema>;

export type VerdictOutcome =
  | { kind: "recorded"; verdict: InterviewVerdict }
  | { kind: "not_found" }
  | { kind: "response_not_complete" }
  | { kind: "hypothesis_not_in_guide"; goalHypotheses: readonly string[] }
  | { kind: "evidence_not_found" };

const UPSERT_VERDICT_SQL = `INSERT INTO interview_verdicts
  (id, response_id, hypothesis_id, verdict, evidence_text, evidence_answer_id,
   evidence_artefact_id, recorded_by)
SELECT ?1, r.id, ?3, ?4, ?5, ?6, ?7, ?8
  FROM interview_responses r
  JOIN interview_respondents p ON p.id = r.respondent_id
 WHERE r.id = ?2 AND p.status = 'active' AND r.status = 'complete'
   AND (?6 IS NULL OR EXISTS (SELECT 1 FROM interview_answers a
                               WHERE a.id = ?6 AND a.response_id = r.id))
   AND (?7 IS NULL OR EXISTS (SELECT 1 FROM interview_artefacts f
                               WHERE f.id = ?7 AND f.respondent_id = r.respondent_id
                                 AND f.status = 'stored'))
ON CONFLICT(response_id, hypothesis_id) DO UPDATE SET
  verdict = excluded.verdict, evidence_text = excluded.evidence_text,
  evidence_answer_id = excluded.evidence_answer_id,
  evidence_artefact_id = excluded.evidence_artefact_id,
  recorded_by = excluded.recorded_by, recorded_at = datetime('now')
RETURNING ${VERDICT_COLUMNS}`;

/** The guide's goal H-ids; NS (and anything that is not a bank guide) has none. */
export function goalHypothesesFor(guideId: string): readonly string[] {
  return isBankGuideId(guideId) ? guideGoalHypotheses(guideId) : [];
}

/**
 * The guide check, then A2's complete check, then the write; a 0-row write is a vanished response or
 * a foreign evidence link. `complete` is terminal — completeInProgressResponses sets it from
 * in_progress (response-queries.ts:64) and nothing moves it back — so no post-write status branch is
 * needed and none is added (an untested branch is a review finding; see §S4-9 R4).
 */
export async function recordVerdict(
  db: D1Database, responseId: string, body: VerdictBody, operatorUserId: string,
): Promise<VerdictOutcome> {
  const response = await getReviewResponse(db, responseId);
  if (response === null) return { kind: "not_found" };
  const goals = goalHypothesesFor(response.guideId);
  if (!goals.includes(body.hypothesisId)) return { kind: "hypothesis_not_in_guide", goalHypotheses: goals };
  if (response.status !== "complete") return { kind: "response_not_complete" };
  const { results } = await db.prepare(UPSERT_VERDICT_SQL).bind(
    `iver_${crypto.randomUUID()}`, responseId, body.hypothesisId, body.verdict, body.evidenceText,
    body.evidenceAnswerId, body.evidenceArtefactId, operatorUserId,
  ).all<InterviewVerdict>();
  const row = results?.[0];
  if (row) return { kind: "recorded", verdict: row };
  const stillThere = await getReviewResponse(db, responseId);
  return stillThere === null ? { kind: "not_found" } : { kind: "evidence_not_found" };
}
