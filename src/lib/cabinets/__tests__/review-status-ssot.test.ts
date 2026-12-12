/**
 * EBATT-431 — the pin for the cabinet review-status single source of truth.
 *
 * `src/app/api/v1/projects/[id]/drawings/_shared.ts` used to hand-copy the
 * vocabulary as `z.enum(['unreviewed', 'verified', 'flagged'])`, held in place
 * by a comment (GitHub #786). It now derives from `CABINET_REVIEW_STATUSES`.
 * Case 2 is the assertion that catches that defect recurring; the rest are a
 * change-detector (case 1), well-formedness smoke (case 3), the 400 contract
 * (case 4), the CSV cast removal (case 5) and a compile-time pin (case 6).
 */
import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { data as optimalSystem } from '@/lib/3d/fixtures/optimal';
import { requestSchema } from '@/app/api/v1/projects/[id]/drawings/_shared';
import { cabinetCsvRowSchema } from '@/lib/cabinets/csv-import';
import { CABINET_REVIEW_STATUSES, type CabinetReviewStatus } from '@/lib/cabinets/types';

/** The live option list zod will enforce at request time, read through the
 *  exported requestSchema — `rack` is `.optional()` and `rackSchema` is not
 *  exported (_shared.ts), so it must be unwrapped rather than imported. */
function drawingsReviewStatusOptions(): readonly string[] {
  const rack = requestSchema.shape.rack;
  const inner = rack instanceof z.ZodOptional ? rack.unwrap() : rack;
  const field = (inner as z.ZodObject<z.ZodRawShape>).shape.reviewStatus;
  return (field as z.ZodTypeAny & { options: readonly string[] }).options;
}

/** Rack payload shaped after RACK_FIXTURE (drawings/__tests__/route.test.ts). */
function rackBody(reviewStatus: string) {
  return {
    frameName: 'RK-3T',
    frameWidthMm: 1900,
    frameHeightMm: 1600,
    frameDepthMm: 600,
    tierCount: 3,
    tierSpacingMm: 350,
    tierDeckElevationsMm: [100, 450, 800],
    tierDepthPositions: [1, 1, 1],
    perTierBatteryCounts: [8, 8, 4],
    unitsAlongLength: 8,
    batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
    rackCount: 2,
    seismicRating: 'UBC Zone 4',
    frameWeightKg: 85,
    floorLoadingKgM2: 640,
    reviewStatus,
  };
}

/** Full valid request body (PAYLOAD shape, prepare/__tests__/route.test.ts). */
function requestBody(reviewStatus: string) {
  return {
    systemData: optimalSystem,
    room: {
      roomLengthM: 10,
      roomWidthM: 6,
      cabinets: [{ rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.8 }],
      ports: [],
    },
    electrical: { systemVoltageV: 480 },
    issueDate: '2026-06-13',
    rack: rackBody(reviewStatus),
  };
}

/** Minimal valid cabinet CSV row (is_open_frame defaults to 0, so the
 *  superRefine open-frame branch is not entered). */
function csvRow(extra: Record<string, unknown> = {}) {
  return {
    name: 'CAB-1',
    category: 'telecom',
    width_mm: 600,
    height_mm: 2000,
    depth_mm: 600,
    ...extra,
  };
}

describe('EBATT-431 cabinet review-status SSOT', () => {
  // Case 1 — deliberate change-detector. Order is asserted because the constant
  // drives z.enum option order, which surfaces in zod error messages.
  it('CABINET_REVIEW_STATUSES is exactly the three values, in order', () => {
    expect([...CABINET_REVIEW_STATUSES]).toEqual(['unreviewed', 'verified', 'flagged']);
  });

  // Case 2 — THE guard. The only assertion in this file that catches #786
  // recurring: it reddens if anyone re-inlines a literal into _shared.ts while
  // the SSOT differs. Do not delete it.
  it('the drawings rackSchema enum options deep-equal the SSOT', () => {
    expect(drawingsReviewStatusOptions()).toEqual([...CABINET_REVIEW_STATUSES]);
  });

  // Case 3 — WELL-FORMEDNESS SMOKE ONLY. This is TAUTOLOGICAL with respect to
  // drift: it feeds a schema derived from CABINET_REVIEW_STATUSES with the
  // members of CABINET_REVIEW_STATUSES, so it can never detect the two
  // declarations diverging. It proves the derived schema is well-formed and
  // parses a realistic body — nothing more. Case 2 is the synchronisation
  // guard; case 1 is the change-detector. Do NOT report this as drift coverage.
  it('every SSOT member parses through requestSchema (smoke, not drift coverage)', () => {
    for (const status of CABINET_REVIEW_STATUSES) {
      const result = requestSchema.safeParse(requestBody(status));
      expect(result.success, `expected ${status} to parse`).toBe(true);
    }
  });

  // Case 4 — pins the 400 validation_error contract that J1/J2 depend on.
  it('rejects a non-member reviewStatus with an issue at rack.reviewStatus', () => {
    const result = requestSchema.safeParse(requestBody('approved'));
    expect(result.success).toBe(false);
    if (result.success) return;
    const paths = result.error.issues.map((issue) => issue.path.join('.'));
    expect(paths).toContain('rack.reviewStatus');
  });

  // Case 5 — pins the §4.4 cast removal, the one type-altering change in this
  // sprint and the place a mistake would be silent.
  it('cabinetCsvRowSchema accepts every SSOT member and defaults to unreviewed', () => {
    for (const status of CABINET_REVIEW_STATUSES) {
      const result = cabinetCsvRowSchema.safeParse(csvRow({ review_status: status }));
      expect(result.success, `expected review_status=${status} to parse`).toBe(true);
      if (result.success) expect(result.data.review_status).toBe(status);
    }

    const omitted = cabinetCsvRowSchema.safeParse(csvRow());
    expect(omitted.success).toBe(true);
    if (omitted.success) expect(omitted.data.review_status).toBe('unreviewed');
  });

  // Case 6 — compile-time pin: widening the array without updating dependent
  // narrowing is caught by tsc, not by this assertion's runtime body.
  it('CabinetReviewStatus still has exactly the three derived members', () => {
    const exhaustive: Record<CabinetReviewStatus, true> = {
      unreviewed: true,
      verified: true,
      flagged: true,
    };
    expect(Object.keys(exhaustive).sort()).toEqual([...CABINET_REVIEW_STATUSES].sort());
  });
});
