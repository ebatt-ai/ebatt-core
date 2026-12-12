/**
 * Unit tests for EBATT-324 (P13) Sprint 2 — the five new DocTypes and the
 * `hasProducerForDocType` upload-only guard. Cases mirror SPEC §5.2.
 *
 * `producer-dispatch.ts` pulls in `@react-pdf/renderer` and every PDF template;
 * `pdf()` is mocked (as in producer-dispatch.test.ts) so importing the module
 * for the predicate/length assertions does not actually render anything.
 */
import { describe, it, expect, vi } from 'vitest';

vi.mock('@react-pdf/renderer', () => ({
  pdf: () => ({ toBlob: async () => new Blob([new Uint8Array([1])]) }),
  Document: () => null,
  Page: () => null,
  Text: () => null,
  View: () => null,
  StyleSheet: { create: (s: unknown) => s },
  Font: { register: () => undefined },
  Image: () => null,
  PDFDownloadLink: () => null,
  Svg: () => null,
  Line: () => null,
  G: () => null,
}));

import {
  DOC_TYPES_V2,
  DOC_TYPE_V2_LABELS,
} from '@/lib/doc-register/types';
import {
  hasProducerForDocType,
  SUPPORTED_DOC_TYPES,
} from '@/lib/packages/producer-dispatch';

const NEW_DOC_TYPES = [
  'DCSC_REPORT',
  'TECH_SCHEDULE',
  'VENDOR_CALC_IEEE485',
  'VENDOR_CALC_H2',
  'LINKING_DIAGRAM',
] as const;

describe('EBATT-324 new DocTypes + producer-dispatch guard', () => {
  it('DOC_TYPES_V2 contains all five new values', () => {
    for (const t of NEW_DOC_TYPES) {
      expect(DOC_TYPES_V2).toContain(t);
    }
  });

  it('EBATT-874 adds the upload-only LETTER_OF_INTENT type and label', () => {
    expect(DOC_TYPES_V2).toContain('LETTER_OF_INTENT');
    expect(DOC_TYPE_V2_LABELS.LETTER_OF_INTENT).toBe('Letter of Intent');
    expect(hasProducerForDocType('LETTER_OF_INTENT')).toBe(false);
  });

  it('DOC_TYPE_V2_LABELS has a non-empty label for each new value', () => {
    for (const t of NEW_DOC_TYPES) {
      expect(DOC_TYPE_V2_LABELS[t]).toBeTruthy();
      expect(DOC_TYPE_V2_LABELS[t].length).toBeGreaterThan(0);
    }
  });

  it('hasProducerForDocType is true for a DocType with a producer (IEEE485)', () => {
    expect(hasProducerForDocType('IEEE485')).toBe(true);
  });

  it('hasProducerForDocType is false for an upload-only DocType (VENDOR_CALC_IEEE485)', () => {
    expect(hasProducerForDocType('VENDOR_CALC_IEEE485')).toBe(false);
  });

  it('hasProducerForDocType is true for DCSC_REPORT (P07 producer registered in EBATT-330 Sprint 3)', () => {
    expect(hasProducerForDocType('DCSC_REPORT')).toBe(true);
  });

  it('SUPPORTED_DOC_TYPES.length is 18 (DCSC_REPORT producer added in EBATT-330 Sprint 3)', () => {
    expect(SUPPORTED_DOC_TYPES.length).toBe(18);
  });
});
