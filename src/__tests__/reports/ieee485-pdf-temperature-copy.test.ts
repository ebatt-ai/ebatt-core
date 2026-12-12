/**
 * EBATT-461 Sprint 4a (review round 2) — §1.1's temperature copy, as the paying
 * customer actually reads it.
 *
 * WHY THIS FILE EXISTS. `ieee485-pdf-claim-parity.test.ts` is static-source by
 * construction, so it can pin which sentences EXIST in the JSX and which gate
 * guards them, but it cannot observe which sentence a given sizing temperature
 * actually renders. Every PDF fixture in the repo sizes at 20 °C, so nothing
 * executed the below-4.4 °C branch — which is precisely how §1.1 shipped a
 * two-way `< 25` gate that told a customer at 0 °C the CLAMPED 1.300 had been
 * "read from IEEE 485-2020 §6.3.2 Table 1, interpolated linearly", four lines
 * above its own disclosure that the value "is not an IEEE 485 value".
 *
 * `evaluateTemperatureCorrection` (`temperature-correction.ts:117-123`) returns
 * `{ factor: TABLE_MIN_FACTOR, basis: 'clamped-below-table', outsideStandard:
 * true }` BEFORE the table scan at `:126-147` runs, so on that path no row is
 * read and nothing is interpolated. This file renders the real document at all
 * three temperatures the evaluator distinguishes and reads the text back.
 *
 * SCOPED TO §1.1, NOT THE WHOLE DOCUMENT. "Table 1" legitimately appears in
 * §1.1's scoping sentence ("Table 1 is scoped to cells of nominal 1.215 s.g.")
 * at every temperature, and elsewhere in a ~1000-line report. The absence
 * assertions below therefore target the ATTRIBUTION phrases ("read from", and
 * "interpolat") inside the §1.1 slice, which is what the clamped path may not
 * claim.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts sets `environment: "node"` globally — but kept
// as a statement of intent: jsdom cannot render @react-pdf documents.)
import React from 'react';
import { describe, it, expect } from 'vitest';
import type { DocumentProps } from '@react-pdf/renderer';
import { RENDER_TIMEOUT_MS, renderText } from './pdf-render-harness';
import { makeIEEE485Props } from './ieee485-pdf-report-fixture';
import { BatteryReport } from '@/components/tools/IEEE485PDFReport';

/** Pinned byte-identical in `ieee485-pdf-claim-parity.test.ts` (C-5). */
const HEADING = '1.1 Temperature Correction Factor (K_temp)';
const NEXT_HEADING = '1.2 Peukert Number (n)';

/**
 * The shared fixture sizes at 20 °C with no temperature knob, so the override
 * happens here rather than there — the same local-override pattern as
 * `ieee485-pdf-claim-content.test.ts:209-223`, and for the same reason: moving
 * the shared default would redden the pagination sweeps that depend on it.
 *
 * `Kt` is overridden alongside `temperature` because the two are one fact about
 * the same sizing run: a document claiming 0 °C while printing the 20 °C factor
 * would be testing a shape production never produces.
 */
function documentAt(
  temperature: number,
  kt: number,
): React.ReactElement<DocumentProps> {
  const props = makeIEEE485Props({ loadCount: 4, periodCount: 3 });
  return React.createElement(BatteryReport, {
    ...props,
    batterySpecs: { ...props.batterySpecs, temperature },
    calculations: {
      ...props.calculations,
      temperatureFactors: { ...props.calculations.temperatureFactors, Kt: kt },
    },
  }) as React.ReactElement<DocumentProps>;
}

/**
 * The rendered text of §1.1 alone. The two heading assertions are the
 * non-vacuity anchors: every absence check below would pass trivially over an
 * empty slice, and `renderText` only throws on a 0-character WHOLE extraction.
 */
async function section11At(temperature: number, kt: number): Promise<string> {
  const text = await renderText(documentAt(temperature, kt));
  const start = text.indexOf(HEADING);
  const end = text.indexOf(NEXT_HEADING);
  expect(start, `§1.1 did not render at ${temperature} °C`).toBeGreaterThan(-1);
  expect(
    end,
    `§1.2 did not render at ${temperature} °C, so the slice would run to ` +
      'end-of-document and these assertions would widen to the whole report',
  ).toBeGreaterThan(start);
  return text.slice(start, end);
}

describe('EBATT-461 §1.1 temperature copy matches the evaluator that produced K_temp', () => {
  it(
    'claims no table lookup below 4.4 °C, where the factor is clamped',
    async () => {
      const section = await section11At(0, 1.3);

      // The two attributions the clamped path may not make. Both were TRUE of
      // the shipped copy at 0 °C, which is the defect this case exists to stop
      // coming back.
      expect(
        section,
        'the paid report attributes the CLAMPED 1.300 to a table lookup — ' +
          'evaluateTemperatureCorrection never reaches the table scan below 4.4 °C',
      ).not.toContain('read from');
      expect(
        section,
        'the paid report claims interpolation on the clamped path, where no two ' +
          'rows are interpolated between',
      ).not.toContain('interpolat');

      // ...and the disclosure that must be there instead (C-3).
      expect(section).toContain('4.4');
      expect(section).toContain('1.300');
      expect(
        section,
        'the below-range disclosure did not render at 0 °C',
      ).toContain('not an IEEE 485 value');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'states the Table 1 lookup between 4.4 °C and 25 °C, where the engine performs one',
    async () => {
      const section = await section11At(20, 1.052);

      expect(
        section,
        'the tabulated branch must name where the factor came from',
      ).toContain('read from');
      expect(section).toContain('Table 1');
      expect(section).toContain('interpolated linearly');
      // The clamp disclosure is gated on `< 4.4`, so it must NOT render here —
      // an ungated disclosure would be the mirror-image false claim.
      expect(
        section,
        'the below-4.4 °C disclosure rendered at 20 °C, where the factor IS an ' +
          'IEEE 485 value',
      ).not.toContain('not an IEEE 485 value');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'states the flat 1.0 and its rationale at or above 25 °C (C-4)',
    async () => {
      const section = await section11At(30, 1.0);

      expect(section).toContain('1.0 at or above the 25');
      expect(
        section,
        'the conservative-practice rationale is why ADR-017 (h.2) is not a defect',
      ).toContain('conservative practice');
      // No table is consulted at or above the reference either (D3).
      expect(section).not.toContain('interpolat');
      expect(section).not.toContain('not an IEEE 485 value');
    },
    RENDER_TIMEOUT_MS,
  );
});
