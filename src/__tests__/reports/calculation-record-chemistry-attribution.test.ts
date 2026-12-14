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
import { describe, it, expect, vi } from 'vitest';

// The datasheet-Kt note module lives under `server/`; the record render does not
// need it, but the fixture's notes are the engine's own sentences.
vi.mock('server-only', () => ({}));

import {
  IEEE485_ACCURACY_NOTICE,
  IEEE485_ENGINE_VERSION,
} from '@/lib/calculations/shared/constants-public';
import { SIZING_PROVENANCE_COPY } from '@/lib/calculations/shared/sizing-provenance';
import type { CapacityRatingBasis, IEEE485BatteryType } from '@/lib/calculations/shared/types';
import {
  GENERIC_ESTIMATE_LABEL,
  GENERIC_ESTIMATE_RECORD_TITLE,
  GENERIC_METHOD_ITEMS,
  engineVersionLabel,
  isIeee485Scoped,
  outOfScopeChemistryNotes,
  reportCarriesIeee485Attribution,
} from '@/lib/calculations/shared/ieee485-chemistry-scope';
import {
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
} from '@/lib/calculations/shared/nicad-method';
import {
  NICAD_METHOD_ITEMS,
  nicadRecordTitle,
} from '@/lib/calculations/shared/nicad-surfaces';
import {
  NICAD_IEEE1115_DATASHEET_NOTE,
  NICAD_IEEE1115_KT_BASIS,
} from '@/lib/calculations/server/tables/kt-nicad-derive';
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

const BASIS_5_20: CapacityRatingBasis = {
  rateHours: 5,
  refTempC: 20,
  endCellVoltage: 1,
  endVoltageAppliedToCapacity: true,
};
const BASIS_8_20: CapacityRatingBasis = {
  rateHours: 8,
  refTempC: 20,
  endCellVoltage: null,
  endVoltageAppliedToCapacity: false,
};

/** A live NiCd result in the engine's own note order, gated by the method note. */
function nicadProps(
  notes: string[],
  basis: CapacityRatingBasis | undefined,
): IEEE485ComplianceCertProps {
  const base = makeCertProps();
  return {
    ...base,
    batterySpecs: { ...base.batterySpecs, type: 'nicad', typeName: TYPE_NAMES.nicad },
    ieee485Result: {
      ...makeResult(),
      complianceNotes: notes,
      sizingProvenance: 'out-of-scope-chemistry',
      capacityRatingBasis: basis,
    },
  };
}

describe('EBATT-763/993 Calculation Record — out-of-scope chemistries', () => {
  it(
    'should print no IEEE 485 or clause cite outside the disclaimers for lithium',
    async () => {
      const text = await renderText(calculationRecord(outOfScopeProps('lithium')));

      // NON-VACUITY FIRST.
      for (const needle of [
        GENERIC_ESTIMATE_RECORD_TITLE,
        'System Parameters',
        'Assumptions and Basis',
        'Method',
      ]) {
        expect(text, `the lithium record did not render "${needle}"`).toContain(needle);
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
    'should state the NiCd IEEE 1115 method on a live result, with no 485 attribution',
    async () => {
      const text = await renderText(
        calculationRecord(
          nicadProps(
            [
              NICAD_IEEE1115_KT_BASIS,
              NICAD_METHOD_NOTE_DATASHEET,
              'Design margin of 15% applied.',
              nicadAgeingNote(1.2, false),
              NICAD_STATE_OF_CHARGE_NOTE,
              NICAD_IEEE1115_DATASHEET_NOTE,
            ],
            BASIS_5_20,
          ),
        ),
      );

      // NON-VACUITY FIRST.
      for (const needle of [
        nicadRecordTitle(),
        'System Parameters',
        'Assumptions and Basis',
        'Method',
        'C5, 20 °C',
        '6.5.3',
        '6.3.3.2',
        '6.3.3.4',
      ]) {
        expect(text, `the NiCd record did not render "${needle}"`).toContain(needle);
      }
      for (const item of NICAD_METHOD_ITEMS) {
        expect(tolerant(item).test(text), `NiCd Method item missing: ${item}`).toBe(true);
      }
      expect(text).toContain('Effective Efficiency (reference only)');

      expect(text).not.toContain(GENERIC_ESTIMATE_RECORD_TITLE);
      expect(text).not.toContain(GENERIC_ESTIMATE_LABEL);
      expect(text).not.toContain('lead-acid correction table');
      for (const item of GENERIC_METHOD_ITEMS) {
        expect(tolerant(item).test(text), `generic Method item returned: ${item}`).toBe(false);
      }

      const rest = stripDisclaimers(text);
      expect(ATTRIBUTION.test(rest), around(rest, ATTRIBUTION)).toBe(false);
      expect(CLAUSE.test(rest), around(rest, CLAUSE)).toBe(false);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print the table-governed NiCd basis without ever claiming C5',
    async () => {
      const text = await renderText(
        calculationRecord(
          nicadProps(
            [
              GENERIC_ESTIMATE_LABEL,
              NICAD_METHOD_NOTE_TABLE,
              'Design margin of 15% applied.',
              nicadAgeingNote(1.2, false),
              NICAD_STATE_OF_CHARGE_NOTE,
              'No correction for prolonged float charging applied.',
            ],
            BASIS_8_20,
          ),
        ),
      );
      expect(text).toContain('8-hour rate at 20 °C');
      expect(text).toContain('the shipped generic NiCd table, whose source is not recorded');
      expect(text).not.toContain('C5, 20 °C');
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should keep the generic record for a stored pre-964 NiCd result',
    async () => {
      const text = await renderText(
        calculationRecord(
          nicadProps(
            [
              GENERIC_ESTIMATE_LABEL,
              'NiCd sizing belongs to IEEE Std 1115, which eBatt does not implement yet.',
            ],
            undefined,
          ),
        ),
      );
      // The generic layout the result was produced with is kept verbatim.
      expect(text).toContain(GENERIC_ESTIMATE_RECORD_TITLE);
      expect(text).toContain(GENERIC_ESTIMATE_LABEL);
      expect(text).toContain('lead-acid correction table');
      for (const item of GENERIC_METHOD_ITEMS) {
        expect(tolerant(item).test(text), `generic Method item missing: ${item}`).toBe(true);
      }
      expect(text).not.toContain(nicadRecordTitle());
      for (const item of NICAD_METHOD_ITEMS) {
        expect(tolerant(item).test(text), `NiCd Method item leaked: ${item}`).toBe(false);
      }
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

  it('should return METHOD_ITEMS for a scoped record, NiCd items for NiCd, generic otherwise', () => {
    expect(methodItemsFor(true)).toBe(METHOD_ITEMS);
    expect(methodItemsFor(false)).toBe(GENERIC_METHOD_ITEMS);
    expect(methodItemsFor(false, true)).toBe(NICAD_METHOD_ITEMS);
  });

  it('should drop the clause from the design-margin note only when not scoped', () => {
    const result = makeResult();
    expect(formatDesignMarginNote(result, false)).not.toContain('§');
    expect(formatDesignMarginNote(result)).toBe(formatDesignMarginNote(result, true));
    expect(formatDesignMarginNote(result)).toContain('§6.3.3');
  });
});
