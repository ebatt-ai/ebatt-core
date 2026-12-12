/**
 * EBATT-429 Sprint 5 — the ROW-LEVEL half of the pagination evidence.
 *
 * WHY THIS FILE EXISTS. `report-section-pagination.test.ts` carried a
 * NON-VACUITY guard: the default-wrap and `wrap={false}` arms of a
 * `ReportSection` had to DIFFER at at least one swept page position, or the
 * harness was not reaching the defect and its green meant nothing. As of Sprint
 * 4 (`52cdeb6c`) that guard goes RED — and it is right to. Sprint 4 root-caused
 * the drop one level BELOW the section: a repeated table row carrying
 * `minHeight` + `alignItems: 'center'` and left splittable. `ReportTable` now
 * renders every row `wrap={false}` (`src/lib/reports/components.tsx:262-289`),
 * so a section-level A/B over a `ReportTable` body can no longer produce a
 * differential — the rows survive either way.
 *
 * The obligation did not disappear; it MOVED. This file carries it at the level
 * where the defect actually lives. The guard was NOT deleted and its assertion
 * was NOT relaxed.
 *
 * WHAT THE REPLICA IS. `documentWithSplittableRowsAt` reproduces the
 * PRE-Sprint-4 shape: a wrapping `ReportSection` whose body is a table whose
 * rows are left splittable. It exists because `ReportTable` no longer offers
 * that shape, and DELIBERATELY lives here rather than as a `wrap` toggle on the
 * production component — an escape hatch on a component used by 11 documents is
 * a foot-gun a future caller can reach.
 *
 * THE REPLICA IMPORTS THE REAL STYLES, and that is load-bearing. Its rows are
 * built from `reportStyles.tableRow` / `tableRowAlt` (`src/lib/reports/styles.ts:115`,
 * `:129`), never from a hand-copied style block. If someone removes `minHeight`
 * from those styles the mechanism is gone and this guard goes RED, which is the
 * correct signal: at that point it is certifying nothing. A copied block would
 * keep passing silently.
 *
 * STATED LIMITATION — read before trusting this file. A style-importing replica
 * certifies THE MECHANISM, not `ReportTable`'s own JSX. If someone deletes
 * `wrap={false}` from `components.tsx:288`, this file does NOT go red. That gap
 * is covered separately by the real-document cases in
 * `./report-section-landscape.test.ts` (60 landed-cost line items, no blank
 * page). Do not read a green here as "ReportTable is fine".
 */
// @vitest-environment node
import { describe, it, expect } from 'vitest';
import React from 'react';
import { Document, Page, View, Text } from '@react-pdf/renderer';
import type { DocumentProps } from '@react-pdf/renderer';
import { ReportSection } from '@/lib/reports/components';
import { reportStyles } from '@/lib/reports/styles';
import type { ReportTableRow } from '@/lib/reports/types';
import {
  RENDER_TIMEOUT_MS,
  FILLER_POSITIONS,
  SIZING_ROWS,
  PARAM_COLUMNS,
  renderText,
  renderPageTexts,
  rowsPresent,
  markerRows,
} from './pdf-render-harness';

/**
 * Row count for the Sprint 7 header arm. ABOVE `MAX_ATOMIC_SECTION_ROWS` (25) on
 * purpose: below it the section is rendered atomically and never takes the
 * splitting path, which is the only path where the Sprint 4 loss mode exists.
 * Measured at this count the table spans 3-4 A4 portrait pages.
 */
const HEADER_ARM_ROWS = 40;

/**
 * The pre-Sprint-4 shape: a wrapping section over a table whose rows carry the
 * root-cause signature. `rowWrap` is assigned conditionally, not spread, so
 * "omitted" (the @react-pdf default of `true` — the BUG) and "passed as false"
 * (ATOMIC — the FIX) stay genuinely distinct.
 */
function documentWithSplittableRowsAt(
  fillerLines: number,
  rows: ReportTableRow[],
  rowWrap?: boolean,
  headerWrap?: boolean,
): React.ReactElement<DocumentProps> {
  const filler = Array.from({ length: fillerLines }, (_, i) =>
    React.createElement(Text, { key: i, style: reportStyles.text }, `Filler line ${i + 1}`),
  );
  // Sprint 7. `headerWrap` is assigned conditionally for the same reason
  // `rowWrap` is below: "omitted" is the @react-pdf default of `true` and is
  // what `ReportTable`'s header row rendered as before this sprint, so the two
  // arms must stay genuinely distinct rather than collapsing into a spread.
  const headerProps: React.ComponentProps<typeof View> = {
    style: reportStyles.tableHeaderRow,
  };
  if (headerWrap !== undefined) {
    headerProps.wrap = headerWrap;
  }
  const header = React.createElement(
    View,
    // `key` is `React.Attributes`, not a `ViewProps` member, so it goes in the
    // createElement config rather than in the typed props object above.
    { key: 'header', ...headerProps },
    PARAM_COLUMNS.map((col) =>
      React.createElement(
        Text,
        { key: col.key, style: [reportStyles.tableHeaderCell, { flex: 1 }] },
        col.header,
      ),
    ),
  );
  const body = rows.map((row, i) => {
    const rowProps: React.ComponentProps<typeof View> = {
      style: i % 2 === 1 ? reportStyles.tableRowAlt : reportStyles.tableRow,
    };
    if (rowWrap !== undefined) {
      rowProps.wrap = rowWrap;
    }
    return React.createElement(
      View,
      { key: i, ...rowProps },
      PARAM_COLUMNS.map((col) =>
        React.createElement(
          Text,
          { key: col.key, style: [reportStyles.tableCell, { flex: 1 }] },
          String(row[col.key]),
        ),
      ),
    );
  });
  return React.createElement(
    Document,
    null,
    React.createElement(
      Page,
      { size: 'A4', style: reportStyles.page },
      React.createElement(View, null, filler),
      React.createElement(ReportSection, {
        title: 'Sizing Results',
        children: React.createElement(View, { style: reportStyles.table }, [
          header,
          ...body,
        ]),
      }),
    ),
  );
}

describe('EBATT-429 row atomicity', () => {
  // THE RELOCATED GUARD (planner RULING 1). Same obligation, one level down.
  it(
    'keeps every row when rows are atomic, and differs from the splittable arm somewhere',
    async () => {
      const splittableArm: number[] = [];
      const atomicArm: number[] = [];

      for (const position of FILLER_POSITIONS) {
        const splittable = await renderText(
          documentWithSplittableRowsAt(position, SIZING_ROWS),
        );
        const atomic = await renderText(
          documentWithSplittableRowsAt(position, SIZING_ROWS, false),
        );
        splittableArm.push(rowsPresent(splittable, SIZING_ROWS));
        atomicArm.push(rowsPresent(atomic, SIZING_ROWS));
      }

      const band = FILLER_POSITIONS.map(
        (p, i) => `${p}:${splittableArm[i]}/${atomicArm[i]}`,
      ).join(' ');

      // THE FIX: atomic rows survive at every swept position.
      const atomicLosses = FILLER_POSITIONS.filter(
        (_, i) => atomicArm[i] !== SIZING_ROWS.length,
      );
      expect(
        atomicLosses,
        `atomic rows were lost at filler positions ${atomicLosses.join(', ')} ` +
          `(position:splittable/atomic — ${band})`,
      ).toEqual([]);

      // NON-VACUITY, relocated from `report-section-pagination.test.ts:106-116`.
      // The two arms must differ somewhere, or this harness is not reaching the
      // defect and its green means nothing. Do NOT delete this to get a pass and
      // do NOT relax it to `toBeGreaterThanOrEqual(0)` — see the file header.
      const differing = FILLER_POSITIONS.filter(
        (_, i) => splittableArm[i] !== atomicArm[i],
      );
      expect(
        differing.length,
        'the splittable-row and atomic-row arms were identical at every swept ' +
          `position (${band}). Either the row-level wrap prop is not reaching the ` +
          'View, or the drop band has moved outside FILLER_POSITIONS, or the ' +
          '`minHeight` that drives the mechanism has been removed from ' +
          'reportStyles.tableRow. This suite cannot certify the fix until it can ' +
          'see the defect.',
      ).toBeGreaterThan(0);
    },
    RENDER_TIMEOUT_MS,
  );

  /*
   * EBATT-429 Sprint 7 — THE HEADER ARM, AND WHAT IT IS NOT.
   *
   * This case is a NO-REGRESSION PIN. It is NOT evidence that
   * `components.tsx`'s header-row `wrap={false}` does anything.
   *
   * MEASURED, and reported as a null: a 19-position A/B sweep (FILLER_POSITIONS
   * 62..80, 40 rows, `rowWrap = false` fixed on both arms so only the header
   * varies) found the two arms IDENTICAL at every position — 2/2 column headers,
   * 40/40 rows, 0 blank pages, same page count, on BOTH the omitted-`headerWrap`
   * arm and the `headerWrap = false` arm. The Sprint 4 loss mode was not reached
   * on the header row. `FILLER_POSITIONS` was calibrated to walk a SECTION across
   * a page boundary; that it also walks a 40-row table's header across was an
   * inference, and the measurement did not bear it out.
   *
   * The prop was applied anyway, on the matched-pair invariant (a 28pt header
   * carries the same `minHeight` + `alignItems: 'center'` signature as the rows
   * and can never legitimately need to be split) — structural, not measured.
   *
   * SO: there is DELIBERATELY no non-vacuity assertion here. Adding one would be
   * red on arrival, and relaxing it to `toBeGreaterThanOrEqual(0)` is the
   * tautology SPEC §8.0 forbids. Do not "fix" its absence by adding a
   * tautological one — read this comment instead. The non-vacuity obligation for
   * this suite is carried by the ROW-level case above, which does see the defect.
   */
  it(
    'keeps every column header and every row when the header row is atomic',
    async () => {
      const rows = markerRows(HEADER_ARM_ROWS);
      const headersPresent: number[] = [];
      const rowArm: number[] = [];
      const blankArm: number[] = [];

      for (const position of FILLER_POSITIONS) {
        // Both props set as production renders them: rows atomic (Sprint 4),
        // header atomic (Sprint 7).
        const element = documentWithSplittableRowsAt(position, rows, false, false);
        const text = await renderText(element);
        const pages = await renderPageTexts(element);
        // `reportStyles.tableHeaderCell` sets `textTransform: 'uppercase'`, so
        // the extracted text carries "PARAMETER", not the source-cased header.
        // Matching the source casing here would make every arm read 0/2 and the
        // case would assert nothing — measured during Sprint 7's Phase 1.
        headersPresent.push(
          PARAM_COLUMNS.filter((col) => text.includes(col.header.toUpperCase())).length,
        );
        rowArm.push(rowsPresent(text, rows));
        blankArm.push(pages.filter((page) => page.trim().length === 0).length);
      }

      const band = FILLER_POSITIONS.map(
        (p, i) => `${p}:${headersPresent[i]}h/${rowArm[i]}r/${blankArm[i]}b`,
      ).join(' ');

      const headerLosses = FILLER_POSITIONS.filter(
        (_, i) => headersPresent[i] !== PARAM_COLUMNS.length,
      );
      expect(
        headerLosses,
        `column headers were lost at filler positions ${headerLosses.join(', ')} ` +
          `(position:headers/rows/blankPages — ${band})`,
      ).toEqual([]);

      const rowLosses = FILLER_POSITIONS.filter((_, i) => rowArm[i] !== rows.length);
      expect(
        rowLosses,
        `rows were lost at filler positions ${rowLosses.join(', ')} ` +
          `(position:headers/rows/blankPages — ${band})`,
      ).toEqual([]);

      // The supplement §8.0.1 requires alongside text presence: a blank page is
      // the Sprint 4 signature that neither a page count nor an extraction can
      // see on its own.
      const blankPages = FILLER_POSITIONS.filter((_, i) => blankArm[i] !== 0);
      expect(
        blankPages,
        `blank pages were emitted at filler positions ${blankPages.join(', ')} ` +
          `(position:headers/rows/blankPages — ${band})`,
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );

  /*
   * IEEE485PDFReport's two document-level cases were RELOCATED (Sprint 6) to
   * `./ieee485-report-pagination.test.ts`, where the container-level clamp they
   * measured is now fixed and guarded. They left because this file certifies the
   * MECHANISM over a style-importing replica and those cases render the real
   * document — and because keeping both here would breach the 300-line cap.
   */
});
