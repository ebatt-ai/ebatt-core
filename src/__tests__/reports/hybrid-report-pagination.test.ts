/**
 * EBATT-429 Sprint 7 — R-1 RESOLVED BY MEASUREMENT, and the answer is "latent".
 *
 * WHAT R-1 WAS. Sprint 6 filed `HybridSimulationReport`'s three hand-rolled
 * tables as carrying the Sprint 4 loss signature with no atomicity anywhere, and
 * deferred it unmeasured, partly on the claim that its monthly table was "12+
 * months and engine-driven". BOTH HALVES OF THAT CLAIM ARE WRONG: the table is
 * `MONTH_LABELS.map(...)` (`report-helpers.ts`), a fixed 12-entry literal, so it
 * is bounded at EXACTLY 12 and cannot grow with engine output.
 *
 * WHAT THIS FILE MEASURES. The real document, rendered through
 * `renderToBuffer` and read back with `unpdf`: page count, per-page text, all 12
 * month labels, and every input-summary and energy-balance row label.
 *
 * THE FINDING, and read it before over-reading a green. Each of the three tables
 * sits on its OWN A4 portrait page under a title and above a footer — 12 rows at
 * 22pt is ~264pt against ~742pt of content height — so none of them reaches a
 * page boundary and the Sprint 4 mode is NOT REACHABLE here. R-1 is therefore
 * LATENT, not live: no user has ever lost a month from this PDF.
 *
 * SO WHAT DOES THE GREEN PROVE? That the content is all there today, and that it
 * stays there if the page grows. It does NOT prove the `wrap={false}` props
 * added to this component in Sprint 7 do anything — those are PREVENTATIVE AND
 * UNMEASURED, applied on the same matched-pair invariant as the shared
 * `ReportTable` header. Do not cite this file as evidence for them.
 */
// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  MONTH_LABELS,
  inputSummaryRows,
  energyBalanceRows,
} from '@/lib/hybrid-calculator/report-helpers';
import {
  RENDER_TIMEOUT_MS,
  renderText,
  renderPageTexts,
} from './pdf-render-harness';
import {
  HYBRID_TOPOLOGY_ID,
  hybridFormState,
  hybridSummary,
  hybridReportDocument,
} from './hybrid-report-fixture';

/** Cover, Input Summary, Energy Balance, Monthly Breakdown. */
const EXPECTED_PAGES = 4;

describe('EBATT-429 HybridSimulationReport pagination (R-1)', () => {
  it(
    'renders every month, every input row and every energy-balance row on four populated pages',
    async () => {
      const element = hybridReportDocument();
      const text = await renderText(element);
      const pages = await renderPageTexts(element);

      const blankPages = pages
        .map((page, i) => ({ page: i + 1, empty: page.trim().length === 0 }))
        .filter((p) => p.empty)
        .map((p) => p.page);
      expect(
        blankPages,
        `blank pages at ${blankPages.join(', ')} of ${pages.length} — this is the ` +
          'Sprint 4 signature (the renderer advanced the page without drawing the rows)',
      ).toEqual([]);

      expect(
        pages.length,
        'page count changed. A NEW page is not automatically a defect, but it means ' +
          'a table now crosses a boundary, which is exactly the condition under which ' +
          "this document's row-atomicity props stop being merely preventative. " +
          'Re-measure before moving this number.',
      ).toBe(EXPECTED_PAGES);

      // Bounded at EXACTLY 12 by the `MONTH_LABELS` literal — asserted so the
      // bound itself is guarded, not just the rendering of it.
      expect(MONTH_LABELS).toHaveLength(12);
      const missingMonths = MONTH_LABELS.filter((month) => !text.includes(month));
      expect(
        missingMonths,
        `months missing from the rendered Monthly Energy Breakdown: ${missingMonths.join(', ')}`,
      ).toEqual([]);

      // EBATT-429 Sprint 8 — NON-VACUITY. `missingInputs` is an absence-only
      // assertion: if the producer ever returns `[]`, the `.filter` yields `[]`
      // and this passes over a document whose Input Summary rows vanished.
      // Pinned to a COUNT, following `MONTH_LABELS` above.
      //
      // `inputSummaryRows` is NOT a literal — it is four conditional `push`
      // blocks over `formState.topology` (`report-helpers.ts:118-154`). Read
      // this dispatch at topology 4 (the fixture's `HYBRID_TOPOLOGY_ID`): base 3
      // + Control Mode + 2 PV + 2 battery + 2 generator = 10. The count is
      // therefore a pin on the FIXTURE staying on the widest branch, exactly as
      // `report-surfaces-content.test.ts` pins its conditional builders — not a
      // claim that the producer is fixed-length.
      const inputLabels = inputSummaryRows(hybridFormState()).map((row) => row.label);
      expect(
        inputLabels,
        'the fixture left topology 4, so the input summary lost a conditional branch',
      ).toHaveLength(10);
      const missingInputs = inputLabels.filter((label) => !text.includes(label));
      expect(
        missingInputs,
        `input-summary rows missing from the render: ${missingInputs.join(', ')}`,
      ).toEqual([]);

      // EBATT-429 Sprint 8 — NON-VACUITY, and it exposes a real coverage gap.
      // `energyBalanceRows` (`report-helpers.ts:79-112`) is three unconditional
      // rows plus three conditional blocks keyed on `summary.pvOutput`,
      // `summary.batterySupplied` and `summary.generatorOutput`. Read this
      // dispatch: `hybridSummary()` sets NONE of those three, so every
      // conditional block is skipped and this leg covers 3 of a possible 10
      // labels — on a topology-4 (PV + Battery + Generator) document all three
      // gates are eligible (4 !== 1, 4 >= 3, 4 !== 3), so production renders
      // 3 + 3 PV + 1 battery + 3 generator = all ten. The pin is 3 because 3 is what the
      // fixture actually derives; widening the fixture is Sprint 9+ work (it
      // would move the rendered content and so must be re-measured against
      // EXPECTED_PAGES). Do not read this green as covering the PV, battery or
      // generator rows.
      const balanceLabels = energyBalanceRows(hybridSummary(), HYBRID_TOPOLOGY_ID).map(
        (row) => row.label,
      );
      expect(
        balanceLabels,
        'the energy-balance fixture changed shape; re-read the producer before moving this',
      ).toHaveLength(3);
      const missingBalance = balanceLabels.filter((label) => !text.includes(label));
      expect(
        missingBalance,
        `energy-balance rows missing from the render: ${missingBalance.join(', ')}`,
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );
});
