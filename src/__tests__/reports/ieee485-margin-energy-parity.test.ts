/**
 * EBATT-485 (#717) — the paid Battery Report and the paid Calculation Record are
 * ONE deliverable pair for ONE job. This file asserts they agree, by rendering
 * both through the real `@react-pdf` renderer and reading the real text back.
 *
 * WHY NOT A SOURCE-TEXT GUARD. The defect is a property of RENDERED output: at a
 * 1.125 design margin the Report printed `13%` while the Record printed `12.5%`,
 * and at 500 W / 480 min / 48 V the Report printed `5.8 kWh` while the Record
 * printed `5.7 kWh` — same job, same run, next to the same amp-hour figure. A
 * guard that reads the JSX cannot see either disagreement. SPEC §8.2 requires
 * this mechanism specifically; it is the only one in this repo that observes what
 * these two documents actually say.
 *
 * EVERY text case pairs a POSITIVE `toContain` with its absence check, so a
 * truncated extraction fails loudly rather than passing an absence trivially.
 * `renderText` additionally throws on a 0-character extraction
 * (`pdf-render-harness.ts:110-117`).
 *
 * ASSERTION STYLE. The needles are rendered FRAGMENTS, not bare percents. The
 * Report already contains the literal `15%` in its "Typical design margins range
 * from 10% to 15%" note, so `toContain('15%')` would pass there no matter what
 * K_dm rendered, and `not.toContain('13%')` would be satisfied by any `…13%`
 * (e.g. `213%`) in a ~1000-line document full of percentages.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts sets `environment: "node"` globally — but kept as
// a statement of intent: jsdom cannot render @react-pdf documents.)
import React from 'react';
import { describe, it, expect } from 'vitest';
import type { DocumentProps } from '@react-pdf/renderer';
import { RENDER_TIMEOUT_MS, renderText } from './pdf-render-harness';
import { makeCertProps, calculationRecord } from './ieee485-record-fixture';
import { makeIEEE485Props } from './ieee485-pdf-report-fixture';
// NAMED export (IEEE485PDFReport.tsx:270). The DEFAULT export is a different
// component — importing it here would render the wrong document and every
// assertion below would be meaningless.
import { BatteryReport } from '@/components/tools/IEEE485PDFReport';
import { buildSizingResultsRows } from '@/components/tools/IEEE485ComplianceCert';
import type { IEEE485ComplianceCertProps } from '@/components/tools/IEEE485ComplianceCert';

/* ─── Local prop builders ─── */

/*
 * Both builders override the SHARED fixtures locally rather than extending them.
 * `ieee485Document()` takes `{loadCount, periodCount, noteCount}` — there is no
 * parameter for margin, capacity or voltage — and widening
 * `IEEE485FixtureOptions` would move a default the pagination sweeps depend on.
 * The local-override shape is the house precedent:
 * `ieee485-pdf-temperature-copy.test.ts:51-62`.
 *
 * The overrides are LOAD-BEARING, not cosmetic. The shared PDF fixture's margin
 * is 1.1, which renders `10%` under BOTH the old `.toFixed(0)` and the new
 * `marginFactorToPercent` — a parity test on the unmodified fixture would pass
 * before and after the fix and prove nothing.
 */

/**
 * The real Calculation Record at a chosen margin and Ah/V pair.
 *
 * `energyCapacity` is a parameter because it is the field the Record USED to
 * print. Passing the engine's real pre-ceil value for the job under test is what
 * makes the absence checks below falsifiable: a revert of the derivation prints
 * that number, and the failure message names it.
 */
function recordAt(
  margin: number,
  capacity: number,
  voltage: number,
  energyCapacity: number,
): React.ReactElement<DocumentProps> {
  const base = makeCertProps();
  return calculationRecord({
    ...base,
    batterySpecs: { ...base.batterySpecs, capacity, voltage },
    ieee485Result: {
      ...base.ieee485Result,
      designMargin: margin,
      requiredCellCapacity: capacity,
      stringCapacity: capacity,
      energyCapacity,
    },
  });
}

/**
 * The real `BatteryReport`.
 *
 * `periodCount: 0` leaves `ieee485Result` null (a supported production shape,
 * `ieee485-pdf-report-fixture.ts:169`), which selects the SECOND arm of the K_dm
 * ternary — the arm that reads `calculations.capacityFactors.totalMargin`. That
 * is how case 2 reaches it without any further fixture work.
 */
function reportAt(
  margin: number,
  capacity: number,
  voltage: number,
  periodCount = 3,
): React.ReactElement<DocumentProps> {
  const props = makeIEEE485Props({ loadCount: 4, periodCount });
  return React.createElement(BatteryReport, {
    ...props,
    batterySpecs: { ...props.batterySpecs, capacity, voltage },
    ieee485Result: props.ieee485Result
      ? { ...props.ieee485Result, designMargin: margin }
      : null,
  }) as React.ReactElement<DocumentProps>;
}

/** The fixture's own Ah/V pair — 180.5 Ah x 120 V. */
const FIXTURE_AH = 180.5;
const FIXTURE_V = 120;
/** The #717 production case: 500 W / 480 min / 48 V VRLA, ceiled to 120 Ah. */
const PINNED_AH = 120;
const PINNED_V = 48;
/** What the engine returned for that job before #709 (pre-ceil). Kept
 * deliberately stale: it proves the Record ignores `energyCapacity` and derives
 * kWh from the ceiled Ah. */
const PINNED_PRE_CEIL_KWH = 5.7;

/* ─── Margin parity ─── */

describe('EBATT-485: both paid documents render one design-margin precision', () => {
  it(
    'renders a fractional margin as 12.5% in BOTH documents (1.125)',
    async () => {
      const [recordText, reportText] = await Promise.all([
        renderText(recordAt(1.125, FIXTURE_AH, FIXTURE_V, 21.7)),
        renderText(reportAt(1.125, FIXTURE_AH, FIXTURE_V)),
      ]);

      // The Record's Method bullet, produced by `formatDesignMarginNote`.
      expect(recordText).toContain('Design margin 12.5% applied per');
      // The Report's K_dm sentence, ternary arm 1.
      expect(reportText).toContain('K_dm = Design margin (12.5%)');
      // The pre-fix value must be gone, or this passes on a half-fix.
      expect(reportText).not.toContain('K_dm = Design margin (13%)');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'converts the SECOND ternary arm too (no ieee485Result: 1.375 -> 37.5%)',
    async () => {
      // Arm 2 reads `calculations.capacityFactors.totalMargin`, which the shared
      // fixture sets to 1.375. `.toFixed(0)` rendered `38%`. Converting only arm 1
      // would leave one sentence whose precision depends on which arm fires — the
      // exact defect class this spec closes (SPEC §1.5 D3).
      const reportText = await renderText(
        reportAt(1.125, FIXTURE_AH, FIXTURE_V, 0),
      );

      expect(reportText).toContain('K_dm = Design margin (37.5%)');
      expect(reportText).not.toContain('K_dm = Design margin (38%)');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'renders an integer margin without a trailing zero (1.15 -> 15%, never 15.0%)',
    async () => {
      const [recordText, reportText] = await Promise.all([
        renderText(recordAt(1.15, FIXTURE_AH, FIXTURE_V, 21.7)),
        renderText(reportAt(1.15, FIXTURE_AH, FIXTURE_V)),
      ]);

      expect(recordText).toContain('Design margin 15% applied per');
      expect(reportText).toContain('K_dm = Design margin (15%)');
      // `.toFixed(1)` is the regression this pins: it would re-print `15.0%` on
      // the commonest margin there is. Never reintroduce it on a margin display.
      expect(recordText).not.toContain('15.0%');
    },
    RENDER_TIMEOUT_MS,
  );
});

/* ─── Energy parity ─── */

describe('EBATT-485: both paid documents render one kWh figure', () => {
  it(
    'agrees on the pinned production case (120 Ah x 48 V -> 5.8 kWh)',
    async () => {
      const [recordText, reportText] = await Promise.all([
        renderText(recordAt(1.15, PINNED_AH, PINNED_V, PINNED_PRE_CEIL_KWH)),
        renderText(reportAt(1.15, PINNED_AH, PINNED_V)),
      ]);

      expect(recordText).toContain('5.8 kWh');
      expect(reportText).toContain('5.8 kWh');
      // The engine's PRE-ceil value before #709 (the API now emits 5.8); neither
      // paid document may print it, because both print the CEILED 120 Ah it
      // disagrees with.
      expect(recordText).not.toContain('5.7 kWh');
      expect(reportText).not.toContain('5.7 kWh');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'CONTROL: the common case does not move (180.5 Ah x 120 V -> 21.7 kWh)',
    async () => {
      // 180.5 x 120 / 1000 = 21.66 -> 21.7, which equals the engine's own
      // `energyCapacity` for this fixture. This case passes BEFORE the change too.
      // It is a control, not acceptance: it proves the new derivation does not
      // move the common case, and on its own it proves nothing about #717.
      const [recordText, reportText] = await Promise.all([
        renderText(recordAt(1.15, FIXTURE_AH, FIXTURE_V, 21.7)),
        renderText(reportAt(1.15, FIXTURE_AH, FIXTURE_V)),
      ]);

      expect(recordText).toContain('21.7 kWh');
      expect(reportText).toContain('21.7 kWh');
    },
    RENDER_TIMEOUT_MS,
  );
});

/* ─── Intra-document consistency (SPEC §1.5 D4) ─── */

describe('EBATT-485: the Calculation Record agrees with itself', () => {
  const specsAt = (
    capacity: number,
    voltage: number,
  ): IEEE485ComplianceCertProps['batterySpecs'] => ({
    ...makeCertProps().batterySpecs,
    capacity,
    voltage,
  });

  /** `123.4 Ah` / `5.8 kWh` -> 123.4 / 5.8. Throws rather than return NaN. */
  const numberIn = (value: string | number, unit: string): number => {
    const match = String(value).match(/^(-?[\d.]+) /);
    expect(match, `row value ${JSON.stringify(value)} is not "<number> ${unit}"`)
      .not.toBeNull();
    return Number(match![1]);
  };

  it('String Capacity x system voltage / 1000 equals its own Energy Capacity row', () => {
    // Asserted on the BUILDER's output rather than on extracted text so the
    // failure message names the defect. Before the fix the Record printed a
    // ceiled 120.0 Ah beside a pre-ceil 5.7 kWh: 120 x 48 / 1000 = 5.8 != 5.7.
    const rows = buildSizingResultsRows(
      specsAt(PINNED_AH, PINNED_V),
      { ...makeCertProps().ieee485Result, requiredCellCapacity: PINNED_AH,
        stringCapacity: PINNED_AH, energyCapacity: PINNED_PRE_CEIL_KWH },
    );

    const ah = numberIn(rows[2].value, 'Ah');
    const kwh = numberIn(rows[3].value, 'kWh');
    expect(rows[2].parameter).toBe('String Capacity');
    expect(rows[3].parameter).toBe('Energy Capacity');
    expect(Math.round((ah * PINNED_V) / 100) / 10).toBe(kwh);
  });

  it('still returns exactly 7 rows (the index-consumption contract)', () => {
    // `buildSizingResultsRows` is consumed by index (`rows[4]`, `rows[5]`…), as
    // IEEE485ComplianceCert.tsx:103-106 records. This spec changed one row's
    // VALUE and added no row; an eighth would shift every index-keyed assertion.
    const rows = buildSizingResultsRows(
      specsAt(FIXTURE_AH, FIXTURE_V),
      makeCertProps().ieee485Result,
    );
    expect(rows).toHaveLength(7);
  });
});
