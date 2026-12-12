/**
 * EBATT-436 Sprint 1 — does the paid IEEE 485 sizing report actually RENDER the
 * standards claims it is supposed to make?
 *
 * WHY THIS FILE EXISTS. Two guards already police standards claims in this repo
 * and both passed over a live false one. `ieee485-pdf-claim-parity.test.ts` is
 * static-source by construction (`readFileSync` + regex), and
 * `ieee485-standard-attribution-guard.test.ts` checks a curated site list — so a
 * claim that is hand-typed into JSX, never named by either guard's pattern, is
 * invisible to both. `IEEE485PDFReport.tsx` shipped
 * "Capacity Rating Factors (Kt) from IEEE 485-2020 Annex A tables" to paying
 * users while both guards were green. `Annex A Table A.1` does not exist for any
 * chemistry (`constants-public.ts:281-282`).
 *
 * The missing class of assertion is one that reads the RENDERED PDF TEXT. That is
 * what this file adds: a real `renderToBuffer` plus a real `unpdf` extraction —
 * no renderer stub — asserting that the retired claims are gone and that the
 * shared constants in `constants-public.ts` are the thing the document renders.
 *
 * WHY IT CANNOT PASS VACUOUSLY. Most of the checks below are ABSENCE assertions,
 * which pass trivially over an empty or truncated extraction. `renderText` throws
 * by construction on a 0-character extract (`pdf-render-harness.ts:110-116`) but
 * NOT on a partial one, so the first assertion is a positive non-vacuity anchor
 * on `Engineering Notes` — the block that carries four of the six claims. The
 * three positive constant assertions that follow are load-bearing for the same
 * reason. This mirrors `calculation-record-content.test.ts:41-62`.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts already sets `environment: "node"` globally —
// but kept as a statement of intent: jsdom cannot render @react-pdf documents.)
import React from 'react';
import { describe, it, expect } from 'vitest';
import type { DocumentProps } from '@react-pdf/renderer';
import { RENDER_TIMEOUT_MS, renderText } from './pdf-render-harness';
import {
  ieee485Document,
  makeIEEE485Props,
  periodMarker,
} from './ieee485-pdf-report-fixture';
import { BatteryReport } from '@/components/tools/IEEE485PDFReport';
import {
  IEEE485_AGING_CLAUSE,
  IEEE485_DESIGN_MARGIN_CLAUSE,
  IEEE485_KT_PROVENANCE_PREFIX,
  IEEE485_METHOD_NOTE,
  IEEE485_OUT_OF_SECTION_CELL,
  IEEE485_TEMPERATURE_CLAUSE,
} from '@/lib/calculations/shared/constants-public';
// EBATT-436 Sprint 3. Cross-tree import of the e2e fixture is an established,
// guard-permitted pattern here: `pdf-text-predicates.test.ts:42` already does it,
// and its :35 comment records why it typechecks (tsconfig `include` is `**/*.ts`).
// `pdf-text.ts`'s only non-type import is the DYNAMIC `unpdf` inside
// `extractPdfText`, so importing the predicates loads neither Playwright nor
// pdf.js — a property of that file worth preserving.
import {
  findRetiredIeee485Claim,
  normalizePdfText,
  statesAgingClause,
  statesKtClause,
} from '../../../e2e/fixtures/pdf-text';

/** Claims that must not appear in the rendered paid report. */
const FALSE_CLAIMS: Array<{ needle: string; why: string }> = [
  {
    needle: 'Annex A',
    why: 'Annex A Table A.1 does not exist for any chemistry (constants-public.ts:281-282)',
  },
  {
    needle: 'Section 5.2',
    why: 'superseded by §6.3.3 (constants-public.ts:301-302)',
  },
  {
    needle: 'Section 5.3',
    why: 'superseded by §6.3.2 (constants-public.ts:304-305)',
  },
];

describe('EBATT-436 IEEE485PDFReport rendered claim text', () => {
  // SPEC §5 Sprint 1 cases 1-5. Case 1 (falsification) is the reason the write
  // order is load-bearing: this assertion was first run against the UNMODIFIED
  // component and observed RED on the real shipped `Annex A` string, not on a
  // reconstruction of it.
  //
  // `periodCount: 3` makes `ieee485Result` non-null (fixture :152), which is the
  // shape that renders the fullest document. One render only — SPEC §7 budgets
  // exactly one for this file.
  it(
    'renders the shared provenance constants and none of the retired claims',
    async () => {
      const text = await renderText(
        ieee485Document({ loadCount: 4, periodCount: 3 }),
      );

      // NON-VACUITY. Every FALSE_CLAIMS check below is an absence assertion and
      // would pass over a truncated extraction. `renderText` throws on a
      // 0-character extract, but not on a partial one, so anchor on a string
      // that must be present for the assertions to mean anything.
      expect(
        text,
        'the Engineering Notes block did not render at all',
      ).toContain('Engineering Notes');

      for (const { needle, why } of FALSE_CLAIMS) {
        expect(
          text,
          `the paid report renders "${needle}" — ${why}`,
        ).not.toContain(needle);
      }

      expect(
        text,
        'the Kt provenance is not sourced from IEEE485_KT_PROVENANCE_PREFIX',
      ).toContain(IEEE485_KT_PROVENANCE_PREFIX);
      // EBATT-782 (#714, ruling F): the prefix is now the method clause alone,
      // so the bullet ends at "§6.4.3." and names no data source. The fixture's
      // notes are synthetic, so only the bullet could carry the old clause.
      expect(
        text,
        'the Kt bullet is not the method clause alone (EBATT-782)',
      ).toContain(`${IEEE485_KT_PROVENANCE_PREFIX}.`);
      expect(
        text,
        'the Kt bullet still claims a catalogue source (EBATT-782, ruling F)',
      ).not.toContain('values from the in-repo battery catalogue');
      expect(
        text,
        'the temperature clause is not sourced from the shared constant',
      ).toContain(IEEE485_TEMPERATURE_CLAUSE);
      expect(
        text,
        'the design-margin clause is not sourced from the shared constant',
      ).toContain(IEEE485_DESIGN_MARGIN_CLAUSE);

      // EBATT-436 Sprint 2 — the sixth replaced site (the Engineering Notes
      // method bullet) was the one site Sprint 1's five assertions above did
      // not reach. The positive half is load-bearing precisely because the
      // fixture's `complianceNotes` are synthetic ("Compliance note N of M…",
      // ieee485-pdf-report-fixture.ts:95-98) — the Compliance block therefore
      // cannot supply IEEE485_METHOD_NOTE, so this isolates the bullet.
      expect(
        text,
        'the method note bullet is not sourced from IEEE485_METHOD_NOTE',
      ).toContain(IEEE485_METHOD_NOTE);
      // The exact literal Sprint 1 retired at that site. NOT added to
      // FALSE_CLAIMS: §6 is the LIVE duty-cycle clause and IEEE485_METHOD_NOTE
      // itself contains "§6", so only this full retired fragment may be banned.
      expect(
        text,
        'the retired hand-typed method sentence is still rendered',
      ).not.toContain('Sized per IEEE Std 485-2020 Section 6');

      // EBATT-464 — the POSITIVE mapping. Every assertion above is an ABSENCE
      // check on the retired 5.x strings, and absence is exactly what let the
      // aging factor be renumbered into §6.3.3 and stay invisible. Normalised
      // first because unpdf can split a rendered line into several text items —
      // the same reason findRetiredIeee485Claim/statesKtClause normalise
      // (pdf-text.ts:80-82, :123-133).
      const normalized = normalizePdfText(text);

      expect(
        normalized,
        'the aging factor does not carry its own clause (§6.3.4) in the rendered paid report',
      ).toContain(`Aging factor per IEEE Std 485-2020 ${IEEE485_AGING_CLAUSE}`);

      expect(
        normalized,
        'the design-margin bullet was not split out into its own bullet',
      ).toContain(
        `Design margin per IEEE Std 485-2020 ${IEEE485_DESIGN_MARGIN_CLAUSE}`,
      );

      // ANTI-RECOMBINATION. A later "tidy-up" that merges the two bullets back
      // into one sentence restores the defect, and could do so while both
      // assertions above still pass on a reworded sentence. This is the
      // assertion that pins the split itself.
      expect(
        normalized,
        'the two factors were recombined into one bullet carrying one clause',
      ).not.toMatch(/Design margin and aging factor/i);

      // The added list row must not have pushed content out of the wrap={false}
      // block (IEEE485PDFReport.tsx:948). Asserting the bullet that FOLLOWS the
      // split site.
      expect(
        normalized,
        'the Engineering Notes block lost its trailing bullet — the added row overflowed wrap={false}',
      ).toContain('Load profile analysis identifies worst-case duty cycle period');

      // Fails loudly if someone later "deduplicates" the two clause constants.
      expect(
        IEEE485_AGING_CLAUSE,
        'IEEE485_AGING_CLAUSE was collapsed into the design-margin clause — they are §6.3.4 and §6.3.3',
      ).not.toBe(IEEE485_DESIGN_MARGIN_CLAUSE);
    },
    RENDER_TIMEOUT_MS,
  );

  // EBATT-436 Sprint 3: the §8.A RA-5/RA-6 assertion LOGIC, executed here over a
  // real renderToBuffer + unpdf extraction of the real document. The browser leg
  // (e2e/ebatt-413-ieee485-aging-claims.runtime.spec.ts) runs only in a
  // non-blocking CI job, so without this case every line of that logic is
  // unexecuted by anything that can fail a build. What this does NOT prove is the
  // BROWSER render path — stated, not papered over.
  it(
    'the §8.A claim predicates hold over the really-rendered report',
    async () => {
      const text = await renderText(
        ieee485Document({ loadCount: 4, periodCount: 3 }),
      );
      expect(text, 'non-vacuity anchor').toContain('Engineering Notes');
      expect(findRetiredIeee485Claim(text)).toBeNull();
      expect(statesKtClause(text)).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  // EBATT-436 Sprint 3 falsifications F2/F3, kept as a permanent case rather than
  // run once and discarded: a predicate observed only green proves nothing.
  // No render — these are pure functions of a string.
  it('the §8.A claim predicates are not vacuous (F2/F3)', () => {
    // F2 — positive and negative on realistic fragments.
    expect(
      findRetiredIeee485Claim(
        '• Capacity Rating Factors (Kt) from IEEE 485-2020 Annex A tables',
      ),
    ).toBe('Annex A');
    expect(
      findRetiredIeee485Claim(
        '• Capacity Rating Factors (Kt) per IEEE Std 485-2020 §6.4.3',
      ),
    ).toBeNull();
    expect(statesKtClause('per IEEE Std 485-2020 §6.4.3')).toBe(true);
    expect(statesKtClause('Engineering Notes')).toBe(false);

    // F3 — the whitespace-split case, which is the whole reason the predicates
    // normalise. pdf.js reports text ITEMS, not lines, so it can break "Annex A"
    // across an item boundary; a naive `text.includes("Annex A")` is FALSE here
    // and the retired claim would ship undetected.
    const split = 'IEEE 485-2020 Annex\nA tables';
    expect(split.includes('Annex A')).toBe(false);
    expect(findRetiredIeee485Claim(split)).toBe('Annex A');
  });

  // EBATT-700 (#880 M-2): the aging-factor predicate in a REQUIRED context. Until now
  // it was covered only by the browser leg (`continue-on-error: true`), so a
  // regression could ship with every required check green.
  it('the aging-clause predicate is not vacuous (#880)', () => {
    // Positive: the aging factor with its OWN clause (§6.3.4).
    expect(statesAgingClause('Aging factor per IEEE Std 485-2020 §6.3.4')).toBe(true);
    // The recombined bullet ADR-017 §3.11.1 rules a defect. This sentence
    // satisfies AGING_CLAUSE_PATTERN, so only RECOMBINED_BULLET_PATTERN can make
    // it false — deleting that absence check turns this case red.
    expect(statesAgingClause('Design margin and Aging factor per IEEE Std 485-2020 §6.3.4')).toBe(false);
    // The #880 negative, verbatim: the aging factor paired with the design-margin clause.
    expect(statesAgingClause('Design margin and aging factor per IEEE Std 485-2020 §6.3.3')).toBe(false);
    // The sentence-end window: `[^.]` must not straddle a full stop.
    expect(statesAgingClause('Aging factor applied. See §6.3.4')).toBe(false);
  });
});

/**
 * EBATT-437 Sprint 4 — the §6.4.2 presentation contract on the PAID deliverable.
 *
 * The two calculator variants are covered by render in
 * `src/__tests__/tools/ieee485-section-presentation.test.tsx`. This block is the
 * third surface, and the one the customer procures hardware against: a real
 * `renderToBuffer` + `unpdf` extraction, not a mocked renderer.
 */
describe('EBATT-437 IEEE485PDFReport section-scoped worksheet', () => {
  /**
   * A document whose governing section is a STRICT prefix of the periods —
   * `S* = 2 < N = 4`. The shared fixture cannot express this: its `markerResult`
   * pins `worstCasePeriod: periodCount` on purpose, so that the 40-period
   * pagination sweep keeps every row in-section and its `cumulativeCellSize`
   * marker keeps rendering. Overriding here rather than there is deliberate —
   * moving the shared default a second time would redden that sweep.
   *
   * Period 2 is INSIDE the section and carries a NEGATIVE term: without it the
   * sign leg could pass while the sign was suppressed, because every
   * out-of-section term is dashed rather than printed.
   */
  function partialSectionDocument(): React.ReactElement<DocumentProps> {
    const props = makeIEEE485Props({ loadCount: 4, periodCount: 4 });
    const result = props.ieee485Result;
    if (!result) throw new Error('fixture must carry an ieee485Result');
    return React.createElement(BatteryReport, {
      ...props,
      ieee485Result: {
        ...result,
        worstCasePeriod: 2,
        periods: result.periods.map((p) =>
          p.periodNumber === 2 ? { ...p, cellSizeContribution: -399.19 } : p,
        ),
      },
    }) as React.ReactElement<DocumentProps>;
  }

  it(
    'heads no worksheet column with a whole-duty-cycle claim, and still renders every period',
    async () => {
      // `S* = N = 3` for the shared fixture, so nothing is dashed here: this is
      // the direct proof that the `worstCasePeriod: periodCount` repair in
      // `ieee485-pdf-report-fixture.ts` holds, and simultaneously the
      // non-vacuity anchor for the two absence assertions.
      const text = await renderText(
        ieee485Document({ loadCount: 4, periodCount: 3 }),
      );
      for (let i = 0; i < 3; i += 1) {
        expect(
          text,
          `period ${i + 1} did not render its cumulative marker`,
        ).toContain(periodMarker(i));
      }
      expect(text).not.toContain('t to End');
      expect(text).not.toContain('Worst-case period');
      expect(text).toContain('governing section');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'dashes the out-of-section periods and keeps a negative section term signed',
    async () => {
      const text = await renderText(partialSectionDocument());

      // NON-VACUITY: the two in-section periods must still print their
      // cumulative markers, or the absence checks below mean nothing.
      expect(text, 'period 1 is in-section and must render').toContain(
        periodMarker(0),
      );
      expect(text, 'period 2 is in-section and must render').toContain(
        periodMarker(1),
      );

      // ADR-015 D2 — periods 3 and 4 lie outside S* = 2. Their cumulative
      // markers must be GONE, replaced by the em dash. This is the assertion
      // that a `0.00` regression fails.
      expect(
        text,
        'period 3 is outside the governing section and must not print a cumulative value',
      ).not.toContain(periodMarker(2));
      expect(text).not.toContain(periodMarker(3));
      expect(
        text,
        `@react-pdf did not render the em dash (U+2014) — the D2 marker`,
      ).toContain(IEEE485_OUT_OF_SECTION_CELL);

      // §6.5 steps (c) and (f): the term is signed. The leading minus is the
      // thing this whole item exists to stop the report suppressing.
      expect(
        text,
        'the paid report suppressed the sign on a negative section term',
      ).toMatch(/-\s?399\.19/);
    },
    RENDER_TIMEOUT_MS,
  );
});
