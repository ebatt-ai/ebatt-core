/**
 * EBATT-441 Sprint 6 — does the PAID IEEE 485 report actually render the ADR-019
 * voltage window, and does it stay SILENT when the operator supplied none?
 *
 * WHY A RENDER-AND-READ-BACK FILE AND NOT A SOURCE GREP. The two failure modes
 * this sprint can produce are both invisible to a static scan:
 *
 *   1. A row that renders a DEFAULTED value as though the operator chose it.
 *      Journey A of the spec: with no voltage inputs the engine returns
 *      `voltageWindow: null` and the document must print NOTHING — an omitted row
 *      is honest about an unknown, a defaulted one presented as a choice is not.
 *      P1 is the direct falsifier and it can only be written against rendered text.
 *   2. `cond && <Text/>` instead of `cond ? <Text/> : null`. @react-pdf/renderer
 *      receives the `false` from a short-circuit as a child of a `View` that has
 *      no guard against it. P1 and P5 are what catch that.
 *
 * VACUITY. Every P1/P5 assertion is an ABSENCE assertion, which passes trivially
 * over an empty extraction. `renderText` throws on a 0-character extract
 * (pdf-render-harness.ts:110-116) but NOT on a partial one, so each absence case
 * below carries a POSITIVE anchor on a System Configuration row that is present in
 * every variant ("System Voltage"). Same discipline as
 * ieee485-pdf-claim-content.test.ts:20-26.
 *
 * NEEDLES ARE SHORT AND NUMERIC where they can be. `normalizePdfText` collapses
 * whitespace only (e2e/fixtures/pdf-text.ts:80-82), so a reconstructed SENTENCE is
 * hostage to @react-pdf's line breaking; an individual `43.2` is not.
 */
// @vitest-environment node
// (Redundant — vitest.config.ts already sets `environment: "node"` globally —
// but kept as a statement of intent: jsdom cannot render @react-pdf documents.)
import React from 'react';
import { describe, it, expect } from 'vitest';
import type { DocumentProps } from '@react-pdf/renderer';
import { RENDER_TIMEOUT_MS, renderText } from './pdf-render-harness';
import { makeIEEE485Props } from './ieee485-pdf-report-fixture';
import { BatteryReport } from '@/components/tools/IEEE485PDFReport';
import type { VoltageWindowVerdict } from '@/lib/calculations/shared/voltage-window';

/** The four row labels, as the document spells them. */
const LABELS = {
  eodv: 'Discharge Voltage',
  equalize: 'Equalizing Voltage',
  minOperating: 'Minimum Load Operating Voltage',
  maxCharge: 'Maximum Charge Voltage',
} as const;

/** The breach line's marker. Two plain words — no hyphen for the layout to break. */
const BREACH_LOWER = 'bottoms at';
const BREACH_UPPER = 'at equalize against';

/**
 * The phrase that says the EODV EQUALS ADR-019 (a)'s figure. It deliberately does
 * NOT claim provenance: the render site compares values, and the echo carries the
 * post-default-resolved number (voltage-window-inputs.ts:53), so "the operator
 * omitted it" is not knowable there.
 */
const DEFAULT_LABEL = 'ADR-019 (a) figure for this chemistry';

/** A row present in EVERY variant — the non-vacuity anchor for the absence cases. */
const ALWAYS_PRESENT = 'System Voltage';

/**
 * A verdict shaped like `evaluateVoltageWindow`'s, with the echo populated.
 *
 * Deliberately hand-built rather than produced by calling the engine: these cases
 * are about what the DOCUMENT does with a verdict, and driving them through the
 * engine would couple every PDF assertion to the engine's arithmetic. The engine's
 * own echo is pinned next door by E1–E5 in
 * src/__tests__/calculations/ieee485-voltage-window.test.ts.
 */
function verdict(
  echo: Partial<VoltageWindowVerdict['inputs']> = {},
  overrides: Partial<VoltageWindowVerdict> = {},
): VoltageWindowVerdict {
  return {
    basis: { kind: 'nominal', cells: 24, reason: 'test fixture' },
    minimumCellVoltage: 1.8,
    lowerBound: null,
    upperBound: null,
    suggestedCellCount: null,
    warnings: [],
    notes: [],
    inputs: {
      endOfDischargeVoltage: 1.75,
      equalizeVoltage: null,
      minOperatingVoltage: null,
      maxChargeVoltage: null,
      cableVoltageDrop: 0,
      ...echo,
    },
    ...overrides,
  };
}

/** The real paid report, with `voltageWindow` swapped in. */
function documentWith(
  voltageWindow: VoltageWindowVerdict | null,
  batteryType = 'vrla',
): React.ReactElement<DocumentProps> {
  const props = makeIEEE485Props({ loadCount: 4, periodCount: 4 });
  const result = props.ieee485Result;
  if (!result) throw new Error('fixture must carry an ieee485Result');
  return React.createElement(BatteryReport, {
    ...props,
    batterySpecs: { ...props.batterySpecs, type: batteryType },
    ieee485Result: { ...result, voltageWindow },
  }) as React.ReactElement<DocumentProps>;
}

describe('EBATT-441 — the ADR-019 voltage window in the paid IEEE 485 PDF', () => {
  it(
    'P1 — prints NO voltage row at all when the engine returned no verdict',
    async () => {
      const text = await renderText(documentWith(null));
      // Positive anchor first: without it every assertion below passes on a
      // partial extraction that happens to have dropped page 1.
      expect(text).toContain(ALWAYS_PRESENT);
      for (const label of Object.values(LABELS)) {
        expect(text, `${label} rendered for a request that supplied no voltages`).not.toContain(
          label,
        );
      }
      expect(text).not.toContain(BREACH_LOWER);
      expect(text).not.toContain(BREACH_UPPER);
      // The `cond && <Text/>` tell: @react-pdf stringifies the `false` child.
      expect(text).not.toContain('false');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'P2 — prints all four echoed voltages, each with its value',
    async () => {
      const text = await renderText(
        documentWith(
          verdict({
            endOfDischargeVoltage: 1.75,
            equalizeVoltage: 2.4,
            minOperatingVoltage: 43.2,
            maxChargeVoltage: 56,
          }),
        ),
      );
      for (const label of Object.values(LABELS)) {
        expect(text, `${label} is missing from the paid report`).toContain(label);
      }
      // Individual numeric substrings, NOT reconstructed sentences — see the header.
      for (const value of ['1.75', '2.40', '43.2', '56.0']) {
        expect(text, `the report does not state ${value}`).toContain(value);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'P3 — labels an EODV that equals the chemistry default, and only then',
    async () => {
      // vrla's ADR-019 (a) default is 1.85 (voltage-tables.ts:30).
      const defaulted = await renderText(
        documentWith(verdict({ endOfDischargeVoltage: 1.85 }), 'vrla'),
      );
      expect(defaulted).toContain(DEFAULT_LABEL);
      // BOTH directions, or the label is untestable: a row that always carried
      // the phrase would satisfy the positive leg alone.
      const chosen = await renderText(
        documentWith(verdict({ endOfDischargeVoltage: 1.75 }), 'vrla'),
      );
      expect(chosen).toContain(LABELS.eodv);
      expect(chosen).not.toContain(DEFAULT_LABEL);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'P4 — Journey B: a lower-bound breach reaches the PAID document',
    async () => {
      // ADR-017 (i.3)'s worked example: 24 cells x 1.75 = 42.0 V against 43.2 V.
      const breached = await renderText(
        documentWith(
          verdict(
            { endOfDischargeVoltage: 1.75, minOperatingVoltage: 43.2 },
            {
              lowerBound: {
                satisfied: false,
                stringVoltage: 42,
                limitVoltage: 43.2,
                marginVolts: -1.2,
                message: 'fixture',
              },
            },
          ),
        ),
      );
      expect(breached).toContain(BREACH_LOWER);
      for (const value of ['42.0', '43.2', '1.2']) {
        expect(breached, `the breach line does not state ${value}`).toContain(value);
      }
      // The falsifier: a SATISFIED bound must print no breach line.
      const satisfied = await renderText(
        documentWith(
          verdict(
            { endOfDischargeVoltage: 1.85, minOperatingVoltage: 43.2 },
            {
              lowerBound: {
                satisfied: true,
                stringVoltage: 44.4,
                limitVoltage: 43.2,
                marginVolts: 1.2,
                message: 'fixture',
              },
            },
          ),
        ),
      );
      expect(satisfied).toContain(ALWAYS_PRESENT);
      expect(satisfied).not.toContain(BREACH_LOWER);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'P5 — omits only the rows the operator left blank',
    async () => {
      const text = await renderText(
        documentWith(
          verdict({
            endOfDischargeVoltage: 1.75,
            equalizeVoltage: null,
            minOperatingVoltage: 43.2,
            maxChargeVoltage: 56,
          }),
        ),
      );
      expect(text).toContain(LABELS.eodv);
      expect(text).toContain(LABELS.minOperating);
      expect(text).toContain(LABELS.maxCharge);
      expect(
        text,
        'an unsupplied equalizing voltage rendered a row anyway — a null printed as text',
      ).not.toContain(LABELS.equalize);
      expect(text).not.toContain('null');
    },
    RENDER_TIMEOUT_MS,
  );
});
