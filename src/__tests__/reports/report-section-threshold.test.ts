/**
 * EBATT-429 Sprint 2 — where does `MAX_ATOMIC_SECTION_ROWS` come from, and what
 * is it NOT allowed to be applied to.
 *
 * WHY THESE CASES EXIST. Sprint 1 proved that `wrap={false}` stops the drop
 * (`./report-section-pagination.test.ts`) and that a blanket `wrap={false}`
 * trades that drop for unconditional truncation. Sprint 2's answer is to make
 * the choice CONDITIONAL on row count via `sectionWrap()`. That only helps if
 * the threshold is a MEASUREMENT rather than a number someone liked: these cases
 * derive it on the real geometry, sweep it across the whole drop band, pin the
 * polarity of the two helpers, and demonstrate the one place the rule must NOT
 * be applied.
 *
 * DETECTOR CHOICE, and it is the crux of this file. The threshold is derived
 * from PAGE COUNT of the WRAPPING render, never from text presence of the atomic
 * one. An atomic section taller than the page still renders as exactly one page
 * with the overflow drawn off-sheet but left in the content stream, so `unpdf`
 * extracts it and `text.includes(...)` answers "is this string in the file",
 * not "can a reader see it" (measured: 31 rows extract in full when atomic yet
 * need 2 pages when allowed to wrap). See `renderPageCount`'s docblock.
 *
 * LIVENESS. This file has no absence-only assertion that would pass over an
 * empty extraction: every text-reading case here asserts a POSITIVE count
 * (`rowsPresent(...)` equal to the row count), which reads 0 and fails loudly
 * over "". `renderText` additionally throws by construction on a 0-character
 * extraction. The liveness case proper is in `./report-section-pagination.test.ts`,
 * which is where the trivially-passing `toBe(omitted)` assertion lives.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts already sets `environment: "node"` globally —
// but kept as a statement of intent: jsdom cannot render @react-pdf documents.)
import { describe, it, expect } from 'vitest';
import {
  MAX_ATOMIC_SECTION_ROWS,
  sectionFitsOnePage,
  sectionWrap,
} from '@/lib/reports/components';
import {
  RENDER_TIMEOUT_MS,
  FILLER_POSITIONS,
  markerRows,
  renderText,
  documentWithSectionAt,
  documentWithProseSectionAt,
  renderPageCount,
  rowsPresent,
} from './pdf-render-harness';

/**
 * Does a section of `n` one-line rows genuinely FIT on a single page?
 *
 * Asked of the WRAPPING render, deliberately. An atomic section that is too tall
 * still renders as one page — @react-pdf draws the overflow off the visible page
 * rather than paginating — and that off-page text is still extractable, so
 * "every row is present" is measurably NOT the same question as "every row is
 * visible" (measured: 31 rows extract in full when atomic yet need 2 pages when
 * allowed to wrap). Counting pages of the wrapping render asks the renderer
 * where the content actually goes, which is the property the threshold is about.
 */
async function fitsOnePage(n: number): Promise<boolean> {
  return (await renderPageCount(documentWithSectionAt(0, markerRows(n), true))) === 1;
}

describe('EBATT-429 atomic-section threshold', () => {
  // T6 — SPEC §5 Sprint 2 case 1. DERIVE the threshold instead of trusting it.
  // The operator measured ~31-32 rows on a different harness and Sprint 1 already
  // found this geometry's drop band 20 lines off theirs, so the constant is
  // confirmed here or it is lowered to follow the measurement (fallback F1).
  // Binary search is ~6 renders where a linear sweep would be 64; page count is
  // monotonic in row count, so the search is sound.
  it(
    'derives a one-page row capacity at least as large as MAX_ATOMIC_SECTION_ROWS',
    async () => {
      let lo = 1;
      let hi = 64;
      let derivedMax = 0;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (await fitsOnePage(mid)) {
          derivedMax = mid;
          lo = mid + 1;
        } else {
          hi = mid - 1;
        }
      }

      expect(
        derivedMax,
        `measured one-page capacity on this geometry is ${derivedMax} one-line rows, ` +
          `below MAX_ATOMIC_SECTION_ROWS = ${MAX_ATOMIC_SECTION_ROWS}. The constant ` +
          'follows the measurement, never the reverse: lower it (fallback F1) rather ' +
          'than relaxing this assertion.',
      ).toBeGreaterThanOrEqual(MAX_ATOMIC_SECTION_ROWS);

      // AT the threshold itself, asserted directly rather than inferred. The
      // binary search only evaluates the midpoints it happens to visit, so
      // `derivedMax >= 25` establishes the constant only via monotonicity; this
      // renders exactly MAX_ATOMIC_SECTION_ROWS rows and checks it.
      //
      // Asserted on the WRAPPING render, and that is not interchangeable with
      // the atomic one. Measured at n = 1, 20, 25, 26, 30, 32, 40, 64 and 200:
      // the atomic render is ONE page in every case, so `.toBe(1)` on an atomic
      // render is a tautology that holds for any value of the constant,
      // including a catastrophically wrong one. The wrapping render CAN fail —
      // measured, this geometry seats 27 rows on one page and needs 2 pages at
      // 28, so raising the constant past 27 turns this assertion red.
      const rows = markerRows(MAX_ATOMIC_SECTION_ROWS);
      expect(
        await renderPageCount(documentWithSectionAt(0, rows, true)),
        `MAX_ATOMIC_SECTION_ROWS (${MAX_ATOMIC_SECTION_ROWS}) one-line rows no longer ` +
          'fit on a single page when the renderer is allowed to paginate, so making a ' +
          'section of that size atomic would force content off the sheet rather than ' +
          'prevent a drop. Lower the constant to follow the measurement (fallback F1).',
      ).toBe(1);

      // ...and every row is still extractable once the section is made atomic.
      const text = await renderText(documentWithSectionAt(0, rows, false));
      expect(rowsPresent(text, rows)).toBe(MAX_ATOMIC_SECTION_ROWS);
    },
    RENDER_TIMEOUT_MS,
  );

  // T7 — SPEC §5 Sprint 2 case 2. The threshold has to hold across the whole
  // drop band, not just at the top of a page. SAMPLED, and the bound is stated
  // rather than left implicit: 5 counts x 19 positions = 95 renders (~11 s at the
  // measured ~120 ms each); the full 25 x 19 cross-product would be 475 renders
  // (~57 s) against SPEC §7's ~90 s budget for this whole file.
  it(
    'keeps every row of an atomic section at or below the threshold, at every swept position',
    async () => {
      const losses: string[] = [];
      for (const count of [1, 7, 13, 19, MAX_ATOMIC_SECTION_ROWS]) {
        const rows = markerRows(count);
        for (const position of FILLER_POSITIONS) {
          // EBATT-429 Sprint 3 / SPEC §8.0: render with the value `sectionWrap`
          // ACTUALLY returns, never a hardcoded literal `false`. The values are
          // identical today — every swept count is <= MAX_ATOMIC_SECTION_ROWS,
          // so `sectionWrap` returns `false` for all of them — but that is
          // exactly the point: this is what turns 95 real renders into a
          // polarity guard instead of 95 renders that pass either way. With the
          // literal, dropping the `!` from `sectionWrap` left this case green.
          const text = await renderText(
            documentWithSectionAt(position, rows, sectionWrap(count)),
          );
          const present = rowsPresent(text, rows);
          if (present !== count) {
            losses.push(`${count} rows @ position ${position}: ${present}/${count}`);
          }
        }
      }
      expect(
        losses,
        'an atomic section at or below MAX_ATOMIC_SECTION_ROWS lost rows — the ' +
          'single-threshold model does not hold on this geometry (fallback F2). ' +
          'Do NOT tune the constant until this sweep is clean:\n  ' +
          losses.join('\n  '),
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );

  // T8 — SPEC §5 Sprint 2 case 3. Above the threshold the rule must fall back to
  // WRAPPING, not truncation. Renders with the value `sectionWrap` actually
  // returns, so a future inversion of that helper fails here.
  it(
    'falls back to wrapping above the threshold, keeping all 200 rows',
    async () => {
      const rows = markerRows(200);
      expect(sectionWrap(rows.length)).toBe(true);
      const text = await renderText(
        documentWithSectionAt(0, rows, sectionWrap(rows.length)),
      );
      const present = rowsPresent(text, rows);
      expect(
        present,
        `${200 - present} of 200 rows were discarded. Above the threshold ` +
          'sectionWrap() must permit splitting; a section clamped to one page ' +
          'silently drops the overflow.',
      ).toBe(200);
    },
    RENDER_TIMEOUT_MS,
  );

  // T9 — polarity pin. `wrap` is TRUE to permit splitting and FALSE to make a
  // section atomic, so it is the INVERSE of "fits on one page". SPEC §5's own
  // snippet inverted it; the planned census guard checks only that `wrap` is
  // DECLARED and would not catch a missing `!`. These are pure assertions, no
  // render, so the polarity is pinned independently of any layout measurement.
  it('pins the polarity of sectionFitsOnePage and sectionWrap in both directions', () => {
    expect(sectionFitsOnePage(1)).toBe(true);
    expect(sectionFitsOnePage(MAX_ATOMIC_SECTION_ROWS)).toBe(true);
    expect(sectionFitsOnePage(MAX_ATOMIC_SECTION_ROWS + 1)).toBe(false);
    expect(sectionFitsOnePage(200)).toBe(false);

    // The call-site idiom: short section => atomic (wrap false) => the fix.
    expect(sectionWrap(5)).toBe(false);
    // Long section => wrapping allowed => no truncation.
    expect(sectionWrap(200)).toBe(true);

    for (const n of [0, 1, MAX_ATOMIC_SECTION_ROWS, MAX_ATOMIC_SECTION_ROWS + 1, 200]) {
      expect(sectionWrap(n), `sectionWrap(${n}) must be !sectionFitsOnePage(${n})`).toBe(
        !sectionFitsOnePage(n),
      );
    }
  });

  // T10 — the prose model is NOT the row model, and this is why the Method
  // section keeps `wrap={true}` instead of adopting the row-count rule.
  // MAX_ATOMIC_SECTION_ROWS counts `<ReportTable>` rows, which render as one
  // line each. Method's items are prose bullets that wrap to several lines, so
  // the same ITEM COUNT is several times taller.
  //
  // Asserted on PAGE COUNT, not on text presence, because text presence cannot
  // see this failure: all 25 bullets extract from the atomic render even though
  // the renderer has pushed most of them off the visible page (measured — see
  // `renderPageCount`). The pair of page counts is what makes the harm visible.
  it(
    'shows the row-count threshold does not transfer to prose of advisory length',
    async () => {
      const items = Array.from(
        { length: MAX_ATOMIC_SECTION_ROWS },
        (_, i) =>
          `Advisory ${i + 1} of ${MAX_ATOMIC_SECTION_ROWS}: ambient temperature is ` +
          'below the reference basis for this cell, so the installed capacity rating ' +
          'factor should be verified against the manufacturer discharge data before ' +
          'the result is relied upon for procurement.',
      );
      expect(items.every((s) => s.length >= 120)).toBe(true);

      const wrappingPages = await renderPageCount(
        documentWithProseSectionAt(0, items, true),
      );
      const atomicPages = await renderPageCount(
        documentWithProseSectionAt(0, items, false),
      );

      // The content genuinely needs more than one page...
      expect(
        wrappingPages,
        `${MAX_ATOMIC_SECTION_ROWS} prose bullets of >=120 chars now fit on ` +
          `${wrappingPages} page(s). If this has become 1, prose of advisory length ` +
          'may be safe to make atomic on this geometry — re-measure and re-derive ' +
          'before converting any prose section; do not simply relax this.',
      ).toBeGreaterThan(1);

      // ...so making it atomic at the same item count clamps it to a single
      // page, forcing the remainder off the sheet. That is TRUNCATED ADVISORIES
      // on a paid document, which is strictly worse than the drop bug.
      //
      // Stated honestly: THIS half cannot fail on its own — an atomic render is
      // one page for any content (see `renderPageCount`). It is here to record
      // the clamping behaviour that makes the pair meaningful, not as a guard.
      // The live half of this case is `wrappingPages > 1` above, which is what
      // would go red if prose of advisory length ever became one-page safe.
      expect(
        atomicPages,
        'an atomic prose section of MAX_ATOMIC_SECTION_ROWS items should clamp to ' +
          `one page (measured ${atomicPages}), while the same content needs ` +
          `${wrappingPages}`,
      ).toBe(1);
    },
    RENDER_TIMEOUT_MS,
  );
});
