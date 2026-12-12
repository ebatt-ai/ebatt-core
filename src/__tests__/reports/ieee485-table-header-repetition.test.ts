/**
 * EBATT-440 Sprint 1 — do the two wide tables label their CONTINUATION pages?
 *
 * THE DEFECT, as inherited. `IEEE485PDFReport`'s Load Details table (six
 * columns) and Duty Cycle Worksheet (eight columns) render their column-header
 * row once, at the top of the table. EBATT-429 Sprint 6 made both containers
 * wrap so long tables paginate instead of clamping — the right fix — but a
 * wrapping container carries its header onto page 1 only. Page 2 of a 60-load
 * report therefore opens on six columns of bare numbers, on a document sold to
 * justify a procurement decision.
 *
 * BOTH ARMS ARE ASSERTED, and the negative arm is the point. `fixed` on a
 * `<View>` nested inside a wrapping parent had UNMEASURED semantics in this repo
 * — the EBATT-429 Sprint 6 builder explicitly declined to guess them. The
 * plausible wrong outcome is not "nothing happens", it is "the header repeats on
 * EVERY page of the document", stamping a Load Details header onto pages that
 * carry no load rows at all. A positive-arm-only guard would call that a pass.
 *
 * MEASURED, against the UNMODIFIED component at `fbd26cef` (RED-before), as
 * {pages, withRows, withHeader, rowsButNoHeader, headerButNoRows}:
 *   60 loads   → {6, 3, 1, 2, 0}   two row-bearing pages opened unlabelled
 *   40 periods → {6, 2, 1, 1, 0}   one row-bearing page opened unlabelled
 * and after adding `fixed` at the two header rows (GREEN-after):
 *   60 loads   → {6, 3, 3, 0, 0}
 *   40 periods → {6, 2, 2, 0, 0}
 *   0 periods  → 4 pages, the worksheet header on 0 of them
 * So `fixed` on a `<View>` nested inside a wrapping parent repeats the element
 * across THAT PARENT'S page span and does not leak document-wide — outcome A of
 * the three the spec allowed for. Page count did not move (6 → 6 on both
 * renders), so the repeated ~24pt row did not cost a page. Measuring this before
 * touching the component is the entire reason the file was written first.
 *
 * NO CASE PINS AN ABSOLUTE PAGE NUMBER. `pdf-render-harness.ts:139-144` records
 * why: page counts move with geometry, and an absolute expectation reddens on
 * any unrelated layout change. Every assertion here is a per-page CORRESPONDENCE
 * between "this page has rows" and "this page has the header".
 */
// @vitest-environment node
import { describe, it, expect, beforeAll } from 'vitest';
import { RENDER_TIMEOUT_MS, renderPageTexts } from './pdf-render-harness';
import {
  ieee485Document,
  loadMarker,
  periodMarker,
} from './ieee485-pdf-report-fixture';

/**
 * Column-header needles that appear ONLY in the header row of each table.
 * Verified unique: `grep -c` returns 1 for each in
 * `src/components/tools/IEEE485PDFReport.tsx` (`:460` and `:711`), and each sits
 * inside a single `<Text>`, so `normalizePdfText`'s whitespace collapse cannot
 * split it in a way a substring check would miss.
 *
 * EBATT-437 Sprint 4 renamed the duty-cycle column `Contrib (Ah)` ->
 * `Section term (Ah)` to name the governing section. The needle MUST track that
 * rename: a needle matching zero pages makes both arms below pass VACUOUSLY
 * (`pagesWithHeader: 0` with no page ever satisfying `hasRows && hasHeader`),
 * which is how the stale value reddened only the correspondence case. Re-verify
 * `grep -c` on the component whenever a caption moves.
 */
const LOAD_HEADER_NEEDLE = 'Start (min)';
const DUTY_HEADER_NEEDLE = 'Section term (Ah)';

/** 60 loads is the size EBATT-429 Sprint 4 measured the row loss at. */
const LOAD_COUNT = 60;
/**
 * 40 periods is the size EBATT-429 Sprint 6 measured the duty-cycle clamp at
 * (25 of 40 survived). Measured here: it paginates the worksheet across 3 pages,
 * so the positive arm below is non-vacuous at this number.
 */
const PERIOD_COUNT = 40;

interface PageArm {
  hasRows: boolean;
  hasHeader: boolean;
}

/**
 * Both arms, per page: a page carrying table rows must carry the header, and a
 * page carrying none must NOT — a `fixed` that leaks onto row-less pages is the
 * failure mode the EBATT-429 Sprint 6 builder refused to guess at.
 */
function headerArms(
  pages: string[],
  needle: string,
  rowMarkers: string[],
): PageArm[] {
  return pages.map((page) => ({
    hasRows: rowMarkers.some((m) => page.includes(m)),
    hasHeader: page.includes(needle),
  }));
}

interface ArmCounts {
  pages: number;
  pagesWithRows: number;
  pagesWithHeader: number;
  pagesWithRowsButNoHeader: number;
  pagesWithHeaderButNoRows: number;
}

/**
 * Counts, not adjectives. Every failure message below carries these so a RED
 * observation is evidence rather than a claim (spec §8, EBATT-436 precedent).
 */
function countArms(arms: PageArm[]): ArmCounts {
  return {
    pages: arms.length,
    pagesWithRows: arms.filter((a) => a.hasRows).length,
    pagesWithHeader: arms.filter((a) => a.hasHeader).length,
    pagesWithRowsButNoHeader: arms.filter((a) => a.hasRows && !a.hasHeader)
      .length,
    pagesWithHeaderButNoRows: arms.filter((a) => !a.hasRows && a.hasHeader)
      .length,
  };
}

const loadMarkers = Array.from({ length: LOAD_COUNT }, (_, i) =>
  loadMarker(i, LOAD_COUNT),
);
const periodMarkers = Array.from({ length: PERIOD_COUNT }, (_, i) =>
  periodMarker(i),
);

describe('EBATT-440 Sprint 1 — Load Details column headers', () => {
  let pages: string[];
  let counts: ArmCounts;

  beforeAll(async () => {
    pages = await renderPageTexts(
      ieee485Document({ loadCount: LOAD_COUNT, periodCount: 0 }),
    );
    counts = countArms(headerArms(pages, LOAD_HEADER_NEEDLE, loadMarkers));
  }, RENDER_TIMEOUT_MS);

  it('renders multiple pages and labels the first one (non-vacuity anchor)', () => {
    // Guards every assertion below against a single-page or empty extraction —
    // both arms pass trivially over one page or zero pages.
    expect(
      pages.length,
      `${LOAD_COUNT} loads rendered ${pages.length} page(s); the continuation-page ` +
        'arms below cannot mean anything on a single-page report.',
    ).toBeGreaterThan(1);
    expect(
      pages[0].includes(LOAD_HEADER_NEEDLE),
      `page 1 does not contain "${LOAD_HEADER_NEEDLE}", so the needle is not the ` +
        'oracle this file assumes it is.',
    ).toBe(true);
    expect(
      counts.pagesWithRows,
      `no page carried a load marker; loadMarker()/markerLoads() disagree. ${JSON.stringify(counts)}`,
    ).toBeGreaterThan(1);
  });

  it('puts the column headers on every page that carries load rows', () => {
    expect(
      counts.pagesWithRowsButNoHeader,
      'Load Details continuation page(s) opened on unlabelled columns. ' +
        `${JSON.stringify(counts)} — see IEEE485PDFReport.tsx, the Load Details header row.`,
    ).toBe(0);
  });

  it('puts the column headers on no page that lacks load rows', () => {
    // The "wrong `fixed`" detector: a header stamped onto a page with no rows.
    expect(
      counts.pagesWithHeaderButNoRows,
      'Load Details header leaked onto page(s) carrying no load rows. ' +
        `${JSON.stringify(counts)}`,
    ).toBe(0);
  });
});

describe('EBATT-440 Sprint 1 — Duty Cycle Worksheet column headers', () => {
  let counts: ArmCounts;

  beforeAll(async () => {
    const pages = await renderPageTexts(
      ieee485Document({ loadCount: 4, periodCount: PERIOD_COUNT }),
    );
    counts = countArms(headerArms(pages, DUTY_HEADER_NEEDLE, periodMarkers));
  }, RENDER_TIMEOUT_MS);

  it('paginates the worksheet across more than one page (non-vacuity anchor)', () => {
    // If a PERIOD_COUNT-period worksheet fits on one page there is no
    // continuation page to label and the positive arm below is vacuous.
    expect(
      counts.pagesWithRows,
      `${PERIOD_COUNT} periods put rows on ${counts.pagesWithRows} page(s); raise ` +
        `PERIOD_COUNT until the worksheet paginates. ${JSON.stringify(counts)}`,
    ).toBeGreaterThan(1);
  });

  it('puts the column headers on every page that carries period rows', () => {
    expect(
      counts.pagesWithRowsButNoHeader,
      'Duty Cycle Worksheet continuation page(s) opened on unlabelled columns. ' +
        `${JSON.stringify(counts)} — see IEEE485PDFReport.tsx, the worksheet header row.`,
    ).toBe(0);
  });

  it('puts the column headers on no page that lacks period rows', () => {
    expect(
      counts.pagesWithHeaderButNoRows,
      'Duty Cycle Worksheet header leaked onto page(s) carrying no period rows. ' +
        `${JSON.stringify(counts)}`,
    ).toBe(0);
  });
});

describe('EBATT-440 Sprint 1 — no document-wide header leak', () => {
  it(
    'renders the worksheet header on no page when there are no periods',
    async () => {
      // `periodCount: 0` leaves `ieee485Result` null, so the whole worksheet
      // section is skipped by its own guard. A `fixed` with document-wide scope
      // would still be invisible here (the element never renders) — this case
      // catches the narrower regression of the header escaping its section.
      const pages = await renderPageTexts(
        ieee485Document({ loadCount: 4, periodCount: 0 }),
      );
      const leaking = pages.filter((p) => p.includes(DUTY_HEADER_NEEDLE)).length;
      expect(
        leaking,
        `the Duty Cycle Worksheet header appeared on ${leaking} of ${pages.length} ` +
          'page(s) of a report that renders no worksheet at all.',
      ).toBe(0);
    },
    RENDER_TIMEOUT_MS,
  );
});
