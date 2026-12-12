/**
 * EBATT-763 Sprint 2 (#924) — the Calculation Record prints no IEEE 485 method
 * or clause attribution for lithium and NiCd, outside the stated disclaimers,
 * and keeps it for vrla (spec §5 Sprint 2 cases 4–5, operator amendment 1).
 *
 * Same strip-then-absence oracle as `ieee485-pdf-chemistry-attribution.test.ts`.
 * `CALCULATION_RECORD_LABEL` ("IEEE 485 Calculation Record") is deliberately NOT
 * on the strip list: amendment 1 removes it from the lithium/NiCd badge, so the
 * oracle must see it if it comes back.
 */
import { describe, it, expect } from 'vitest';
import {
  IEEE485_ACCURACY_NOTICE,
  IEEE485_ENGINE_VERSION,
} from '@/lib/calculations/shared/constants-public';
import { SIZING_PROVENANCE_COPY } from '@/lib/calculations/shared/sizing-provenance';
import type { IEEE485BatteryType } from '@/lib/calculations/shared/types';
import {
  GENERIC_ESTIMATE_LABEL,
  GENERIC_ESTIMATE_RECORD_TITLE,
  GENERIC_METHOD_ITEMS,
  NICAD_IEEE1115_NOTE,
  engineVersionLabel,
  isIeee485Scoped,
  outOfScopeChemistryNotes,
  reportCarriesIeee485Attribution,
} from '@/lib/calculations/shared/ieee485-chemistry-scope';
import {
  METHOD_ITEMS,
  formatDesignMarginNote,
  methodItemsFor,
} from '@/components/tools/IEEE485ComplianceCert';
import type { IEEE485ComplianceCertProps } from '@/components/tools/IEEE485ComplianceCert';
import { CALCULATION_RECORD_TITLE } from '@/lib/reports/calculation-record-naming';
import { renderText, RENDER_TIMEOUT_MS } from './pdf-render-harness';
import { calculationRecord, makeCertProps, makeResult } from './ieee485-record-fixture';

type OutOfScope = 'lithium' | 'nicad';

const TYPE_NAMES: Record<OutOfScope, string> = {
  lithium: 'Lithium-Ion',
  nicad: 'NiCd (Nickel-Cadmium)',
};

const ATTRIBUTION = /IEEE\s*(Std\s*)?485/;
const CLAUSE = /§\s*\d/;

const ALLOWLIST: readonly string[] = [
  GENERIC_ESTIMATE_LABEL,
  NICAD_IEEE1115_NOTE,
  IEEE485_ACCURACY_NOTICE.heading,
  IEEE485_ACCURACY_NOTICE.body,
  SIZING_PROVENANCE_COPY['out-of-scope-chemistry'],
];

/**
 * `phrase` with any whitespace (or none) between words and an optional renderer
 * hyphen-break inside each word; matches only the allowlisted phrase.
 */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const words = phrase
    .trim()
    .split(/\s+/)
    .map((w) => Array.from(w).map(escape).join('(?:-\\s*)?'));
  return new RegExp(words.join('\\s*'), 'g');
}

function stripDisclaimers(text: string): string {
  let rest = text.replace(/\s+/g, ' ');
  for (const phrase of ALLOWLIST) rest = rest.replace(tolerant(phrase), ' ');
  return rest;
}

function around(text: string, pattern: RegExp): string {
  const at = text.search(pattern);
  return at < 0 ? '' : `found outside the disclaimers: …${text.slice(Math.max(0, at - 80), at + 80)}…`;
}

/** The Sprint 1 engine notes for an out-of-scope chemistry (margin 15 %, 25 °C). */
function outOfScopeProps(chemistry: OutOfScope): IEEE485ComplianceCertProps {
  const base = makeCertProps();
  return {
    ...base,
    batterySpecs: { ...base.batterySpecs, type: chemistry, typeName: TYPE_NAMES[chemistry] },
    ieee485Result: {
      ...makeResult(),
      complianceNotes: [
        ...outOfScopeChemistryNotes(chemistry),
        'Design margin of 15% applied.',
        'Temperature correction factor 1.000 applied.',
      ],
      sizingProvenance: 'out-of-scope-chemistry',
    },
  };
}

describe('EBATT-763 Calculation Record — out-of-scope chemistries', () => {
  it.each<OutOfScope>(['lithium', 'nicad'])(
    'should print no IEEE 485 or clause cite outside the disclaimers for %s',
    async (chemistry) => {
      const text = await renderText(calculationRecord(outOfScopeProps(chemistry)));

      // NON-VACUITY FIRST.
      for (const needle of [
        GENERIC_ESTIMATE_RECORD_TITLE,
        'System Parameters',
        'Assumptions and Basis',
        'Method',
      ]) {
        expect(text, `the ${chemistry} record did not render "${needle}"`).toContain(needle);
      }
      for (const item of GENERIC_METHOD_ITEMS) {
        expect(tolerant(item).test(text), `Method item missing: ${item}`).toBe(true);
      }

      // Amendment 1: the badge (styled `textTransform: 'uppercase'`) reads
      // "Calculation Record" and no longer names IEEE 485.
      expect(text).toMatch(/CALCULATION\s*RECORD/);
      expect(text).not.toMatch(/IEEE\s*485\s*Calculation\s*Record/i);

      const rest = stripDisclaimers(text);
      expect(ATTRIBUTION.test(rest), around(rest, ATTRIBUTION)).toBe(false);
      expect(CLAUSE.test(rest), around(rest, CLAUSE)).toBe(false);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should keep the IEEE 485 title, badge and clause cites for vrla (control)',
    async () => {
      const text = await renderText(calculationRecord(makeCertProps()));
      expect(text).toContain(CALCULATION_RECORD_TITLE);
      expect(text).toContain('§6.4.3');
      expect(text).toMatch(/IEEE\s*485\s*CALCULATION\s*RECORD/);
      expect(text).not.toContain(GENERIC_ESTIMATE_RECORD_TITLE);
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('EBATT-763 scope gate and copy helpers (case 5)', () => {
  it.each<[string, Parameters<typeof reportCarriesIeee485Attribution>[1], boolean]>([
    ['lithium', undefined, false],
    ['NICAD', undefined, false],
    ['vrla', 'out-of-scope-chemistry', false],
    ['vrla', 'catalogue-table', true],
    ['agm', undefined, true],
  ])('should return %s / %s → %s', (chemistry, provenance, expected) => {
    expect(reportCarriesIeee485Attribution(chemistry, provenance)).toBe(expected);
  });

  it.each<IEEE485BatteryType>(['vrla', 'vla', 'nicad', 'lithium'])(
    'should agree with the EBATT-456 scope set for %s',
    (chemistry) => {
      expect(reportCarriesIeee485Attribution(chemistry, undefined)).toBe(
        isIeee485Scoped(chemistry),
      );
    },
  );

  it('should label the out-of-scope engine version without IEEE, keeping the release token', () => {
    const label = engineVersionLabel(false);
    expect(label).not.toContain('IEEE');
    expect(label.startsWith(IEEE485_ENGINE_VERSION.split(' — ')[0])).toBe(true);
    expect(engineVersionLabel(true)).toBe(IEEE485_ENGINE_VERSION);
  });

  it('should return METHOD_ITEMS for a scoped record and the generic items otherwise', () => {
    expect(methodItemsFor(true)).toBe(METHOD_ITEMS);
    expect(methodItemsFor(false)).toBe(GENERIC_METHOD_ITEMS);
  });

  it('should drop the clause from the design-margin note only when not scoped', () => {
    const result = makeResult();
    expect(formatDesignMarginNote(result, false)).not.toContain('§');
    expect(formatDesignMarginNote(result)).toBe(formatDesignMarginNote(result, true));
    expect(formatDesignMarginNote(result)).toContain('§6.3.3');
  });
});
