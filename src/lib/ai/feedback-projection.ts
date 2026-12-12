/**
 * EBATT-479 Sprint 5 — the caller-facing projection of an `ai_message_feedback`
 * row, shared by both feedback routes.
 *
 * Lifted verbatim out of `src/app/api/v1/ai/messages/[id]/feedback/route.ts`
 * (where it was module-private) so the Sprint 5 read route
 * `GET /api/v1/ai/threads/[id]/feedback` can project rows the same way without
 * either duplicating the mapping or importing a runtime value from a `route.ts`
 * — which would drag that module's handlers, zod schema, rate limiter and
 * `force-dynamic` export into the read route's bundle graph.
 *
 * Both imports are type-only on purpose, so this module carries no runtime
 * dependency at all (notably not `zod`, which `./feedback-schemas` imports).
 * Do not relax them to value imports.
 */
import type { AiMessageFeedbackRow } from "@/lib/ai/feedback-store";
import type { FeedbackQualifier } from "@/lib/ai/feedback-schemas";

/** The caller's own vote, as returned to the caller. Deliberately omits
 *  tenant_id / user_id (the caller's own identity, nothing gained by echoing)
 *  and surfaced_manufacturers_json (an eval-curation snapshot for P05's admin
 *  surface, not something the voter asked for or should re-post). */
export interface PublicFeedback {
  messageId: string;
  vote: -1 | 1;
  qualifier: FeedbackQualifier | null;
  comment: string | null;
  createdAt: number;
  updatedAt: number;
}

export function toPublicFeedback(row: AiMessageFeedbackRow): PublicFeedback {
  return {
    messageId: row.message_id,
    vote: row.vote,
    qualifier: row.qualifier,
    comment: row.comment,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
