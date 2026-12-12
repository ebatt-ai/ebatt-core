/**
 * EBATT-429 Sprint 2 — does the paid Calculation Record actually render
 * everything its own props say it must?
 *
 * WHY THIS IS A SEPARATE FILE. Its sibling `./report-section-pagination.test.ts`
 * asks a RENDERER question (does a section survive a page boundary) using
 * synthetic documents. This asks a DOCUMENT question (is the shipped IEEE 485
 * record complete) using the real component and the real row builders. Splitting
 * them keeps each file under `.claude/rules/quality-gates.md`'s 300-line cap and
 * means a failure here points at `IEEE485ComplianceCert`, not at pagination.
 *
 * WHY IT CANNOT PASS VACUOUSLY. Every expectation is a POSITIVE substring check,
 * so an empty or truncated extraction reports every string missing and fails
 * loudly — there is no absence-only assertion here to pass over "". `renderText`
 * additionally throws by construction on a 0-character extraction.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts already sets `environment: "node"` globally —
// but kept as a statement of intent: jsdom cannot render @react-pdf documents.)
import { describe, it, expect } from 'vitest';
import {
  RENDER_TIMEOUT_MS,
  renderText,
  renderPageCount,
  renderPageTexts,
} from './pdf-render-harness';
import {
  makeCertProps,
  calculationRecord,
  expectedRecordStrings,
} from './ieee485-record-fixture';
import {
  SIZING_PROVENANCE_COPY,
  SIZING_PROVENANCE_HEADING,
} from '@/lib/calculations/shared/sizing-provenance';
import type { SizingProvenance } from '@/lib/calculations/shared/sizing-provenance';
import { IEEE485_ENGINE_VERSION } from '@/lib/calculations/shared/constants-public';

describe('EBATT-429 Calculation Record content', () => {
  // T5 — SPEC §5 Sprint 2 cases 5 and 6 (BLOCKING). Replaces Sprint 1's
  // hand-written seven-row literal, which agreed with itself and so could not
  // notice a dropped System Parameters, Assumptions or Method item. Expectations
  // are DERIVED from the very props object the document is rendered from, and
  // the fixture now carries non-empty complianceNotes AND warnings so both
  // engine-driven legs of the Method section are actually exercised.
  it(
    'renders every derived string of all four Calculation Record sections',
    async () => {
      const props = makeCertProps();
      const text = await renderText(calculationRecord(props));

      // EBATT-429 Sprint 8 — NON-VACUITY, at BOTH levels, on the paid
      // deliverable. The docblock above is right that every expectation is a
      // POSITIVE substring check — but only for the strings that exist. The
      // `.toEqual([])` at the end is absence-only, so it passes over an empty
      // `expected` array and over any section that derived no strings: the
      // `.filter` yields `[]` and nothing is checked. That is the exact shape
      // this spec exists to remove, sitting on the one oracle §5 Sprint 2
      // case 5 built specifically to catch a dropped row.
      const expected = expectedRecordStrings(props);
      expect(
        expected.length,
        'the Calculation Record fixture derived no sections at all',
      ).toBeGreaterThan(0);

      const emptySections = expected
        .filter(({ strings }) => strings.length === 0)
        .map(({ section }) => section);
      expect(
        emptySections,
        'these Calculation Record sections derived no strings, so their leg of ' +
          `this oracle cannot fail: ${emptySections.join(', ')}`,
      ).toEqual([]);

      const missingBySection = expected
        .map(({ section, strings }) => ({
          section,
          missing: strings.filter((s) => !text.includes(s)),
        }))
        .filter(({ missing }) => missing.length > 0);

      expect(
        missingBySection,
        'the paid Calculation Record is missing content that the same fixture ' +
          'says it must render:\n' +
          missingBySection
            .map(({ section, missing }) => `  ${section}: ${missing.join(' | ')}`)
            .join('\n'),
      ).toEqual([]);
    },
    RENDER_TIMEOUT_MS,
  );
});

/**
 * EBATT-456 Sprint 4 (FB-1) — closes M1. `expectedRecordStrings` above derives
 * from `buildAssumptionsRows`, which post-FB-1 no longer rendered the
 * `sizingProvenance` disclosure sentence as a table row (the field moved to its
 * own block in the component) — so that oracle cannot exercise this path.
 * EBATT-790: `buildAssumptionsRows` reads `sizingProvenance` again, but only to
 * name the tier in row 1 ("Kt Basis"); the long-form disclosure block is still
 * outside the table, and the derived oracle still maps parameter names only.
 * Prior to this test, every suite left `ieee485Result.sizingProvenance` unset
 * (`makeResult()` here and `compliance-cert-ieee485.test.ts`'s `makeResult()`
 * both omit it), so the conditional block added by EBATT-456 Sprint 3 (commit
 * 25f50dc0) had zero render/component coverage.
 */
describe('EBATT-456 Sprint 4 (FB-1) — sizing-provenance disclosure block', () => {
  const ARMS = Object.keys(SIZING_PROVENANCE_COPY) as SizingProvenance[];

  it.each(ARMS)(
    'renders the %s disclosure heading and copy when sizingProvenance is set',
    async (arm) => {
      const props = makeCertProps();
      const withProvenance = {
        ...props,
        ieee485Result: { ...props.ieee485Result, sizingProvenance: arm },
      };
      const text = await renderText(calculationRecord(withProvenance));
      expect(text).toContain(SIZING_PROVENANCE_HEADING);
      expect(text).toContain(SIZING_PROVENANCE_COPY[arm]);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders no disclosure heading when sizingProvenance is absent',
    async () => {
      const props = makeCertProps();
      expect(props.ieee485Result.sizingProvenance).toBeUndefined();
      const text = await renderText(calculationRecord(props));
      expect(text).not.toContain(SIZING_PROVENANCE_HEADING);
    },
    RENDER_TIMEOUT_MS,
  );

  /**
   * EBATT-456 Sprint 4 (FB-1 bounce) — page-count regression guard. Sprint 3's
   * disclosure (a table row) grew this document from 2 to 3 pages for all four
   * arms; FB-1 (commit 397933d2) moved it to its own block below the
   * `wrap={false}` Assumptions section, which fixed 3 of 4 arms but left
   * `envelope-estimate` at 3 pages because its copy was materially longer than
   * the other three. `.toContain()` above cannot catch this: a `wrap={false}`
   * section taller than the page still extracts its overflowing text, it just
   * draws off the visible page (`pdf-render-harness.ts:120-145`). `toBe(2)` on
   * `renderPageCount` is the only assertion that observes pagination directly.
   */
  it('does not grow the baseline page count when sizingProvenance is absent', async () => {
    const props = makeCertProps();
    expect(props.ieee485Result.sizingProvenance).toBeUndefined();
    const pages = await renderPageCount(calculationRecord(props));
    expect(pages).toBe(2);
  }, RENDER_TIMEOUT_MS);

  /**
   * EBATT-787 Sprint 3 — MEASURED MOVE. The relabel ("Lowest expected
   * electrolyte temperature" in System Parameters; the longer Temperature Basis
   * value in Assumptions) adds lines to two atomic tables. For the three
   * lead-acid disclosure arms the wrappable Method section then carries its
   * last advisory bullet onto a third page. Nothing clamps: "Assumptions and
   * Basis" keeps page index 1 in every arm (asserted below, the R-S3-1 clamp
   * detector), measured before and after the relabel. Pinned to the observed
   * counts so unbounded growth still fails.
   */
  const MEASURED_PAGES: Record<SizingProvenance, number> = {
    'datasheet-measured': 3,
    'envelope-estimate': 3,
    'catalogue-table': 3,
    'out-of-scope-chemistry': 2,
  };

  it.each(ARMS)(
    'pins the measured page count and the Assumptions page for the %s disclosure arm',
    async (arm) => {
      const props = makeCertProps();
      const withProvenance = {
        ...props,
        ieee485Result: { ...props.ieee485Result, sizingProvenance: arm },
      };
      const pages = await renderPageCount(calculationRecord(withProvenance));
      expect(pages).toBe(MEASURED_PAGES[arm]);
      const texts = await renderPageTexts(calculationRecord(withProvenance));
      expect(texts.findIndex((page) => page.includes('Assumptions and Basis'))).toBe(1);
    },
    RENDER_TIMEOUT_MS,
  );
});

/**
 * EBATT-483 — the engine version is a row VALUE, and `expectedRecordStrings`
 * derives only row PARAMETER names (ieee485-record-fixture.ts:147-175). The
 * version string therefore had NO rendered-text coverage, which is how it stayed
 * at 2026.08 through four behaviour-changing specs (EBATT-448, -455, -457, -461).
 * The Kt row LABELS need no such test: they are parameter names, so the derived
 * oracle above already proves them — see SPEC §8.2. Writing a second owner for
 * the labels is what ieee485-accuracy-notice-guard.test.ts:98-106 warns against.
 */
describe('EBATT-483 — the Calculation Record states its engine version', () => {
  it(
    'renders IEEE485_ENGINE_VERSION into the paid PDF text',
    async () => {
      const text = await renderText(calculationRecord(makeCertProps()));
      // Non-vacuity first: the row's own label, which the derived oracle above
      // already proves extracts contiguously from this document. If the
      // extraction were empty or the row dropped, this fails here rather than
      // letting the version check below pass silently.
      expect(text).toContain('Calculation Engine Version');
      // Compared against the CONSTANT, not a retyped "2026.09": a hand-typed
      // copy would agree with itself even if the component stopped reading it.
      expect(text).toContain(IEEE485_ENGINE_VERSION);
      // ...and the constant is current. This is the assertion that would have
      // caught the stale 2026.08. It is a DELIBERATE forward-pin: a future
      // engine bump must edit this line, which is the conscious act whose
      // absence let 2026.08 survive four behaviour changes. Do not delete it
      // to make a bump green — update it.
      expect(IEEE485_ENGINE_VERSION).toMatch(/^2026\.09 /);
    },
    RENDER_TIMEOUT_MS,
  );
});
