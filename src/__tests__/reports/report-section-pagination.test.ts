/**
 * EBATT-429 — rendered-level PDF coverage for the `ReportSection` DROP DEFECT.
 *
 * WHY THIS FILE EXISTS. `ReportSection` used to render `<View style={section}>`
 * with no `wrap`, so `@react-pdf/renderer` applied its default `wrap={true}`. In
 * a measured band of page positions that silently DROPS the section body: the
 * heading renders at the foot of the page and the rows appear on neither page.
 * `src/__tests__/compliance-cert-ieee485.test.ts` passes 50/50 over the same
 * document because it asserts on `buildSizingResultsRows()` OUTPUT — an array —
 * and never on a rendered page. Of 749 test files, zero rendered a PDF and read
 * it back, which is exactly how this survived across 9 surfaces.
 *
 * WHAT MADE IT FALSIFIABLE, AND WHERE THAT GUARD LIVES NOW. The drop-band case
 * used to render the SAME section twice — once with today's default wrap, once
 * with `wrap={false}` — and assert the two arms DIFFER at at least one swept
 * position. Before the `wrap` prop existed the arms were byte-identical (the
 * prop was destructured nowhere, so React dropped it), so this file was observed
 * RED against unmodified `components.tsx` and GREEN after. A green harness that
 * was never seen red proves only that the renderer runs.
 *
 * EBATT-429 Sprint 5: that non-vacuity assertion was RELOCATED — not deleted and
 * not relaxed — to `./row-atomicity.test.ts`. Sprint 4 (`52cdeb6c`) fixed the
 * drop at the ROW level, so a section-level A/B over a `ReportTable` body can no
 * longer produce a differential and the guard went red for a reason that is not
 * a regression. The new home runs the same A/B one level down. See the comment
 * at the foot of the drop-band case below.
 *
 * WHY THE BAND IS SWEPT, NOT PINNED. The drop positions are a property of the
 * current layout (filler line height x page height), not of the markup. The
 * operator measured 46-52 on their own harness; this one reconstructs the
 * geometry and measures 66-74. So the sweep asserts a measured DIFFERENTIAL over
 * a range, never "position 66 must drop" — pinning a required failure would make
 * a renderer upgrade read as a regression.
 *
 * WHY NOT A BLANKET `wrap={false}`. It converts a positional drop into
 * unconditional TRUNCATION: `@react-pdf` clamps a non-wrapping section to one
 * page and discards the overflow (operator-measured: 200 rows -> 32 visible).
 * That is why Sprint 2 makes the choice CONDITIONAL on row count
 * (`sectionWrap`).
 *
 * WHERE THE REST LIVES. This file holds the Sprint 1 drop-band cases only. The
 * Sprint 2 derivation of `MAX_ATOMIC_SECTION_ROWS`, the polarity pin and the
 * prose counter-case are in `./report-section-threshold.test.ts`; the derived
 * oracle for the paid Calculation Record is in
 * `./calculation-record-content.test.ts`. Render/extract helpers are in
 * `./pdf-render-harness`, IEEE 485 fixtures in `./ieee485-record-fixture`.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts already sets `environment: "node"` globally —
// but kept as a statement of intent: jsdom cannot render @react-pdf documents.)
import { describe, it, expect } from 'vitest';
import { CALCULATION_RECORD_TITLE } from '@/lib/reports/calculation-record-naming';
import type { ReportTableRow } from '@/lib/reports/types';
import {
  RENDER_TIMEOUT_MS,
  FILLER_POSITIONS,
  SIZING_ROWS,
  renderText,
  documentWithSectionAt,
  rowsPresent,
} from './pdf-render-harness';
import { calculationRecord } from './ieee485-record-fixture';

describe('EBATT-429 ReportSection pagination', () => {
  // LIVENESS FIRST (SPEC §5 Sprint 1 case 3). The default-invariance case below
  // asserts `expect(explicit).toBe(omitted)`, which passes trivially over "".
  // Nothing in this file may be trusted until the pipeline is shown to produce
  // text at all.
  it(
    'extracts non-empty text carrying the record title from a real rendered document',
    async () => {
      const text = await renderText(calculationRecord());
      expect(text.length).toBeGreaterThan(200);
      expect(text).toContain(CALCULATION_RECORD_TITLE);
    },
    RENDER_TIMEOUT_MS,
  );

  // SPEC §5 Sprint 1 case 1 — the defect itself, RED before the `wrap` prop.
  it(
    'renders every Sizing Results row at every swept page position when the section is atomic',
    async () => {
      const defaultArm: number[] = [];
      const atomicArm: number[] = [];

      for (const position of FILLER_POSITIONS) {
        const withDefault = await renderText(
          documentWithSectionAt(position, SIZING_ROWS),
        );
        const withAtomic = await renderText(
          documentWithSectionAt(position, SIZING_ROWS, false),
        );
        defaultArm.push(rowsPresent(withDefault, SIZING_ROWS));
        atomicArm.push(rowsPresent(withAtomic, SIZING_ROWS));
      }

      const band = FILLER_POSITIONS.map(
        (p, i) => `${p}:${defaultArm[i]}/${atomicArm[i]}`,
      ).join(' ');

      // THE FIX: an atomic section keeps all seven rows at every position.
      const atomicLosses = FILLER_POSITIONS.filter(
        (_, i) => atomicArm[i] !== SIZING_ROWS.length,
      );
      expect(
        atomicLosses,
        `wrap={false} lost rows at filler positions ${atomicLosses.join(', ')} ` +
          `(position:default/atomic — ${band})`,
      ).toEqual([]);

      // NON-VACUITY — RELOCATED, NOT DELETED (EBATT-429 Sprint 5).
      //
      // This case used to assert here that the default-wrap and `wrap={false}`
      // arms DIFFER at at least one swept position, on the grounds that a
      // harness which cannot see the defect proves nothing by being green. That
      // assertion is still exactly the property this suite needs — but as of
      // Sprint 4 (`52cdeb6c`) it can no longer be satisfied AT THE SECTION
      // LEVEL, and the reason is that the bug was fixed one level below.
      //
      // Sprint 4 root-caused the drop to a repeated table row carrying
      // `minHeight` + `alignItems: 'center'` and left splittable. `ReportTable`
      // now renders every row `wrap={false}`
      // (`src/lib/reports/components.tsx:262-289`), so the rows survive whether
      // or not the enclosing SECTION wraps — measured here as 7/7 at all 19
      // swept positions in both arms. The differential did not vanish; it moved.
      //
      // The obligation therefore moved with it, to
      // `./row-atomicity.test.ts`, which runs the same A/B one level down
      // over a splittable-row replica built from the REAL `reportStyles`. It
      // measures the same 66-74 band this file originally found
      // (`66:0/7 67:1/7 68:2/7 69:2/7 70:3/7 71:4/7 73:6/7 74:6/7`).
      //
      // Do NOT "restore" a non-vacuity assertion here — on the current
      // components it can only be satisfied by re-breaking `ReportTable`. The
      // FIX leg above is still a live regression pin and stays.
      expect(band, 'the swept band must be recorded for a reader').toContain(':');
    },
    RENDER_TIMEOUT_MS,
  );

  // SPEC §5 Sprint 1 case 2 — the guard against "simplifying" the fix into a
  // blanket wrap={false}. THIS CASE asserts on ROW PRESENCE rather than page
  // count, which is the right question for it: the harm it guards against is
  // rows being discarded, and a clamped section reports one page either way.
  // Page count is depended on elsewhere — `report-section-threshold.test.ts`
  // derives the threshold from unpdf's `totalPages` via `renderPageCount()`.
  it(
    'renders all 200 rows of a section far longer than one page under default wrap',
    async () => {
      const longRows: ReportTableRow[] = Array.from({ length: 200 }, (_, i) => ({
        parameter: `Long Row Marker ${i + 1} of 200`,
        value: `${i + 1}`,
      }));
      const text = await renderText(documentWithSectionAt(0, longRows));
      const missing = longRows.filter((row) => !text.includes(String(row.parameter)));
      expect(
        missing.length,
        `${missing.length} of 200 rows were discarded. A section longer than one ` +
          'page must WRAP across pages; @react-pdf clamps a non-wrapping section ' +
          'to a single page and silently drops the overflow.',
      ).toBe(0);
    },
    RENDER_TIMEOUT_MS,
  );

  // SPEC §5 Sprint 1 case 4 — the 36-call-site / 9-surface safety property.
  // Adding the prop must not change what any existing caller renders.
  it(
    'renders identically whether wrap is omitted or passed as true',
    async () => {
      const omitted = await renderText(documentWithSectionAt(20, SIZING_ROWS));
      const explicit = await renderText(documentWithSectionAt(20, SIZING_ROWS, true));
      expect(explicit).toBe(omitted);
    },
    RENDER_TIMEOUT_MS,
  );
});
