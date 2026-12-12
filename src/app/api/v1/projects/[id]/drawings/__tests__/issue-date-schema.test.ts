/**
 * EBATT-755 (DL-3, OD-4): the shared drawings requestSchema accepts the issue date only as a calendar date
 * YYYY-MM-DD that exists. Pure safeParse over the `distribution-body.test.ts` cabinet body; cases 10-12 are
 * spec §5 Sprint 1.
 */
import { describe, it, expect } from 'vitest';
import { data as optimalSystem } from '@/lib/3d/fixtures/optimal';
import { ISSUE_DATE_MESSAGE, requestSchema } from '@/app/api/v1/projects/[id]/drawings/_shared';

/** The Sprint 4 cabinet body of `distribution-body.test.ts`, without an issueDate. */
const baseBody = (): Record<string, unknown> => ({
  systemData: optimalSystem,
  room: { roomLengthM: 4, roomWidthM: 3,
    cabinets: [{ rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }], ports: [] },
  electrical: {},
});

describe('requestSchema issueDate (EBATT-755)', () => {
  it.each(['2026-11-21', '2028-02-29'])('should accept %j and keep it unchanged', (issueDate) => {
    const parsed = requestSchema.safeParse({ ...baseBody(), issueDate });
    expect(parsed.success).toBe(true);
    expect(parsed.data?.issueDate).toBe(issueDate);
  });

  it.each(['2026-11-20T19:07:14.462Z', '2026-02-30', '2026-13-01', ''])(
    'should reject %j with one issue on issueDate carrying ISSUE_DATE_MESSAGE',
    (issueDate) => {
      const parsed = requestSchema.safeParse({ ...baseBody(), issueDate });
      expect(parsed.success).toBe(false);
      const issues = parsed.error?.issues ?? [];
      expect(issues).toHaveLength(1);
      expect(issues[0].path).toEqual(['issueDate']);
      expect(issues[0].message).toBe(ISSUE_DATE_MESSAGE);
    },
  );

  it('should reject a body with no issueDate with an issue on issueDate', () => {
    const parsed = requestSchema.safeParse(baseBody());
    expect(parsed.success).toBe(false);
    expect(parsed.error?.issues.map((i) => i.path)).toContainEqual(['issueDate']);
  });
});
