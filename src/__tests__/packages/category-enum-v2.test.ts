/**
 * EBATT-332 Sprint 2 — category vocabulary convergence on DOC_TYPES_V2.
 *
 * Proves categoryBundleSchema (the `?category=` param on GET /packages/download)
 * now validates against the single authoritative DOC_TYPES_V2 vocabulary and no
 * longer accepts any value from the retired legacy 13-item doc_type enum
 * (SPEC §8 + §5 Sprint-2 cases 1-2). This is the schema-layer half of SPEC §8.A
 * assertion #4 (category=FLOOR accepted, not a 400 validation_error); the
 * authenticated preview E2E lives in Sprint 4.
 */
import { describe, it, expect } from 'vitest';
import { categoryBundleSchema } from '@/lib/packages/schemas';

/** Valid uuid — the schema requires projectId: z.string().uuid(). */
const PROJECT_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

describe('categoryBundleSchema — DOC_TYPES_V2 convergence (EBATT-332 Sprint 2)', () => {
  // V2 values that MUST be accepted.
  it.each(['FLOOR', 'IEEE485', 'PO'])(
    'accepts DOC_TYPES_V2 value %s',
    (category) => {
      expect(
        categoryBundleSchema.safeParse({ category, projectId: PROJECT_ID }).success,
      ).toBe(true);
    },
  );

  // Legacy 13-item enum values that MUST now be rejected.
  it.each(['DRAWING', 'CALCULATION', 'OTHER'])(
    'rejects retired legacy value %s',
    (category) => {
      expect(
        categoryBundleSchema.safeParse({ category, projectId: PROJECT_ID }).success,
      ).toBe(false);
    },
  );

  it('still rejects a non-uuid projectId even with a valid category', () => {
    expect(
      categoryBundleSchema.safeParse({ category: 'FLOOR', projectId: 'not-a-uuid' }).success,
    ).toBe(false);
  });
});
