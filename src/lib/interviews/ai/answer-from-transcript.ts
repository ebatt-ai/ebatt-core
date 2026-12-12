/**
 * The guarded AI answer upsert and the transcript answer separator. The old AI-sourced transcript
 * answer writer was removed in EBATT-BUGFIX-2844 once the EBATT-859 scripted turn became the only
 * production writer: `turn-writer.ts` imports `UPSERT_AI_ANSWER_SQL`. `TRANSCRIPT_ANSWER_SEPARATOR`
 * stays because `scorer.test.ts` T10 pins the scorer's copy to it.
 */

export const TRANSCRIPT_ANSWER_SEPARATOR = "\n\n";

/**
 * ?1 id, ?2 question id, ?3 question_rev, ?4 disposition, ?5 answer_text, ?6 seqs JSON, ?7 summary,
 * ?8 summary model, ?9 response id, ?10 active consent-text version. The guard is answer-writer's
 * (answer-writer.ts:78-88) plus `ai` in the live consent's modes. The DO UPDATE fires only over an
 * `ai` row, so a form or operator answer is never overwritten even if the pre-read raced.
 */
export const UPSERT_AI_ANSWER_SQL = `INSERT INTO interview_answers
  (id, response_id, question_id, question_rev, disposition, answer_text, source,
   source_message_seqs_json, ai_summary, ai_summary_model)
SELECT ?1, r.id, ?2, ?3, ?4, ?5, 'ai', ?6, ?7, ?8
  FROM interview_responses r
  JOIN interview_respondents p ON p.id = r.respondent_id
  JOIN interview_invitations i ON i.id = p.invitation_id
 WHERE r.id = ?9 AND r.status = 'in_progress' AND p.status = 'active' AND i.status = 'sent'
   AND EXISTS (SELECT 1 FROM interview_consents c
                WHERE c.respondent_id = r.respondent_id AND c.superseded_at IS NULL
                  AND c.consent_text_version = ?10
                  AND EXISTS (SELECT 1 FROM json_each(c.modes_json) WHERE json_each.value = 'ai'))
ON CONFLICT(response_id, question_id) DO UPDATE SET
  question_rev = excluded.question_rev, disposition = excluded.disposition,
  answer_text = excluded.answer_text, structured_json = NULL, source = 'ai',
  source_message_seqs_json = excluded.source_message_seqs_json,
  ai_summary = excluded.ai_summary, ai_summary_model = excluded.ai_summary_model,
  updated_at = datetime('now')
WHERE interview_answers.source = 'ai'
RETURNING id`;
