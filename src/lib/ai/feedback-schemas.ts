/**
 * Assistant-response feedback vocabulary (EBATT-471 / program
 * assistant-feedback-capture P01, PRD FR-1).
 *
 * Single source of truth for the qualifier vocabulary. The DB CHECK constraint
 * in `migrations/0074_ai-message-feedback.sql` and the Zod validation the P02
 * routes run must agree; `src/__tests__/migrations/0074-ai-message-feedback.test.ts`
 * binds them together in BOTH directions, so neither side can silently drift.
 *
 * No `server-only` import by design: this module is vocabulary, not IP, and
 * P03's client-side qualifier picker will import `FEEDBACK_QUALIFIERS`.
 */
import { z } from "zod";

/** PRD FR-1 qualifier vocabulary. Order is the DB CHECK order — the Sprint 1
 *  migration test asserts every value here appears in migrations/0074. */
export const FEEDBACK_QUALIFIERS = [
  "wrong_numbers",
  "wrong_source",
  "unhelpful",
  "too_long",
  "unsafe",
  "great",
  "other",
] as const;

export type FeedbackQualifier = (typeof FEEDBACK_QUALIFIERS)[number];

/**
 * PRD FR-2: comment hard cap. Also the migration comment's stated bound.
 *
 * Enforced in Zod only, NOT as a DB CHECK — deliberately (spec §6, final
 * paragraph). The cap is a product decision that P03's textarea and P02's Zod
 * already express; a third copy in immutable DDL would need a table rebuild to
 * change. The DB constrains what must never vary (vote domain, qualifier
 * vocabulary, uniqueness); the app layer constrains what may.
 */
export const FEEDBACK_COMMENT_MAX_CHARS = 500;

/**
 * Body of POST /api/v1/ai/messages/[id]/feedback (P02 consumes this).
 *
 * `vote` is a union of two literals rather than `z.number().int()` with a
 * refinement so that `0`, `2` and the string `"1"` are all rejected at the
 * boundary with a plain issue list, matching the
 * `apiError('validation_error', …, { details: { issues } })` shape used at
 * `src/app/api/v1/vendor-leads/route.ts`.
 */
export const upsertFeedbackBodySchema = z.object({
  vote: z.union([z.literal(1), z.literal(-1)]),
  qualifier: z.enum(FEEDBACK_QUALIFIERS).optional(),
  comment: z.string().max(FEEDBACK_COMMENT_MAX_CHARS).optional(),
});

export type UpsertFeedbackBody = z.infer<typeof upsertFeedbackBodySchema>;
