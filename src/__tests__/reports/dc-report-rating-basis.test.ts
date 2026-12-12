/**
 * EBATT-729 Sprint 5 — the DC configuration PDF's "Capacity Rating Basis" field.
 *
 * SPEC §5 Sprint 5 cases 1–3. The field is one entry of `buildRecommendationFields`,
 * so the line budget and the derived render oracle (`expectedDcSystemStrings`) grow
 * with it automatically; these cases pin the user-visible claim, the budget arithmetic
 * and that a real `@react-pdf/renderer` render does not throw for either branch.
 *
 * The PDF is rendered client-side, so a Workers preview cannot exercise it (see
 * `.claude/rules/project-stack.md`). This render is the PDF surface's acceptance
 * evidence, stated as such in the test report.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts already sets `environment: "node"` globally — but
// kept as a statement of intent: jsdom cannot render @react-pdf documents.)
import { describe, it, expect } from 'vitest';
import {
  buildRecommendationFields,
  buildRecommendedSystemsLineBudget,
  RECOMMENDATION_CARD_TITLE_LINES,
  PRICING_DISCLAIMER_LINES,
} from '@/components/tools/DcReportRecommendationCard';
import * as pdf from '@/components/tools/DcSystemConfigReportPDF';
import { RATING_BASIS_NOT_STATED } from '@/lib/dc-systems/basis-match';
import { MAX_ATOMIC_SECTION_ROWS } from '@/lib/reports/components';
import { dcSystemDocument, makeDcSystemProps } from './dc-system-report-fixture';
import { RENDER_TIMEOUT_MS, renderText } from './pdf-render-harness';

const asOf = new Date('2026-11-14T00:00:00Z');
const STATED_BASIS = '8 h to 1.80 V per cell at 25 °C';

describe('EBATT-729 — the PDF prints each pick’s capacity rating basis', () => {
  it('puts Capacity Rating Basis fifth, after Battery Capacity, with the stated basis or the not-stated text', () => {
    const rec = {
      ...makeDcSystemProps().cheapest!,
      ratingBasis: { rateHours: 8, endCellVoltage: 1.8, refTempC: 25 },
    };

    const fields = buildRecommendationFields(rec, asOf);
    expect(fields).toHaveLength(7);
    expect(fields[3].label).toBe('Battery Capacity');
    expect(fields[4]).toEqual({ label: 'Capacity Rating Basis', value: STATED_BASIS });

    // An explicit null states none.
    expect(buildRecommendationFields({ ...rec, ratingBasis: null }, asOf)[4].value).toBe(
      RATING_BASIS_NOT_STATED,
    );
    // A payload saved before EBATT-725 has no key at all (the fixture's smallest).
    expect(buildRecommendationFields(makeDcSystemProps().smallest!, asOf)[4].value).toBe(
      RATING_BASIS_NOT_STATED,
    );
  });

  it('is the same function the PDF module re-exports', () => {
    expect(pdf.buildRecommendationFields).toBe(buildRecommendationFields);
  });

  it('raises the two-card line budget by exactly two over its pre-change value and stays atomic', () => {
    const rec = makeDcSystemProps().cheapest!;
    const budget = buildRecommendedSystemsLineBudget([{ rec }, { rec }], asOf);
    const preChangeValue =
      2 *
        (RECOMMENDATION_CARD_TITLE_LINES +
          buildRecommendationFields(rec, asOf).filter((f) => f.label !== 'Capacity Rating Basis')
            .length) +
      PRICING_DISCLAIMER_LINES;

    expect(budget).toBe(preChangeValue + 2);
    expect(budget).toBeLessThan(MAX_ATOMIC_SECTION_ROWS);
  });

  it(
    'renders the basis field for a stated basis and for the not-stated branch without throwing',
    async () => {
      const base = makeDcSystemProps();
      const stated = await renderText(dcSystemDocument(base));
      const notStated = await renderText(
        dcSystemDocument({ ...base, cheapest: { ...base.cheapest!, ratingBasis: null } }),
      );

      expect(stated).toContain('Capacity Rating Basis');
      expect(stated).toContain(STATED_BASIS);
      expect(stated).toContain(RATING_BASIS_NOT_STATED);
      expect(notStated).toContain('Capacity Rating Basis');
      expect(notStated).toContain(RATING_BASIS_NOT_STATED);
    },
    RENDER_TIMEOUT_MS,
  );
});
