/**
 * EBATT-429 Sprint 3 — do the three surfaces this sprint converted to
 * `wrap={sectionWrap(n)}` still render everything their own props say they must?
 *
 * The conversion makes five, three and three sections respectively ATOMIC. That
 * is the fix for the page-boundary drop, but the same prop is also how a
 * section gets CLAMPED to one page with its overflow drawn off the sheet if the
 * threshold model is ever wrong for one of them. These cases are the check that
 * the conversion cost nothing: render the real document from a real props
 * fixture and demand every string the document's own builders produce.
 *
 * WHAT THEY PROVE AND WHAT THEY DO NOT. Content completeness — not polarity.
 * Each document renders at its own fixed geometry, which need not place a
 * section inside the measured drop band, so inverting `sectionWrap` would
 * likely leave all three GREEN. The polarity guard is the swept case in
 * `./report-section-threshold.test.ts`, which since Sprint 3 renders with
 * `sectionWrap(count)` rather than a hardcoded `false`. Do not read these three
 * as polarity coverage.
 *
 * WHY THEY CANNOT PASS VACUOUSLY. Every expectation is a POSITIVE substring
 * check derived from the same builder the document renders from, so an empty or
 * truncated extraction reports every string missing and fails loudly — there is
 * no absence-only assertion here to pass over "". `renderText` additionally
 * throws by construction on a 0-character extraction. Each case also pins the
 * row counts its fixture is supposed to produce, so a fixture edited back onto
 * the short branches fails instead of quietly testing less.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts already sets `environment: "node"` globally —
// but kept as a statement of intent: jsdom cannot render @react-pdf documents.)
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

// EBATT-462 Sprint 5a. `dc-system/tables.ts:8` carries `import 'server-only'`,
// which throws outside a react-server condition; the drift assertion in the
// Sprint 5a block below imports `temperatureCorrectionNoticeFor` from it. Same
// mock and same reason as dc-system-characterization.test.ts:16-19. None of the
// three PDF surfaces rendered here imports `server-only`, so this is inert for
// T11/T12/T13 — confirmed by running the whole file, not assumed.
vi.mock('server-only', () => ({}));

import { RENDER_TIMEOUT_MS, renderText } from './pdf-render-harness';
import {
  buildPartyRows,
  buildPricingRows,
  buildTermsRows,
} from '@/components/quotes/PurchaseOrderPDF';
import {
  buildRoomParamsRows,
  buildVentilationResultsRows,
} from '@/components/tools/EN50272ComplianceCert';
import {
  buildRequirementRows,
  buildRecommendationFields,
  buildRecommendedSystemsLineBudget,
  RECOMMENDATION_CARD_TITLE_LINES,
  RECOMMENDATION_CARD_EMPTY_LINES,
  PRICING_DISCLAIMER,
  PRICING_DISCLAIMER_LINES,
  TEMPERATURE_NOTICE_LINES,
  NO_CANDIDATE_TEXT,
} from '@/components/tools/DcSystemConfigReportPDF';
import { temperatureCorrectionNoticeFor } from '@/lib/calculations/server/dc-system/tables';
import { sectionWrap, MAX_ATOMIC_SECTION_ROWS } from '@/lib/reports/components';
import type { DcRecommendOptionPayload } from '@/lib/dc-systems/types';
import type { ExpectedSection } from './report-surfaces-fixtures';
import {
  makePurchaseOrderProps,
  purchaseOrderDocument,
  expectedPurchaseOrderStrings,
  makeEN50272Props,
  en50272Document,
  expectedEN50272Strings,
  makeHydrogenVentingProps,
  hydrogenReportDocument,
} from './report-surfaces-fixtures';
import {
  makeDcSystemProps,
  makeDcSystemPropsWithSubFloorNotice,
  dcSystemDocument,
  expectedDcSystemStrings,
  SUB_FLOOR_NOTICE,
} from './dc-system-report-fixture';

/** Assert every derived string survived into the rendered text, naming its section. */
function expectAllPresent(document: string, text: string, expected: ExpectedSection[]): void {
  // EBATT-429 Sprint 8 — NON-VACUITY, at BOTH levels. The `.toEqual([])` below
  // is an absence-only assertion, so it passes over two empty inputs: `expected`
  // itself being empty, and any single section deriving no strings. Either way
  // `missingBySection` is `[]` and the test goes green over a document whose
  // content silently vanished. Guarding only the outer level leaves the inner
  // one — a per-section oracle that cannot fail on the section it names.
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

describe('EBATT-429 Sprint 3 converted report surfaces', () => {
  // T11 — PurchaseOrderPDF, all five sections now atomic.
  it(
    'renders every derived string of all five Purchase Order sections',
    async () => {
      const props = makePurchaseOrderProps();

      // Non-vacuity pins: the fixture must be on the LONG branch of every
      // conditional builder, otherwise the oracle silently covers fewer rows.
      expect(buildPricingRows(props.response), 'fixture lost its shipping fields').toHaveLength(7);
      expect(buildTermsRows(props.response), 'fixture fell back to the one-row terms stub').toHaveLength(5);
      expect(
        buildPartyRows(
          props.buyerName,
          props.buyerEmail,
          props.manufacturerCompanyName,
          props.manufacturerEmail,
        ),
        'fixture lost its manufacturer email',
      ).toHaveLength(4);

      const text = await renderText(purchaseOrderDocument(props));
      expectAllPresent('the Purchase Order', text, expectedPurchaseOrderStrings(props));
    },
    RENDER_TIMEOUT_MS,
  );

  // T12 — EN50272ComplianceCert. Three sections are atomic as of this sprint;
  // the Compliance Checklist is deliberately still at the `wrap` default
  // (prose geometry — see the call-site comment), and its recommendations are
  // asserted here so a future conversion that clamps them fails.
  it(
    'renders every derived string of the EN 50272-2 certificate, recommendations included',
    async () => {
      const props = makeEN50272Props();

      expect(buildRoomParamsRows(props.roomParams), 'fixture lost the natural-ventilation branch').toHaveLength(6);
      expect(
        buildVentilationResultsRows(props.results),
        'fixture lost the forced-flow branch',
      ).toHaveLength(6);
      expect(
        props.results.recommendations.length,
        'an empty recommendations array makes the checklist leg of this oracle vacuous',
      ).toBeGreaterThan(0);

      const text = await renderText(en50272Document(props));
      expectAllPresent('the EN 50272-2 certificate', text, expectedEN50272Strings(props));
    },
    RENDER_TIMEOUT_MS,
  );

  // T13 — DcSystemConfigReportPDF. Both recommendation cards populated so the
  // section renders its widest branch.
  it(
    'renders every derived string of the DC system configuration report',
    async () => {
      const props = makeDcSystemProps();

      expect(props.cheapest, 'both cards must be populated for the widest branch').not.toBeNull();
      expect(props.smallest, 'both cards must be populated for the widest branch').not.toBeNull();

      const text = await renderText(dcSystemDocument(props));
      expectAllPresent('the DC system configuration report', text, expectedDcSystemStrings(props));

      // EBATT-462 Sprint 5a. This fixture carries no `warnings`, so the sub-floor
      // disclosure must be absent — no empty box, no orphan prose. Attached HERE
      // rather than to a case of its own precisely because of this file's
      // docblock: an absence-only assertion passes over "". The positive
      // expectations above have already proved this extraction non-vacuous.
      expect(props.requirement.warnings, 'the no-notice branch is the point of T13').toBeUndefined();
      expect(text).not.toContain('clamped');

      // EBATT-709 — both fixture picks are 2019-2020, so each box prints the
      // price-on-request field and never a landed cost (spec case 3). POSITIVE
      // first, inside the case whose extraction is already proved non-vacuous.
      expect(text).toContain('Price on request · 2019-2020');
      expect(text).not.toContain('Indicative Landed Cost');
    },
    RENDER_TIMEOUT_MS,
  );

  // EBATT-678 Sprint 4, case 10 — the pricing note names the vintages of both
  // systems shown. The expected value is a LITERAL and the absence marker is the
  // shipped constant (A8: the fixture and T13 stay unedited; this case must not
  // compute its expectation with the function under test).
  it(
    'renders the vintages of both shown systems in the pricing note',
    async () => {
      const props = makeDcSystemProps();
      const mixed = {
        ...props,
        // Both cards populated by the fixture; give the second a different vintage.
        smallest: { ...props.cheapest!, dataVintage: '2026' },
      };
      const text = await renderText(dcSystemDocument(mixed));
      expect(text).toContain(
        'Vendor catalog data is 2019–2020 and 2026 vintage; all pricing is indicative.',
      );
      expect(text).not.toContain(PRICING_DISCLAIMER);
    },
    RENDER_TIMEOUT_MS,
  );
});

/**
 * EBATT-819 Sprint 2 / EBATT-821 Sprint 3 — Claim ↔ Effect. The PDF and the
 * certificate both used to attribute the 100 cm² aperture floor to EN 50272-2
 * as an unsourced figure ("minimum (EN 50272-2)", "maintained for safety").
 * These cases render the real documents and require the replacement copy, so a
 * source grep cannot satisfy the spec's test clause.
 *
 * SUPERSCRIPT CHARACTERS ARE NOT ASSUMED. `²` may not survive renderToBuffer +
 * unpdf, so the positive needles are ASCII fragments of the OD-1 sentence
 * ("as its own floor", "sets no minimum"); "no recorded source" is now
 * absence-only on both surfaces.
 */
describe("EBATT-819/821 — the 100 cm² floor is disclosed as eBatt's own", () => {
  it(
    'renders the eBatt floor disclosure in the hydrogen venting PDF',
    async () => {
      const props = makeHydrogenVentingProps();
      // Non-vacuity: the fixture reports the floor itself and the compliant branch.
      expect(props.results.apertureArea).toBe('100.0');
      expect(props.results.isCompliant).toBe(true);

      const text = await renderText(hydrogenReportDocument(props));
      expect(text).toContain('as its own floor');
      expect(text).toContain('sets no minimum');
      expect(text).not.toContain('no recorded source');
      expect(text).not.toContain('Target H2 Concentration');
      expect(text).not.toContain('maintained for safety');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders the floor disclosure, capacity basis and margin label on the certificate',
    async () => {
      const props = makeEN50272Props();
      const text = await renderText(en50272Document(props));
      expect(text).toContain('as its own floor');
      expect(text).toContain('sets no minimum');
      expect(text).toContain('Capacity C10');
      expect(text).not.toContain('no recorded source');

      const marginRow = buildVentilationResultsRows(props.results).find(
        (r) => r.parameter === 'Safety Margin (vs eBatt floor)',
      );
      expect(marginRow?.value).toBe('5.0%');

      const nicad = makeEN50272Props({
        batteryParams: { ...props.batteryParams, batteryType: 'NiCad' },
      });
      const nicadText = await renderText(en50272Document(nicad));
      expect(nicadText).toContain('Capacity C5');
      expect(nicadText).toContain('as its own floor');
    },
    RENDER_TIMEOUT_MS,
  );
});

/**
 * EBATT-821 Sprint 3 — the PDF names the chemistry's cl. 8.2 capacity basis and
 * prints the floored cl. 8.3 figure (max(100, 28·Q), amendment 3) only when the
 * calculators actually applied eBatt's stack-effect method. The absence half of
 * the stack case keeps the conditional conditional: the default fixture must not
 * print the eBatt-method sentence.
 */
describe('EBATT-821 Sprint 3 — the PDF labels the C5 basis and the floored stack figure', () => {
  it(
    'prints the C5 basis for a NiCad battery',
    async () => {
      const base = makeHydrogenVentingProps();
      const nicad = makeHydrogenVentingProps({
        batteryParams: { ...base.batteryParams, batteryType: 'NiCad' },
      });
      const text = await renderText(hydrogenReportDocument(nicad));
      expect(text).toContain('Battery Capacity (C5)');
      expect(text).toContain('× C5 /');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders the floored cl. 8.3 figure and the stack-effect note only when applied',
    async () => {
      const base = makeHydrogenVentingProps();
      const stacked = makeHydrogenVentingProps({
        results: {
          ...base.results,
          stackEffectApplied: true,
          standardApertureArea: '120.0',
        },
      });

      const stackedText = await renderText(hydrogenReportDocument(stacked));
      expect(stackedText).toContain('Reported aperture: 100.0 cm');
      expect(stackedText).toContain("with eBatt's 100 cm");
      expect(stackedText).toContain('120.0 cm');
      expect(stackedText).toContain('eBatt method beyond EN 50272-2 (stack effect)');

      const plainText = await renderText(hydrogenReportDocument(base));
      expect(plainText).toContain('Reported aperture: 100.0 cm');
      expect(plainText).not.toContain("with eBatt's 100 cm");
      expect(plainText).not.toContain('eBatt method beyond EN 50272-2');
    },
    RENDER_TIMEOUT_MS,
  );
});

/**
 * EBATT-462 Sprint 5a — the sub-floor temperature disclosure reaches the PDF.
 *
 * Sprints 1–4 built the chain (Table 1 floor → engine `warnings` → the
 * on-screen panel); the customer-facing report was the one surface still
 * dropping it. The factor is CLAMPED below 4.4 °C and is not an IEEE 485
 * conformant value, so a report that prints the clamped number without the
 * notice states a conformance the standard does not grant.
 */
describe('EBATT-462 Sprint 5a — the DC system report carries the sub-floor disclosure', () => {
  // Case 14.
  it(
    'renders the sub-floor temperature disclosure in the DC system configuration report',
    async () => {
      const props = makeDcSystemPropsWithSubFloorNotice();

      // Non-vacuity: the fixture must actually carry a notice, and it must be the
      // SHIPPED notice — not a copy that has drifted away from the engine.
      expect(props.requirement.warnings, 'fixture lost its sub-floor notice').toHaveLength(1);
      expect(SUB_FLOOR_NOTICE).toBe(temperatureCorrectionNoticeFor(-5));

      // Spec case 13: the disclosure QUALIFIES the factor, it never replaces it.
      // The table is unchanged in row count and order.
      const rows = buildRequirementRows(props.requirement);
      expect(rows).toHaveLength(9);
      expect(rows[8].metric).toBe('Temperature Correction Factor');
      expect(rows[8].value).toBe('1.3');

      const text = await renderText(dcSystemDocument(props));
      expectAllPresent(
        'the sub-floor DC system configuration report',
        text,
        expectedDcSystemStrings(props),
      );
    },
    RENDER_TIMEOUT_MS,
  );

  // Case 15 — the line budget (D2). `MAX_ATOMIC_SECTION_ROWS` is calibrated in
  // one-line table ROWS and explicitly does not model prose
  // (components.tsx:110-113), so a section that gained a ~330-character notice
  // would otherwise be under-counted — the direction that clamps content off
  // the sheet. This pins the over-count instead.
  it('keeps the Sizing Requirement section atomic with one notice added', () => {
    const rows = buildRequirementRows(makeDcSystemProps().requirement);
    expect(rows).toHaveLength(9);
    expect(TEMPERATURE_NOTICE_LINES, 'a zero budget would make every sum below trivial')
      .toBeGreaterThan(0);

    const withNotice = rows.length + TEMPERATURE_NOTICE_LINES;
    expect(withNotice, `budget ${withNotice} vs threshold ${MAX_ATOMIC_SECTION_ROWS}`)
      .toBeLessThanOrEqual(MAX_ATOMIC_SECTION_ROWS);
    // If this ever flips to true the section starts SPLITTING, and this is the
    // place that says so out loud rather than it being discovered in a PDF.
    expect(sectionWrap(withNotice)).toBe(false);
  });
});

/**
 * EBATT-429 Sprint 10 (R-6). These are ABSOLUTE pins in the §8.0(b) sense, NOT
 * render-binding — §8.0's render-binding requirement is about the POLARITY of
 * `sectionWrap`, already pinned by the swept render arms in
 * `./report-section-threshold.test.ts`. The real control for R-6 is the
 * derivation itself in `buildRecommendedSystemsLineBudget`, which removes the
 * drift structurally; these cases exist to make that structure visible and to
 * redden if someone reverts it to a literal.
 *
 * OBSERVED RED — and which control actually produces it. The Sprint 10 plan
 * §1.3 prescribed "add a 7th field to `buildRecommendationFields` → expect
 * RED". Measured: that comes back GREEN, and it is CORRECT that it does. Both
 * sides of every assertion below derive from the same producer, so a 7th field
 * moves the expectation and the budget together — which is the property R-6
 * asked for, not a hole in the pin. The control that exercises these
 * assertions is REINTRODUCTION of the defect (spec §5 Sprint 3 case 0a's
 * method): re-literalise the populated-card term inside
 * `buildRecommendedSystemsLineBudget` AND add a 7th field, so the budget and
 * its producer actually diverge. Measured on this branch:
 *
 *   literal `7` + 7 fields  → RED: "expected 16 to be 18" at the
 *                             `2 * perCard + PRICING_DISCLAIMER_LINES`
 *                             assertion (1 failed | 4 passed)
 *   literal `7` + 6 fields  → GREEN (no divergence exists yet — this is the
 *                             exact latent state R-6 removed)
 *   derived     + 6 fields  → GREEN (shipped state, 5 passed)
 *
 * So these pins detect divergence between the budget and its producer, not the
 * mere presence of a 7th field. With the derivation in place that divergence
 * cannot arise; the pins redden if the derivation is reverted and then drifts.
 */
describe('EBATT-429 Sprint 10 — the Recommended Systems line budget tracks its producer', () => {
  it('derives the populated-card term from buildRecommendationFields, not a literal', () => {
    const props = makeDcSystemProps();
    const rec = props.cheapest;
    expect(rec, 'fixture must populate the cheapest card').not.toBeNull();

    const fields = buildRecommendationFields(rec!, new Date('2026-11-14T00:00:00Z'));
    expect(fields.length, 'non-vacuity: an empty builder would make every sum below trivial')
      .toBeGreaterThan(0);

    // Two populated cards, computed from the live builder — never from `7`.
    const perCard = RECOMMENDATION_CARD_TITLE_LINES + fields.length;
    expect(buildRecommendedSystemsLineBudget([{ rec: rec! }, { rec: rec! }], new Date('2026-11-14T00:00:00Z')))
      .toBe(2 * perCard + PRICING_DISCLAIMER_LINES);

    // The null branch, so the empty-card term is not silently skipped.
    expect(buildRecommendedSystemsLineBudget([{ rec: rec! }, { rec: null }], new Date('2026-11-14T00:00:00Z')))
      .toBe(perCard + RECOMMENDATION_CARD_EMPTY_LINES + PRICING_DISCLAIMER_LINES);
  });

  it('keeps the widest branch atomic with the headroom the docblock claims', () => {
    const props = makeDcSystemProps();
    const widest = buildRecommendedSystemsLineBudget([
      { rec: props.cheapest! },
      { rec: props.smallest! },
    ], new Date('2026-11-14T00:00:00Z'));
    expect(widest).toBeGreaterThan(0);
    // Polarity is pinned in ./report-section-threshold.test.ts; this asserts the
    // BUDGET still lands on the atomic side, which is what R-6 protects.
    expect(sectionWrap(widest), `budget ${widest} vs threshold ${MAX_ATOMIC_SECTION_ROWS}`)
      .toBe(false);
    expect(widest).toBeLessThan(MAX_ATOMIC_SECTION_ROWS);
  });
});

describe('EBATT-703 — a null pick states the price, never that no candidate exists', () => {
  it('NO_CANDIDATE_TEXT claims no current price, not no candidate', () => {
    expect(NO_CANDIDATE_TEXT).not.toContain('No candidate');
    expect(NO_CANDIDATE_TEXT).toContain('current catalogue price');
  });
});

/** EBATT-709 — the price keys a price-on-request pick must not carry at either level. */
const PRICE_KEYS = [
  'estimatedLandedCost',
  'landedCostCurrency',
  'landedCostCurrencyConversion',
  'deliveryCostFactor',
  'priceIndicative',
] as const;

/** The true unpriced variant, built from the aged priced fixture (test-only cast). */
function withoutPriceKeys(priced: DcRecommendOptionPayload): DcRecommendOptionPayload {
  const out: Record<string, unknown> = { ...priced, priceOnRequest: true };
  for (const key of PRICE_KEYS) delete out[key];
  const system: Record<string, unknown> = { ...priced.system };
  delete system.totalPrice;
  delete system.currencyType;
  out.system = system;
  return out as unknown as DcRecommendOptionPayload;
}

describe('EBATT-709 — the DCSC PDF price field applies OD-37 at the report clock', () => {
  const asOf = new Date('2026-11-14T00:00:00Z');

  it('prints an unpriced or aged pick as price on request and a fresh pick as landed cost', () => {
    const aged = makeDcSystemProps().cheapest!;

    const unpriced = buildRecommendationFields(withoutPriceKeys(aged), asOf);
    expect(unpriced).toHaveLength(7);
    expect(unpriced[5]).toEqual({ label: 'Price', value: 'Price on request · 2019-2020' });

    // A stored priced pick whose vintage has aged is withheld at read time.
    const agedPriced = buildRecommendationFields(aged, asOf);
    expect(agedPriced).toHaveLength(7);
    expect(agedPriced[5]).toEqual({ label: 'Price', value: 'Price on request · 2019-2020' });

    // A current-vintage pick keeps today's field, byte-identical.
    const fresh = { ...aged, dataVintage: '2026' };
    expect(buildRecommendationFields(fresh, asOf)[5]).toEqual({
      label: 'Indicative Landed Cost',
      value: '12500 USD',
    });
  });
});

/**
 * EBATT-822 Sprint 2 — the hydrogen venting PDF prints the EN 50272-2:2001
 * cl. 8.7 / Annex B safety distance d when the result carries it, as its own
 * line beside (never instead of) the equivalent circular opening diameter.
 * ASCII needles only: `²`/`π` need not survive renderToBuffer + unpdf.
 */
describe('EBATT-822 Sprint 2 — the PDF prints the safety distance d', () => {
  it(
    'prints the cl. 8.7 safety distance beside the equivalent diameter',
    async () => {
      const base = makeHydrogenVentingProps();
      const props = {
        ...base,
        results: { ...base.results, safetyDistanceMm: '288' },
      };
      const text = await renderText(hydrogenReportDocument(props));
      expect(text).toContain('Safety distance d');
      expect(text).toContain('cl. 8.7, Annex B');
      expect(text).toContain('288 mm');
      expect(text).toContain('multiply by the cube root of N');
      expect(text).toContain('Equivalent circular opening diameter');
      expect(text).toContain('sqrt(A /');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'omits the safety distance when the result predates the field',
    async () => {
      const props = makeHydrogenVentingProps();
      const text = await renderText(hydrogenReportDocument(props));
      expect(text).not.toContain('Safety distance d');
    },
    RENDER_TIMEOUT_MS,
  );
});

/**
 * EBATT-824 Sprint 2 — Claim ↔ Effect. The PDF badge and the certificate badge
 * print the linked verification claim, and the certificate statement no longer
 * certifies that the design "meets the requirements" (no automated check in this
 * programme establishes that). ASCII halves only: the em dash need not survive
 * renderToBuffer + unpdf.
 */
describe('EBATT-824 Sprint 2 — the PDF and certificate print the linked verification claim', () => {
  it(
    'prints the claim on a compliant PDF badge and REVIEW REQUIRED otherwise',
    async () => {
      const compliant = await renderText(hydrogenReportDocument(makeHydrogenVentingProps()));
      expect(compliant).toContain('Calculated per EN 50272-2:2001');
      expect(compliant).toContain('verified against 10 worked cases');
      expect(compliant).not.toContain('EN 50272-2 COMPLIANT');

      const base = makeHydrogenVentingProps();
      const nonCompliant = await renderText(
        hydrogenReportDocument({
          ...base,
          results: { ...base.results, isCompliant: false },
        }),
      );
      expect(nonCompliant).toContain('REVIEW REQUIRED');
      expect(nonCompliant).not.toContain('verified against 10 worked cases');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'prints the claim and the verification-record link on a compliant certificate',
    async () => {
      const text = await renderText(en50272Document(makeEN50272Props()));
      expect(text).toContain('Calculated per EN 50272-2:2001');
      expect(text).toContain('verified against 10 worked cases');
      expect(text).toContain('verification record');
      expect(text).not.toContain('meets the requirements of EN 50272-2');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'prints REVIEW REQUIRED on a non-compliant certificate with neither the claim nor the removed statement',
    async () => {
      const base = makeEN50272Props();
      const text = await renderText(
        en50272Document({
          ...base,
          results: { ...base.results, isCompliant: false },
        }),
      );
      expect(text).toContain('REVIEW REQUIRED');
      expect(text).not.toContain('verified against 10 worked cases');
      expect(text).not.toContain('meets the requirements');
    },
    RENDER_TIMEOUT_MS,
  );
});

/**
 * EBATT-825 (claim-accuracy OD-2) — the two checklist rows the calculation does
 * not establish print a neutral statement, not a fixed ✓. Case 6 of the plan
 * (row-scoped glyph polarity) is deliberately absent: the Phase 1.0 measurement
 * found renderToBuffer + unpdf drops ✓, ✗ and ≥ from the extraction (the em dash
 * survives), so the source-level mark guard below is the polarity proof.
 */
describe('EBATT-825 — the uncomputed checklist rows are neutral statements', () => {
  const NEUTRAL_ASCII = [
    'Install ventilation of at least Q to keep hydrogen below 4% (cl. 8.2)',
    'confirm on site',
    'Confirm the ventilation type suits the room',
    'not assessed by this calculator',
  ];
  const OLD_ROWS = [
    'Hydrogen concentration maintained below 4% LEL',
    'Ventilation type appropriate for room configuration',
  ];

  it(
    'prints the two neutral sentences on compliant and non-compliant certificates',
    async () => {
      const base = makeEN50272Props();
      const compliant = await renderText(en50272Document(base));
      for (const part of NEUTRAL_ASCII) expect(compliant).toContain(part);
      expect(compliant).toContain('Aperture area');
      for (const old of OLD_ROWS) expect(compliant).not.toContain(old);

      const nonCompliant = await renderText(
        en50272Document({
          ...base,
          results: { ...base.results, isCompliant: false },
        }),
      );
      expect(nonCompliant).toContain('REVIEW REQUIRED');
      for (const part of NEUTRAL_ASCII) expect(nonCompliant).toContain(part);
      for (const old of OLD_ROWS) expect(nonCompliant).not.toContain(old);
    },
    RENDER_TIMEOUT_MS,
  );

  it('pins the neutral marks in source: three em-dash rows, two computed ✓ rows, no aperture verdict', () => {
    const src = readFileSync(
      join(process.cwd(), 'src/components/tools/EN50272ComplianceCert.tsx'),
      'utf-8',
    );
    const count = (needle: string): number => src.split(needle).length - 1;

    expect(src).toContain('{NEUTRAL_HYDROGEN_CONCENTRATION_ROW}');
    expect(src).toContain('{NEUTRAL_VENTILATION_TYPE_ROW}');
    expect(count('<Text style={certStyles.noteBullet}>—</Text>')).toBe(3);
    expect(count('<Text style={certStyles.checkMark}>✓</Text>')).toBe(2);
    for (const old of OLD_ROWS) expect(src).not.toContain(old);

    // EBATT-BUGFIX-2628: the Qh2 row carries the OD-3 note, wired from the copy module.
    expect(src).toContain('`Hydrogen Production Rate — ${HYDROGEN_PRODUCTION_NOTE}`');

    // EBATT-BUGFIX-2628: the aperture row states the formula and carries no verdict glyph.
    // Row-scoped, because renderToBuffer + unpdf DROPS ✓/✗/≥ and a rendered absence
    // assertion would pass over the empty string (see this file's docblock at :603-609).
    const apertureRow = src.slice(
      src.indexOf('Aperture area:'),
      src.indexOf('{NEUTRAL_HYDROGEN_CONCENTRATION_ROW}'),
    );
    expect(apertureRow).toContain("A = max(28·Q, eBatt's 100 cm² floor)");
    expect(apertureRow).toContain('${APERTURE_FLOOR_NOTE}');
    expect(apertureRow).not.toMatch(/[✓✗]/);
    expect(apertureRow).not.toContain('checkMark');
    expect(apertureRow).not.toContain('crossMark');
    expect(src).not.toContain('apertureCheck');
    expect(src).not.toContain('MINIMUM_APERTURE_CM2');
    expect(src).not.toContain('certStyles.crossMark');
  });
});

describe('EBATT-BUGFIX-2628 — the certificate labels Qh2 and states the aperture formula without a verdict', () => {
  it(
    'prints the f_s = 5 note on the Qh2 row and the max() formula on the aperture row',
    async () => {
      const props = makeEN50272Props();
      // Non-vacuity: the fixture is a real, non-floor aperture and the compliant branch.
      expect(props.results.apertureArea).toBe('105.0');
      expect(props.results.isCompliant).toBe(true);

      const text = await renderText(en50272Document(props));
      expect(text).toContain('f_s = 5');
      expect(text).toContain('not the expected hydrogen generation');
      expect(text).toContain('Aperture area:');
      expect(text).toContain('A = max(28');
      expect(text).toContain("eBatt's 100 cm");
      expect(text).toContain('as its own floor');
      expect(text).toContain('sets no minimum');
      // The deleted verdict row printed the value with a ≥/< verdict; this row prints
      // the formula and no value, so the old prefix is gone. (The glyph itself is
      // dropped by the extractor — the source-scoped case above is the polarity proof.)
      expect(text).not.toContain('Aperture area 105.0');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'shows the status on both compliant and non-compliant renders with the new rows',
    async () => {
      const base = makeEN50272Props();
      const compliant = await renderText(en50272Document(base));
      expect(compliant).toContain('Calculated per EN 50272-2:2001');
      expect(compliant).toContain('f_s = 5');
      expect(compliant).toContain('A = max(28');

      const nonCompliant = await renderText(
        en50272Document({ ...base, results: { ...base.results, isCompliant: false } }),
      );
      expect(nonCompliant).toContain('REVIEW REQUIRED');
      expect(nonCompliant).not.toContain('verified against 10 worked cases');
      expect(nonCompliant).toContain('f_s = 5');
      expect(nonCompliant).toContain('A = max(28');
    },
    RENDER_TIMEOUT_MS,
  );
});
