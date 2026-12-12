/**
 * EBATT-429 Sprint 6 — the REAL-DOCUMENT half of the pagination evidence.
 *
 * WHY THIS FILE EXISTS, AND WHY IT IS NOT `row-atomicity.test.ts`. That file
 * certifies the MECHANISM over a synthetic replica that imports the shared
 * styles; these cases render `IEEE485PDFReport` itself, the flagship PAID
 * deliverable. Different concerns, and Sprint 2 already paid the 300-line
 * cap-pressure tax for mixing them. The two IEEE485 cases below were RELOCATED
 * here from `row-atomicity.test.ts:206-250` rather than rewritten.
 *
 * WHAT WAS WRONG, MEASURED on the unmodified component at `e3619000`
 * (loads:surviving, then periods:surviving):
 *   8:8  20:20  21:10  25:11  40:11  60:11  120:11
 *   5:5  20:20  25:25  40:25  60:27
 * Page count was a constant 4 and NO page was blank, while @react-pdf warned
 * "Node of type VIEW can't wrap between pages and it's bigger than available
 * page height". That is CLAMPING, not the row-level dropping of Sprints 1-4: the
 * Load Details table sat inside an ancestor `<View wrap={false}>` and the
 * duty-cycle worksheet inside another, so once either outgrew its page the
 * renderer clamped the container and discarded the rest — silently, on a report
 * a customer has paid for.
 *
 * THE FIX, and the shape every future PDF surface should copy: the CONTAINER
 * WRAPS and the ROWS STAY ATOMIC. Both halves ship together or not at all —
 * `styles.tableRow` carries `minHeight: 24` + `alignItems: 'center'`, the
 * signature Sprint 4 measured as lossy on the SPLITTING path (19 of 60 rows, 3
 * blank pages), so a wrapping container over splittable rows is WORSE than the
 * clamp it replaces. That is why the blank-page assertions below are not
 * decoration: they are the detector for shipping half the fix.
 *
 * MEASURED after the fix: every count above is now n/n, no blank page at 60 or
 * 120 loads, and the page count grows 4 → 9 from 8 to 120 loads.
 *
 * ORACLE CAVEAT (SPEC §8.0.1). Text presence is a SOUND clamp detector for these
 * two sections because they are TABLE-ROW geometry. It is NOT sound for prose,
 * where a clamped section still extracts in full from outside the visible page
 * area. That is why the page-count DIFFERENTIAL is carried alongside — and why
 * no case here pins an absolute page count, which on an atomic render is a
 * tautology.
 */
// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  RENDER_TIMEOUT_MS,
  renderPageTexts,
} from './pdf-render-harness';
import {
  ieee485Document,
  loadMarker,
  periodMarker,
} from './ieee485-pdf-report-fixture';

/** Survivor count + blank-page count for a report of `loadCount` loads. */
async function renderLoads(loadCount: number): Promise<{
  surviving: number;
  pages: number;
  blankPages: number[];
}> {
  const pages = await renderPageTexts(
    ieee485Document({ loadCount, periodCount: 0 }),
  );
  const text = pages.join(' ');
  const surviving = Array.from({ length: loadCount }, (_, i) => i).filter((i) =>
    text.includes(loadMarker(i, loadCount)),
  ).length;
  const blankPages = pages
    .map((page, i) => (page.trim().length === 0 ? i + 1 : 0))
    .filter((n) => n > 0);
  return { surviving, pages: pages.length, blankPages };
}

/** Survivor count for the §4 duty-cycle worksheet at `periodCount` periods. */
async function renderPeriods(periodCount: number): Promise<number> {
  const pages = await renderPageTexts(
    ieee485Document({ loadCount: 4, periodCount }),
  );
  const text = pages.join(' ');
  return Array.from({ length: periodCount }, (_, i) => i).filter((i) =>
    text.includes(periodMarker(i)),
  ).length;
}

describe('EBATT-429 IEEE485PDFReport pagination', () => {
  it(
    'renders every load of a 20-load report — the region that was safe before the fix',
    async () => {
      const { surviving } = await renderLoads(20);
      expect(
        surviving,
        `${20 - surviving} of 20 loads were discarded at a load count measured as ` +
          'safe BEFORE the Sprint 6 container fix. This is a regression into the ' +
          'clamped region.',
      ).toBe(20);
    },
    RENDER_TIMEOUT_MS,
  );

  // WAS THE TRIPWIRE. Until Sprint 6 this case asserted `.toBe(10)` — the broken
  // behaviour, on purpose, so a measured-but-unfixed defect could not be
  // forgotten while the directory stayed green. The container fix landed and it
  // went red exactly as its own failure message predicted, so it is now flipped
  // to the fixed behaviour and renamed. 21 is the CLAMP ONSET on this geometry:
  // one load more than the largest count that used to fit.
  it(
    'renders every load of a 21-load report — the clamp onset is fixed',
    async () => {
      const { surviving } = await renderLoads(21);
      expect(
        surviving,
        `${surviving} of 21 loads survived (10 before the fix, 21 after). A drop ` +
          'back toward 10 means a `wrap={false}` has returned to an ancestor of ' +
          'the Load Details table in IEEE485PDFReport.tsx.',
      ).toBe(21);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders every load of a 60-load report with no blank page',
    async () => {
      const { surviving, blankPages } = await renderLoads(60);
      expect(
        surviving,
        `${surviving} of 60 loads survived (11 before the fix). Well past the old ` +
          'clamp point.',
      ).toBe(60);
      // The Sprint 4 regression detector. A blank page here means the container
      // was allowed to wrap while its rows stayed splittable — half the fix,
      // which is worse than the clamp. See the file header.
      expect(
        blankPages,
        `pages ${blankPages.join(', ')} rendered EMPTY. The rows have lost their ` +
          '`wrap={false}` while the container wraps — the Sprint 4 blank-page ' +
          'defect, reintroduced. Restore the row-level half; do not re-clamp the ' +
          'container.',
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );

  // SPEC §8.0.1 requires a page-count DIFFERENTIAL, never a pinned page count: a
  // clamped document renders as a constant page count no matter how much content
  // it discards (measured: 4 pages at 21, 60 AND 120 loads before the fix). Only
  // growth proves the container actually paginates rather than the loads
  // surviving by some other route.
  it(
    'grows the page count with the load count, with no blank page at 120 loads',
    async () => {
      const small = await renderLoads(8);
      const large = await renderLoads(120);

      expect(
        large.surviving,
        `${large.surviving} of 120 loads survived (11 before the fix).`,
      ).toBe(120);
      expect(
        large.pages,
        `120 loads rendered ${large.pages} pages and 8 loads rendered ` +
          `${small.pages}. Before the fix both were 4 — a constant page count ` +
          'across a 15x content increase IS the clamp signature.',
      ).toBeGreaterThan(small.pages);
      expect(
        large.blankPages,
        `pages ${large.blankPages.join(', ')} of the 120-load report rendered ` +
          'EMPTY — the Sprint 4 blank-page defect at the largest size measured.',
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );

  // NON-VACUITY for the period oracle, and it is not optional. `periodMarker`
  // reads `cumulativeCellSize`, the row's only uniquely-extractable field. The
  // fixture's previous value (`2.5 * (i + 1)`) rendered "2.50" for period 1,
  // colliding with every row's `cellSizeContribution` — a collision makes a
  // survivor count read HIGHER than the truth, so the 40-period case below would
  // pass on a document that had lost rows. A count of exactly 5 at 5 periods is
  // the cheap proof that the marker is unique. Do NOT delete this to save a
  // render.
  it(
    'counts each period exactly once — the marker does not collide',
    async () => {
      const surviving = await renderPeriods(5);
      expect(
        surviving,
        `${surviving} markers matched for 5 periods. More than 5 means ` +
          '`periodMarker` collides with another numeric field in the row and ' +
          'every period count in this file is inflated.',
      ).toBe(5);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders every period of a 40-period duty-cycle worksheet',
    async () => {
      const surviving = await renderPeriods(40);
      expect(
        surviving,
        `${surviving} of 40 periods survived (25 before the fix). The IEEE ` +
          '485-2020 Duty Cycle Worksheet is the second clamped container ' +
          '(IEEE485PDFReport.tsx, section 4); its rows are engine-derived from ' +
          'the load profile and unbounded.',
      ).toBe(40);
    },
    RENDER_TIMEOUT_MS,
  );
});
