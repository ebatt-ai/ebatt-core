/**
 * EBATT-429 — render-and-read-back primitives for the shared report components.
 *
 * WHAT THIS FILE IS AND IS NOT. It holds the RENDERER-facing helpers only:
 * render a document, read its text or its page count back, and build the two
 * synthetic documents the pagination cases sweep. The IEEE 485 Calculation
 * Record fixtures and the derived-content oracle live next door in
 * `./ieee485-record-fixture`, which is why this file imports nothing from
 * `@/components/tools/IEEE485ComplianceCert`.
 *
 * HISTORY, stated as what actually happened. Sprint 2 extracted these helpers
 * out of `report-section-pagination.test.ts`. That first extraction did NOT
 * bring anything under `.claude/rules/quality-gates.md`'s 300-line cap — the
 * test file came out at 388 lines (up from 354) and the harness at 386, so both
 * breached it. The second pass split along the two seams the files were already
 * commented along: this file (render/extract primitives) vs
 * `./ieee485-record-fixture` (Calculation Record fixtures + oracle), and the
 * cases into `report-section-pagination.test.ts` (the Sprint 1 drop-band
 * defect), `report-section-threshold.test.ts` (the Sprint 2 threshold
 * derivation) and `calculation-record-content.test.ts` (the derived oracle).
 * All five files are under the cap. The split itself was a PURE MOVE — all ten
 * cases kept their names and assertions and passed 10/10 before and after. One
 * assertion was changed SEPARATELY and deliberately in the same commit (the
 * threshold case's page-count check, see the COROLLARY below); that change is a
 * review finding, not a consequence of the move.
 *
 * NOT a suite: `vitest.config.ts` sets no `include`, so vitest's default
 * `**\/*.{test,spec}.?(c|m)[jt]s?(x)` glob applies and a `*-harness.ts` file is
 * never collected. In-tree precedent:
 * `src/__tests__/atlas/review-queries-readiness.harness.ts`.
 *
 * `renderToBuffer` and `unpdf` appear ONLY under `src/__tests__/`. Neither may
 * reach a Worker surface — that is the drawings-500 (#304) shape, and
 * `npm run guard:worker` enforces it (its `walk()` skips `__tests__`).
 */
import React from 'react';
import { Document, Page, View, Text, renderToBuffer } from '@react-pdf/renderer';
import type { DocumentProps } from '@react-pdf/renderer';
import { ReportSection, ReportTable } from '@/lib/reports/components';
import { reportStyles } from '@/lib/reports/styles';
import type { ReportTableColumn, ReportTableRow } from '@/lib/reports/types';
// Relative, not "@/": the normalizer lives beside EBATT-428's Playwright
// fixture and the "@" alias maps only to `src`. Imported READ-ONLY and never
// reimplemented — one normalizer for the repo (precedent:
// src/__tests__/reports/pdf-text-predicates.test.ts:36-42). SPEC §8.A forbids
// modifying anything under e2e/.
import { normalizePdfText } from '../../../e2e/fixtures/pdf-text';

/**
 * Every render in this file is ~120 ms measured, but vitest's default
 * `testTimeout` is 5000 ms and a swept case performs dozens of renders. An
 * explicit per-test timeout keeps a slow CI box from reporting a TIMEOUT that
 * looks exactly like the defect. The global config is deliberately left alone:
 * a repo-wide 120 s default would let unrelated hangs sit for two minutes.
 */
export const RENDER_TIMEOUT_MS = 120_000;

/**
 * Swept filler-line counts. 62 and 63 are known-good edges; the drop band
 * measured on this geometry is 66-74. The whole contiguous range is swept
 * because it is cheap (38 renders, ~6 s measured, against SPEC §7's ~90 s
 * budget) and because a contiguous sweep cannot accidentally step over a band
 * that has shifted by one or two lines.
 */
export const FILLER_POSITIONS = Array.from({ length: 19 }, (_, i) => 62 + i);

export const PARAM_COLUMNS: ReportTableColumn[] = [
  { key: 'parameter', header: 'Parameter' },
  { key: 'value', header: 'Value' },
];

/** The seven Sizing Results rows, shaped as `buildSizingResultsRows` emits them. */
export const SIZING_ROWS: ReportTableRow[] = [
  { parameter: 'Required Cell Capacity', value: '180.5 Ah' },
  { parameter: 'Cells in Series', value: '60' },
  { parameter: 'String Capacity', value: '180.5 Ah' },
  { parameter: 'Energy Capacity', value: '21.7 kWh' },
  { parameter: 'Kt (h) of the largest term', value: '1.0520' },
  { parameter: 'Peak-to-Average Current Ratio', value: '2.08' },
  { parameter: 'Charger Current Rating (Load + C/10)', value: '138.1 A' },
];

/** `n` uniquely-labelled one-line rows, for the synthetic capacity cases. */
export function markerRows(n: number): ReportTableRow[] {
  return Array.from({ length: n }, (_, i) => ({
    parameter: `Row Marker ${i + 1} of ${n}`,
    value: `${i + 1}`,
  }));
}

/* ─── Render + extract ─── */

/**
 * Render a document and return its text as one normalized string.
 *
 * Throws naming the EXTRACTOR, not the document, when nothing comes back — an
 * empty extraction must never be mistaken for a clean render, because every
 * absence assertion passes trivially over "" (the `extractPdfText` precedent at
 * e2e/fixtures/pdf-text.ts:117-127).
 */
export async function renderText(
  element: React.ReactElement<DocumentProps>,
): Promise<string> {
  const buffer = await renderToBuffer(element);
  // Dynamic import is the house pattern (e2e/fixtures/pdf-text.ts:129): pdf.js
  // is loaded only by the tests that actually read a PDF back.
  const { extractText } = await import('unpdf');
  const { text } = await extractText(new Uint8Array(buffer), { mergePages: true });
  const normalized = normalizePdfText(text);
  if (normalized.length === 0) {
    throw new Error(
      'EBATT-429: unpdf extracted 0 characters from a rendered buffer of ' +
        `${buffer.byteLength} bytes. This is an EXTRACTOR failure, not evidence ` +
        'about the rendered document.',
    );
  }
  return normalized;
}

/**
 * How many pages the rendered document occupies.
 *
 * EBATT-429 Sprint 2 — THE honest detector for "does this section fit on one
 * page", and the reason it exists is a measured limitation of text presence:
 *
 *   A `wrap={false}` section that is taller than the page ALWAYS renders as
 *   exactly ONE page. @react-pdf warns ("Node of type VIEW can't wrap between
 *   pages and it's bigger than available page height") and then draws the
 *   overflow OUTSIDE the visible page area. That overflow is still in the
 *   content stream, so `unpdf` extracts it and `text.includes(...)` reports it
 *   PRESENT for content no reader can see.
 *
 * Measured on this geometry: 31 table rows extract in full when atomic, yet the
 * same 31 rows need 2 pages when allowed to wrap — so 31 does NOT fit, and a
 * text-presence derivation OVERSTATES the capacity. 25 prose bullets extract in
 * full when atomic and also need 2 pages when wrapping. Deriving a threshold
 * from text presence alone would therefore ship a constant that is too large.
 *
 * COROLLARY, and it is load-bearing for how the cases are written: because an
 * atomic render is ALWAYS exactly one page, `renderPageCount(<atomic doc>)` is
 * a constant. Measured at n = 1, 20, 25, 26, 30, 32, 40, 64 and 200 one-line
 * rows: `atomicPages` = 1 in every one. Asserting `.toBe(1)` on an atomic
 * render therefore cannot fail and proves nothing — assert page count on the
 * WRAPPING render, where the renderer was actually allowed to paginate.
 */
export async function renderPageCount(
  element: React.ReactElement<DocumentProps>,
): Promise<number> {
  const buffer = await renderToBuffer(element);
  const { extractText } = await import('unpdf');
  const { totalPages } = await extractText(new Uint8Array(buffer), { mergePages: false });
  return totalPages;
}

/**
 * The normalized text of EACH page, in order.
 *
 * EBATT-429 Sprint 4 — the detector for the failure mode that neither
 * `renderText` nor `renderPageCount` can see on its own: a BLANK page. A
 * splittable table row carrying `minHeight` + `alignItems` makes @react-pdf
 * advance the page without drawing the rows, so the document has the right
 * PAGE COUNT and the surviving text extracts cleanly — while the rows that
 * should have been on the skipped pages are gone entirely. Measured before the
 * fix: a 60-row landscape table rendered 4 pages of which pages 2-4 were empty.
 * An empty entry here is that defect, named.
 */
export async function renderPageTexts(
  element: React.ReactElement<DocumentProps>,
): Promise<string[]> {
  const buffer = await renderToBuffer(element);
  const { extractText } = await import('unpdf');
  const { text } = await extractText(new Uint8Array(buffer), { mergePages: false });
  return (text as unknown as string[]).map((page) => normalizePdfText(String(page)));
}

/**
 * A page carrying `fillerLines` of text, then one `ReportSection` holding a
 * table. Varying `fillerLines` walks the section down the page, which is the
 * only way to reach the positions where the body is dropped.
 *
 * ORIENTATION (EBATT-429 Sprint 4). Omitted, the page is A4 PORTRAIT — which is
 * the geometry `MAX_ATOMIC_SECTION_ROWS` was derived against, and every call
 * predating Sprint 4 relies on that. The parameter is OPTIONAL and LAST so those
 * calls keep byte-identical behaviour, and the prop is spread conditionally for
 * the same reason `wrap` is assigned conditionally above: "omitted" and "passed"
 * must stay genuinely distinct. Pass `'landscape'` to measure the geometry that
 * `LogisticsReportPDF` and `QuoteComparisonReport` actually render at, whose
 * one-page row capacity is materially smaller (see
 * `MAX_ATOMIC_SECTION_ROWS_LANDSCAPE`).
 */
export function documentWithSectionAt(
  fillerLines: number,
  rows: ReportTableRow[],
  wrap?: boolean,
  orientation?: 'landscape',
): React.ReactElement<DocumentProps> {
  const filler = Array.from({ length: fillerLines }, (_, i) =>
    React.createElement(Text, { key: i, style: reportStyles.text }, `Filler line ${i + 1}`),
  );
  // `ReportSectionProps` is deliberately unexported (SPEC §4), so the props are
  // typed off the component itself. `wrap` is assigned conditionally rather than
  // spread so that "omitted" and "passed" stay genuinely distinct — that
  // distinction is the whole subject of the default-invariance case below.
  const sectionProps: React.ComponentProps<typeof ReportSection> = {
    title: 'Sizing Results',
    children: React.createElement(ReportTable, { columns: PARAM_COLUMNS, rows }),
  };
  if (wrap !== undefined) {
    sectionProps.wrap = wrap;
  }
  return React.createElement(
    Document,
    null,
    React.createElement(
      Page,
      { size: 'A4', style: reportStyles.page, ...(orientation ? { orientation } : {}) },
      React.createElement(View, null, filler),
      React.createElement(ReportSection, sectionProps),
    ),
  );
}

/**
 * EBATT-429 Sprint 2 — the PROSE counterpart of `documentWithSectionAt`.
 *
 * Deliberately has NO orientation parameter: no prose section in scope renders
 * on a landscape page, and an unused parameter is an untested one.
 *
 * `MAX_ATOMIC_SECTION_ROWS` is derived in units of `<ReportTable>` rows, which
 * render as one line each. This builds a section of the same ITEM COUNT out of
 * wrapping prose bullets, so a test can measure whether the row-count rule
 * transfers to a section like `IEEE485ComplianceCert`'s Method.
 *
 * MARKUP FIDELITY MATTERS AND WAS MEASURED. The bullets are nested
 * `<View flexDirection:'row'>` wrappers holding a bullet glyph and a `flex: 1`
 * body — the shape of `certStyles.methodItem` / `methodBullet` / `methodText`,
 * which is also the shape of a `ReportTable` row. Rendering the bullets as bare
 * `<Text>` children instead gives a materially different answer (measured:
 * 100/100 items survive rather than clamping), because @react-pdf can break a
 * standalone text node where it cannot break a row of nested Views. A prose
 * model that does not reproduce the real nesting measures the wrong document.
 * Styles are inlined rather than imported because `certStyles` is private to the
 * component, exactly as `ReportSectionProps` is.
 */
export function documentWithProseSectionAt(
  fillerLines: number,
  items: string[],
  wrap?: boolean,
): React.ReactElement<DocumentProps> {
  const filler = Array.from({ length: fillerLines }, (_, i) =>
    React.createElement(Text, { key: i, style: reportStyles.text }, `Filler line ${i + 1}`),
  );
  const bullets = items.map((item, i) =>
    React.createElement(
      View,
      { key: i, style: { flexDirection: 'row' as const, marginBottom: 4 } },
      React.createElement(Text, { style: { fontSize: 10, marginRight: 6, width: 14 } }, '•'),
      React.createElement(
        Text,
        { style: { fontSize: 9, flex: 1, lineHeight: 1.4 } },
        item,
      ),
    ),
  );
  const sectionProps: React.ComponentProps<typeof ReportSection> = {
    title: 'Method',
    children: bullets,
  };
  if (wrap !== undefined) {
    sectionProps.wrap = wrap;
  }
  return React.createElement(
    Document,
    null,
    React.createElement(
      Page,
      { size: 'A4', style: reportStyles.page },
      React.createElement(View, null, filler),
      React.createElement(ReportSection, sectionProps),
    ),
  );
}

/** How many of `rows` survived into the rendered text. */
export function rowsPresent(text: string, rows: ReportTableRow[]): number {
  return rows.filter((row) => text.includes(String(row.parameter))).length;
}
