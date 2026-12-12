/**
 * AI tool: readExpertAdvice — fetches the full body of an EXPERT_ADVICE document
 * by docRegisterId. Companion to the system-prompt deference layer in
 * src/lib/ai/project-context.ts (EBATT-225 Sprint 5).
 *
 * Authorisation (EBATT-507): the lookup SQL is bound by tenantId, and the
 * supplied docRegisterId is then resolved to doc_register.project_id — a
 * project_contexts id for every EXPERT_ADVICE row — and verified against the
 * caller via verifyProjectContextOwnership before any content is returned.
 * A missing session is denied before any D1 read.
 *
 * Every denial (no session, absent id, not answered, not owned) returns the
 * same value, so a caller cannot tell "not yours" from "does not exist", and
 * no project id is echoed on a denial.
 */
import { tool } from 'ai';
import { z } from 'zod';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import type { AIEnv } from '../provider';
import type { ToolActor } from './tool-actor';

interface ExpertAdviceNotFound {
  ok: false;
  error: 'expert_advice_not_found';
}

/**
 * The single denial value. Returned for ALL of: no session, docRegisterId does
 * not exist, the request is not answered, and the caller does not own the
 * resolved project. Constructed in one place so the four paths cannot drift
 * apart (PRD AC#2).
 */
function expertAdviceNotFound(): ExpertAdviceNotFound {
  return { ok: false, error: 'expert_advice_not_found' };
}

export function createExpertAdviceTools(env: AIEnv, ctx: ToolActor) {
  const { userId, tenantId } = ctx;
  return {
    readExpertAdvice: tool({
      description:
        'Fetch the full body of an Expert Advice document by docRegisterId. Use when the system prompt mentions an expert-advice summary and you need the complete reply.',
      inputSchema: z.object({
        docRegisterId: z.string().min(1),
      }),
      execute: async ({ docRegisterId }) => {
        // 1. No session id means no ownership can be established. Fail closed
        //    BEFORE any D1 read.
        if (!userId) {
          return expertAdviceNotFound();
        }

        // 2. Resolve the secondary id to its project. dr.project_id is the only
        //    addition to the EBATT-225 Sprint 5 projection; it is used for the
        //    gate below and never returned.
        const row = await env.DB.prepare(
          `SELECT dr.project_id, dr.doc_number, m.body AS reply_body, er.answered_at
             FROM doc_register dr
             JOIN expert_requests er ON er.doc_register_id = dr.id
             JOIN messages m ON m.thread_id = er.thread_id AND m.direction = 'OUTBOUND'
            WHERE dr.id = ?
              AND dr.tenant_id = ?
              AND dr.doc_type = 'EXPERT_ADVICE'
              AND er.status = 'answered'`,
        )
          .bind(docRegisterId, tenantId)
          .first<{
            project_id: string;
            doc_number: string;
            reply_body: string;
            answered_at: number;
          }>();

        if (!row) {
          return expertAdviceNotFound();
        }

        // 3. Verify the caller owns the resolved project. Nothing from `row`
        //    has been returned yet, so a denial discloses nothing.
        const ownsProject = await verifyProjectContextOwnership(
          env.DB,
          tenantId,
          row.project_id,
          userId,
        );
        if (!ownsProject) {
          return expertAdviceNotFound();
        }

        return {
          ok: true as const,
          docRegisterId,
          docNumber: row.doc_number,
          answeredAt: row.answered_at,
          replyText: row.reply_body,
        };
      },
    }),
  };
}
