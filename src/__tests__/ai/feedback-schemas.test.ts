/**
 * EBATT-471 Sprint 4: Zod boundary tests for the assistant-feedback vocabulary
 * and request body (spec §5 Sprint 4 cases 4-8).
 *
 * These assert the accept/reject boundary of `upsertFeedbackBodySchema` — the
 * validation P02's route runs before it touches D1 — and pin the qualifier
 * vocabulary against a literal so a silent edit fails here as well as in
 * Sprint 1's migration test.
 */
import { describe, it, expect } from 'vitest';
import {
  FEEDBACK_QUALIFIERS,
  FEEDBACK_COMMENT_MAX_CHARS,
  upsertFeedbackBodySchema,
} from '@/lib/ai/feedback-schemas';

describe('upsertFeedbackBodySchema', () => {
  // Case 4 — the two shapes P03's widget actually sends.
  it('accepts a bare up-vote', () => {
    expect(upsertFeedbackBodySchema.safeParse({ vote: 1 }).success).toBe(true);
  });

  it('accepts a down-vote with qualifier and comment', () => {
    const parsed = upsertFeedbackBodySchema.safeParse({
      vote: -1, qualifier: 'unsafe', comment: 'x',
    });
    expect(parsed.success).toBe(true);
  });

  // Case 5 — the vote domain is exactly {1, -1}, and `vote` is required.
  it.each([
    ['zero', { vote: 0 }],
    ['out of domain', { vote: 2 }],
    ['string-typed', { vote: '1' }],
    ['missing vote', {}],
  ])('rejects %s', (_label, body) => {
    expect(upsertFeedbackBodySchema.safeParse(body).success).toBe(false);
  });

  // Case 6 — qualifier is optional but closed.
  it('rejects a qualifier outside the vocabulary', () => {
    expect(
      upsertFeedbackBodySchema.safeParse({ vote: 1, qualifier: 'bogus' }).success,
    ).toBe(false);
  });

  it('accepts an absent qualifier', () => {
    const parsed = upsertFeedbackBodySchema.safeParse({ vote: 1 });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.qualifier).toBeUndefined();
  });

  // Case 7 — comment cap, asserted on BOTH sides of the boundary.
  it(`accepts a comment of exactly ${FEEDBACK_COMMENT_MAX_CHARS} characters`, () => {
    const comment = 'x'.repeat(FEEDBACK_COMMENT_MAX_CHARS);
    expect(upsertFeedbackBodySchema.safeParse({ vote: 1, comment }).success).toBe(true);
  });

  it(`rejects a comment of ${FEEDBACK_COMMENT_MAX_CHARS + 1} characters`, () => {
    const comment = 'x'.repeat(FEEDBACK_COMMENT_MAX_CHARS + 1);
    expect(upsertFeedbackBodySchema.safeParse({ vote: 1, comment }).success).toBe(false);
  });
});

describe('FEEDBACK_QUALIFIERS', () => {
  // Case 8 — the vocabulary is pinned to a literal, in DB CHECK order.
  it('is the PRD FR-1 seven-entry vocabulary in DB CHECK order', () => {
    expect(FEEDBACK_QUALIFIERS).toEqual([
      'wrong_numbers',
      'wrong_source',
      'unhelpful',
      'too_long',
      'unsafe',
      'great',
      'other',
    ]);
  });

  it('caps comments at 500 characters', () => {
    expect(FEEDBACK_COMMENT_MAX_CHARS).toBe(500);
  });
});
