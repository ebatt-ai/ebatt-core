/**
 * EBATT-327 Sprint 3a — DOC_TYPE_TO_STAGE / stageForDocType unit tests.
 *
 * The exhaustiveness test is the regression guard: it iterates the live
 * DOC_TYPES_V2 tuple so a future DocTypeV2 addition that forgets to map a stage
 * fails here (in addition to the compile-time Record exhaustiveness check).
 */
import { describe, it, expect } from 'vitest';
import {
  DOC_TYPE_TO_STAGE,
  stageForDocType,
} from '@/lib/project-context/doc-type-stage';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';

describe('DOC_TYPE_TO_STAGE — exhaustiveness over DocTypeV2', () => {
  it('maps every DOC_TYPES_V2 member to null or an integer stage in 1..10', () => {
    for (const docType of DOC_TYPES_V2) {
      expect(Object.prototype.hasOwnProperty.call(DOC_TYPE_TO_STAGE, docType)).toBe(
        true,
      );
      const stage = DOC_TYPE_TO_STAGE[docType];
      if (stage !== null) {
        expect(Number.isInteger(stage)).toBe(true);
        expect(stage).toBeGreaterThanOrEqual(1);
        expect(stage).toBeLessThanOrEqual(10);
      }
    }
  });

  it('has no keys beyond the 27 live DocTypeV2 members', () => {
    expect(Object.keys(DOC_TYPE_TO_STAGE).sort()).toEqual([...DOC_TYPES_V2].sort());
  });
});

describe('DOC_TYPE_TO_STAGE — representative stage assignments', () => {
  it.each([
    ['IEEE485', 4],
    ['H2VENT', 4],
    ['HYBRID', 4],
    ['FLOOR', 9],
    ['FLOOR3D', 9],
    ['ELEVATION_2D', 9],
    ['SLD', 9],
    ['QUOTE_RFQ', 7],
    ['VENDOR_CLARIFICATION', 7],
    ['QUOTE_RESPONSE', 8],
    ['EXPERT_ADVICE', 6],
    ['CERT485', 10],
    ['CERT50272', 10],
    ['PO', 10],
    ['HAZMAT', 10],
  ] as const)('maps %s → stage %d', (docType, stage) => {
    expect(DOC_TYPE_TO_STAGE[docType]).toBe(stage);
  });

  it('maps CHAT_TRANSCRIPT → null (not a stage artifact)', () => {
    expect(DOC_TYPE_TO_STAGE.CHAT_TRANSCRIPT).toBeNull();
  });

  it.each([
    ['VENDOR_CALC_IEEE485', 4],
    ['VENDOR_CALC_H2', 4],
    ['TECH_SCHEDULE', 3],
    ['DCSC_REPORT', 3],
    ['LINKING_DIAGRAM', 9],
  ] as const)('maps EBATT-324 P13 type %s → stage %d', (docType, stage) => {
    expect(DOC_TYPE_TO_STAGE[docType]).toBe(stage);
  });
});

describe('stageForDocType', () => {
  it('returns the mapped stage for a known DocType', () => {
    expect(stageForDocType('FLOOR')).toBe(9);
    expect(stageForDocType('QUOTE_RFQ')).toBe(7);
  });

  it('returns null for CHAT_TRANSCRIPT', () => {
    expect(stageForDocType('CHAT_TRANSCRIPT')).toBeNull();
  });

  it('returns null for an unknown / legacy string (no stamp)', () => {
    expect(stageForDocType('SOME_LEGACY_TYPE')).toBeNull();
    expect(stageForDocType('')).toBeNull();
  });
});
