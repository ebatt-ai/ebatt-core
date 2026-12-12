/**
 * EBATT-719 Sprint 5 (spec §4.4): the catalogue review notes. The rack sentence is pinned
 * character for character against the pre-change composer text (em dash, trailing period);
 * the battery sentence comes from review-caveat.ts and is asserted, never re-spelled.
 */
import { describe, it, expect } from 'vitest';
import { catalogueReviewNotes } from '../review-notes';
import type { RackDrawingInputs } from '../project-rack';
import type { BatteryReviewState } from '../../batteries/review-caveat';

const RACK_UNREVIEWED =
  'Rack catalog data review status: unreviewed — verify against manufacturer datasheet before construction.';
const BATTERY_UNREVIEWED =
  'Battery data review status: unreviewed - verify against the manufacturer datasheet';
const BATTERY_FLAGGED = 'Battery data review status: flagged - verify against the manufacturer datasheet';

const rack = (reviewStatus: RackDrawingInputs['reviewStatus']): RackDrawingInputs =>
  ({ reviewStatus }) as RackDrawingInputs;

describe('catalogueReviewNotes', () => {
  it('should return the battery caveat alone for an unreviewed battery with no rack', () => {
    expect(catalogueReviewNotes(undefined, 'unreviewed')).toEqual([BATTERY_UNREVIEWED]);
    expect(BATTERY_UNREVIEWED).toBe(
      'Battery data review status: unreviewed - verify against the manufacturer datasheet',
    );
  });

  it("should print 'not available' for an unreadable status and 'flagged' for a flagged one", () => {
    expect(catalogueReviewNotes(undefined, 'unavailable')).toEqual([
      'Battery data review status: not available - verify against the manufacturer datasheet',
    ]);
    expect(catalogueReviewNotes(undefined, 'flagged')).toEqual([BATTERY_FLAGGED]);
  });

  it('should return the rack sentence verbatim, and only it, for an unreviewed rack', () => {
    const notes = catalogueReviewNotes(rack('unreviewed'), undefined);
    expect(notes).toEqual([RACK_UNREVIEWED]);
    expect(notes[0]).toHaveLength(104);
    expect(notes[0].endsWith('datasheet before construction.')).toBe(true);
  });

  it('should put the rack sentence before the battery caveat', () => {
    expect(catalogueReviewNotes(rack('unreviewed'), 'flagged')).toEqual([RACK_UNREVIEWED, BATTERY_FLAGGED]);
  });

  it('should emit nothing from a side that is verified', () => {
    expect(catalogueReviewNotes(rack('verified'), 'unreviewed')).toEqual([BATTERY_UNREVIEWED]);
    expect(catalogueReviewNotes(rack('unreviewed'), 'verified')).toEqual([RACK_UNREVIEWED]);
  });

  it('should return an empty array when nothing is unreviewed, and a fresh array per call', () => {
    expect(catalogueReviewNotes(undefined, undefined)).toEqual([]);
    expect(catalogueReviewNotes(undefined, null as unknown as BatteryReviewState)).toEqual([]);
    expect(catalogueReviewNotes(undefined, 'verified')).toEqual([]);
    const a = catalogueReviewNotes(rack('unreviewed'), 'unreviewed');
    const b = catalogueReviewNotes(rack('unreviewed'), 'unreviewed');
    expect(a).toEqual(b);
    expect(a).not.toBe(b);
  });
});
