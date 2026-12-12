/**
 * EBATT-429 Sprint 4 — the LANDSCAPE row threshold, and the first landscape
 * surface converted to use it.
 *
 * WHY THIS FILE EXISTS, and it is the finding that shaped the sprint.
 * `MAX_ATOMIC_SECTION_ROWS = 25` was derived against an A4 PORTRAIT page —
 * `documentWithSectionAt` builds `size: 'A4'` with no `orientation` — and all
 * four surfaces converted in Sprints 1-3 are portrait, so nothing defective has
 * shipped. But `LogisticsReportPDF` and `QuoteComparisonReport` render on
 * `<Page orientation="landscape">`, where A4 is 595.28pt tall rather than
 * 841.89pt. Applying the portrait constant there would mark an 18-25 row section
 * "fits on one page", render it `wrap={false}`, and let @react-pdf CLAMP it —
 * trading the positional drop for the silent truncation of SPEC §8.0.1. T15
 * measures exactly that, so the finding is a falsifiable assertion rather than
 * an argument in a comment.
 *
 * DETECTOR CHOICE is inherited from `./report-section-threshold.test.ts` and is
 * load-bearing: the capacity is derived from PAGE COUNT of the WRAPPING render,
 * never from text presence of the atomic one. A clamped atomic section is ONE
 * page by definition and its off-sheet overflow still extracts, so text presence
 * answers "is this string in the file", not "can a reader see it". For the same
 * reason no case here asserts `.toBe(1)` on an atomic render's page count.
 *
 * LIVENESS. Every text-reading case asserts a POSITIVE count or an empty
 * missing-list derived from a builder, both of which fail loudly over "";
 * `renderText` additionally throws by construction on a 0-character extraction.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts already sets `environment: "node"` globally —
// but kept as a statement of intent: jsdom cannot render @react-pdf documents.)
import { describe, it, expect } from 'vitest';
import {
  MAX_ATOMIC_SECTION_ROWS,
  MAX_ATOMIC_SECTION_ROWS_LANDSCAPE,
  sectionFitsOnePageLandscape,
  sectionWrapLandscape,
} from '@/lib/reports/components';
import {
  RENDER_TIMEOUT_MS,
  FILLER_POSITIONS,
  markerRows,
  renderText,
  documentWithSectionAt,
  renderPageCount,
  renderPageTexts,
  rowsPresent,
} from './pdf-render-harness';
import { buildHazmatRows, buildContainerRows } from '@/components/tools/LogisticsReportPDF';
import type { ExpectedSection } from './report-surfaces-fixtures';
import {
  makeLogisticsProps,
  makeLogisticsPropsWithLineItems,
  logisticsDocument,
  expectedLogisticsStrings,
} from './logistics-report-fixture';

/** The landscape twin of `report-section-threshold.test.ts`'s `fitsOnePage`. */
async function fitsOnePageLandscape(n: number): Promise<boolean> {
  return (
    (await renderPageCount(documentWithSectionAt(0, markerRows(n), true, 'landscape'))) === 1
  );
}

/** Assert every derived string survived into the rendered text, naming its section. */
function expectAllPresent(document: string, text: string, expected: ExpectedSection[]): void {
  // EBATT-429 Sprint 8 — NON-VACUITY, at BOTH levels. The `.toEqual([])` below
  // is an absence-only assertion, so it passes over two empty inputs: `expected`
  // itself being empty, and any single section deriving no strings. Either way
  // `missingBySection` is `[]` and the test goes green over a document whose
  // content silently vanished. Guarding only the outer level leaves the inner
  // one — a per-section oracle that cannot fail on the section it names.
  //
  // NOTE: this helper is a byte-identical copy of the one in
  // `report-surfaces-content.test.ts`. Both were fixed together in Sprint 8; a
  // future edit to one must be mirrored to the other (carried as R-B).
  expect(expected.length, `${document}: the fixture derived no sections at all`).toBeGreaterThan(0);

  const emptySections = expected
    .filter(({ strings }) => strings.length === 0)
    .map(({ section }) => section);
  expect(
    emptySections,
    `${document}: these sections derived no strings, so their leg of this oracle ` +
      `cannot fail: ${emptySections.join(', ')}`,
  ).toEqual([]);

  const missingBySection = expected
    .map(({ section, strings }) => ({
      section,
      missing: strings.filter((s) => !text.includes(s)),
    }))
    .filter(({ missing }) => missing.length > 0);

  expect(
    missingBySection,
    `${document} is missing content that the same fixture says it must render:\n` +
      missingBySection
        .map(({ section, missing }) => `  ${section}: ${missing.join(' | ')}`)
        .join('\n'),
  ).toEqual([]);
}

describe('EBATT-429 Sprint 4 landscape atomic-section threshold', () => {
  // T14 — DERIVE the landscape capacity rather than trusting the page-height
  // arithmetic that motivated it. Binary search is ~6 renders where a linear
  // sweep would be 64; page count is monotonic in row count, so it is sound.
  // Measured on this geometry at plan time: 17 (against portrait's 27), which is
  // why the constant is declared at 15 — the same two rows of headroom the
  // portrait constant carries.
  it(
    'derives a landscape one-page capacity at least as large as MAX_ATOMIC_SECTION_ROWS_LANDSCAPE',
    async () => {
      let lo = 1;
      let hi = 64;
      let derivedMax = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (await fitsOnePageLandscape(mid)) {
          derivedMax = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      expect(
        derivedMax,
        `measured one-page capacity on the LANDSCAPE geometry is ${derivedMax} one-line ` +
          `rows, below MAX_ATOMIC_SECTION_ROWS_LANDSCAPE = ${MAX_ATOMIC_SECTION_ROWS_LANDSCAPE}. ` +
          'The constant follows the measurement, never the reverse: lower it rather than ' +
          'relaxing this assertion.',
      ).toBeGreaterThanOrEqual(MAX_ATOMIC_SECTION_ROWS_LANDSCAPE);

      // AT the threshold itself, asserted directly rather than inferred — the
      // binary search only evaluates the midpoints it happens to visit. Asserted
      // on the WRAPPING render: an atomic render is one page for ANY input, so
      // `.toBe(1)` on the atomic one is a tautology that would hold for a
      // catastrophically wrong constant (SPEC §8.0.1(J)).
      const rows = markerRows(MAX_ATOMIC_SECTION_ROWS_LANDSCAPE);
      expect(
        await renderPageCount(documentWithSectionAt(0, rows, true, 'landscape')),
        `MAX_ATOMIC_SECTION_ROWS_LANDSCAPE (${MAX_ATOMIC_SECTION_ROWS_LANDSCAPE}) one-line ` +
          'rows no longer fit on a single landscape page when the renderer is allowed to ' +
          'paginate, so making a section of that size atomic would force content off the ' +
          'sheet rather than prevent a drop. Lower the constant to follow the measurement.',
      ).toBe(1);

      // ...and every row is still extractable once the section is made atomic.
      const text = await renderText(documentWithSectionAt(0, rows, false, 'landscape'));
      expect(rowsPresent(text, rows)).toBe(MAX_ATOMIC_SECTION_ROWS_LANDSCAPE);
    },
    RENDER_TIMEOUT_MS,
  );

  // T15 — the whole justification for a second constant, as a falsifiable
  // assertion. The PORTRAIT constant's row count does NOT fit on a landscape
  // page, so a future edit that deletes MAX_ATOMIC_SECTION_ROWS_LANDSCAPE and
  // points the landscape call sites back at `sectionWrap` goes red here rather
  // than shipping silent truncation. Measured: 25 rows need 2 landscape pages.
  it(
    'shows the PORTRAIT threshold does not transfer to a landscape page',
    async () => {
      const pages = await renderPageCount(
        documentWithSectionAt(0, markerRows(MAX_ATOMIC_SECTION_ROWS), true, 'landscape'),
      );
      expect(
        pages,
        `MAX_ATOMIC_SECTION_ROWS (${MAX_ATOMIC_SECTION_ROWS}) one-line rows now fit on a ` +
          'single LANDSCAPE page. If this has become 1, the landscape geometry is no ' +
          'longer materially tighter than portrait — re-derive both constants before ' +
          'collapsing them; do not simply relax this.',
      ).toBeGreaterThan(1);

      expect(
        MAX_ATOMIC_SECTION_ROWS_LANDSCAPE,
        'the landscape constant must stay strictly below the portrait one',
      ).toBeLessThan(MAX_ATOMIC_SECTION_ROWS);
    },
    RENDER_TIMEOUT_MS,
  );

  // T16 (short arm) — render-bound polarity below the threshold, swept across
  // the whole drop band. Rendered with the value `sectionWrapLandscape` ACTUALLY
  // returns, never a hardcoded literal: the values are identical today, and that
  // is exactly the point — it is what turns these renders into a polarity guard
  // rather than renders that pass either way.
  it(
    'keeps every row of an atomic landscape section at or below the threshold, at every swept position',
    async () => {
      const losses: string[] = [];
      for (const count of [1, 5, 9, MAX_ATOMIC_SECTION_ROWS_LANDSCAPE]) {
        const rows = markerRows(count);
        for (const position of FILLER_POSITIONS) {
          const text = await renderText(
            documentWithSectionAt(position, rows, sectionWrapLandscape(count), 'landscape'),
          );
          const present = rowsPresent(text, rows);
          if (present !== count) {
            losses.push(`${count} rows @ position ${position}: ${present}/${count}`);
          }
        }
      }
      expect(
        losses,
        'an atomic landscape section at or below MAX_ATOMIC_SECTION_ROWS_LANDSCAPE lost ' +
          'rows — the single-threshold model does not hold on this geometry. Do NOT tune ' +
          'the constant until this sweep is clean:\n  ' +
          losses.join('\n  '),
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );

  // T16 (long arm) — above the threshold the rule must fall back to WRAPPING,
  // not truncation. The page-count leg is the anti-clamp detector: a clamped
  // atomic render is 1 page by definition, so a polarity flip turns this red.
  //
  // THE BLANK-PAGE LEG IS THE ONE THAT WAS ACTUALLY RED. Sprint 4 found the
  // SPLITTING path — the path this whole threshold model deliberately falls back
  // to — silently losing content on landscape geometry: 19 of these 60 rows
  // survived across 4 pages, of which pages 2-4 were completely EMPTY. Root
  // cause was a table row left splittable while carrying `minHeight` +
  // `alignItems: 'center'`; `ReportTable` now renders each row `wrap={false}`.
  // Remove that prop and this case goes red.
  it(
    'falls back to wrapping above the landscape threshold, keeping all 60 rows on populated pages',
    async () => {
      const rows = markerRows(60);
      const doc = documentWithSectionAt(0, rows, sectionWrapLandscape(rows.length), 'landscape');

      const present = rowsPresent(await renderText(doc), rows);
      expect(
        present,
        `${60 - present} of 60 rows were discarded. Above the threshold ` +
          'sectionWrapLandscape() must permit splitting; a section clamped to one page ' +
          'silently drops the overflow off the sheet.',
      ).toBe(60);

      const pageTexts = await renderPageTexts(doc);
      expect(
        pageTexts.length,
        '60 one-line rows rendered on a single landscape page means the section was ' +
          'CLAMPED, not paginated — the overflow is off-sheet and unreadable even though ' +
          'it still extracts.',
      ).toBeGreaterThan(1);

      const blankPages = pageTexts
        .map((t, i) => ({ page: i + 1, len: t.length }))
        .filter(({ len }) => len === 0);
      expect(
        blankPages,
        'the renderer emitted BLANK page(s) inside a wrapping section — it advanced the ' +
          'page without drawing the rows, so their content is gone entirely rather than ' +
          `merely displaced. Page lengths: [${pageTexts.map((t) => t.length).join(', ')}]`,
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );

  // Documentation pin, deliberately in its own `it()` so it cannot pre-empt a
  // render assertion (SPEC §8.0: an absolute pin placed BEFORE a render
  // pre-empts it). No `sectionWrapLandscape(n) === !sectionFitsOnePageLandscape(n)`
  // identity here — that restates the definition and can never fail.
  it('pins the polarity of the landscape helpers in both directions', () => {
    expect(sectionFitsOnePageLandscape(1)).toBe(true);
    expect(sectionFitsOnePageLandscape(MAX_ATOMIC_SECTION_ROWS_LANDSCAPE)).toBe(true);
    expect(sectionFitsOnePageLandscape(MAX_ATOMIC_SECTION_ROWS_LANDSCAPE + 1)).toBe(false);

    // The call-site idiom: short section => atomic (wrap false) => the fix.
    expect(sectionWrapLandscape(5)).toBe(false);
    // Long section => wrapping allowed => no truncation.
    expect(sectionWrapLandscape(60)).toBe(true);
  });
});

describe('EBATT-429 Sprint 4 LogisticsReportPDF content', () => {
  // T17 — the real landscape document at a realistic size, with every section
  // now atomic. Expectations are DERIVED by calling the document's own builders.
  it(
    'renders every derived string of the logistics report',
    async () => {
      const props = makeLogisticsProps();

      // Non-vacuity pins: the fixture must be on the LONG branch of every
      // conditional builder, otherwise the oracle silently covers fewer rows.
      expect(
        buildHazmatRows(props.result.hazmat),
        'fixture fell back off the four conditional hazmat branches',
      ).toHaveLength(7);
      expect(
        buildContainerRows(props.result.containerization),
        'buildContainerRows is a fixed 9-row literal — this changed',
      ).toHaveLength(9);
      expect(
        props.result.hazmat.hazardClass,
        'hazardClass must be 9 so the Class-9 warning box renders',
      ).toBe('9');
      expect(props.result.landedCost?.lineItems).toHaveLength(4);

      const text = await renderText(logisticsDocument(props));
      expectAllPresent('the logistics report', text, expectedLogisticsStrings(props));
    },
    RENDER_TIMEOUT_MS,
  );

  // T18 — the same document with a landed-cost breakdown far above the landscape
  // threshold. SPEC §5 Sprint 3 case 1a requires the splitting path be RENDERED,
  // not merely reachable. The page-count leg is the anti-clamp detector and is
  // not a tautology: a clamped atomic render is 1 page by definition, so a
  // polarity flip or a wrong constant turns this red.
  it(
    'renders all 60 landed-cost line items across more than one page',
    async () => {
      const props = makeLogisticsPropsWithLineItems(60);
      expect(props.result.landedCost?.lineItems).toHaveLength(60);

      const doc = logisticsDocument(props);
      const text = await renderText(doc);
      expectAllPresent('the logistics report at 60 line items', text, expectedLogisticsStrings(props));

      const pageTexts = await renderPageTexts(doc);
      expect(
        pageTexts.length,
        'a 60-row Landed Cost breakdown rendered on a single page means the section was ' +
          'CLAMPED — the overflow is drawn off the sheet and no reader can see it, even ' +
          'though it still extracts from the content stream.',
      ).toBeGreaterThan(1);

      // The defect this sprint actually found, on the real paid deliverable:
      // before `ReportTable` rendered its rows `wrap={false}`, this document
      // came out as 6 pages with pages 4 and 5 BLANK and line items 1-45 gone.
      const blankPages = pageTexts
        .map((t, i) => ({ page: i + 1, len: t.length }))
        .filter(({ len }) => len === 0);
      expect(
        blankPages,
        'the logistics report contains BLANK page(s) — the renderer advanced the page ' +
          'without drawing the landed-cost rows, so those line items are absent from a ' +
          `document a customer paid for. Page lengths: [${pageTexts.map((t) => t.length).join(', ')}]`,
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );
});
