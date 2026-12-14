/**
 * EBATT-993 Sprint 2 — the Calculation Record states the NiCd IEEE Std 1115-2025
 * method, the actual rating basis and the rating-factor source, tags the unread
 * efficiency value, and keeps the generic record for a stored pre-964 result
 * (spec §4.3, S2 test cases 1–4).
 *
 * A real `renderToBuffer` + `unpdf` read-back, not a mock of the renderer. The
 * VRLA and pre-L2-lithium controls stay on the generic/scoped arms.
 */
// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';

// The datasheet-Kt note module lives under `server/`; the record render does not
// need it, but the fixture's notes are the engine's own sentences.
vi.mock('server-only', () => ({}));

import {
  IEEE485_ENGINE_VERSION,
} from '@/lib/calculations/shared/constants-public';
import {
  GENERIC_ESTIMATE_LABEL,
  GENERIC_ESTIMATE_RECORD_TITLE,
  GENERIC_METHOD_ITEMS,
} from '@/lib/calculations/shared/ieee485-chemistry-scope';
import {
  NICAD_METHOD_NOTE_DATASHEET,
  NICAD_METHOD_NOTE_TABLE,
  NICAD_STATE_OF_CHARGE_NOTE,
  nicadAgeingNote,
} from '@/lib/calculations/shared/nicad-method';
import {
  NICAD_METHOD_ITEMS,
  nicadEngineVersionLabel,
  nicadRecordTitle,
} from '@/lib/calculations/shared/nicad-surfaces';
import {
  NICAD_IEEE1115_DATASHEET_NOTE,
  NICAD_IEEE1115_KT_BASIS,
} from '@/lib/calculations/server/tables/kt-nicad-derive';
import {
  buildAssumptionsRows,
  buildSystemParamsRows,
} from '@/components/tools/IEEE485ComplianceCert';
import type { IEEE485ComplianceCertProps } from '@/components/tools/IEEE485ComplianceCert';
import type { CapacityRatingBasis } from '@/lib/calculations/shared/types';
import { RENDER_TIMEOUT_MS, renderText } from './pdf-render-harness';
import { calculationRecord, makeCertProps, makeResult } from './ieee485-record-fixture';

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

const DATASHEET_NOTES: string[] = [
  NICAD_IEEE1115_KT_BASIS,
  NICAD_METHOD_NOTE_DATASHEET,
  'Design margin of 15% applied.',
  nicadAgeingNote(1.2, false),
  NICAD_STATE_OF_CHARGE_NOTE,
  NICAD_IEEE1115_DATASHEET_NOTE,
];
const TABLE_NOTES: string[] = [
  GENERIC_ESTIMATE_LABEL,
  NICAD_METHOD_NOTE_TABLE,
  'Design margin of 15% applied.',
  nicadAgeingNote(1.2, false),
  NICAD_STATE_OF_CHARGE_NOTE,
  'No correction for prolonged float charging applied.',
];

function nicadProps(
  notes: string[],
  basis: CapacityRatingBasis | undefined,
): IEEE485ComplianceCertProps {
  const base = makeCertProps();
  return {
    ...base,
    batterySpecs: { ...base.batterySpecs, type: 'nicad', typeName: 'NiCd (Nickel-Cadmium)' },
    ieee485Result: {
      ...makeResult(),
      complianceNotes: notes,
      sizingProvenance: 'out-of-scope-chemistry',
      capacityRatingBasis: basis,
    },
  };
}

/** Match a phrase across renderer whitespace/hyphen breaks inside words. */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const words = phrase
    .trim()
    .split(/\s+/)
    .map((w) => Array.from(w).map(escape).join('(?:-\\s*)?'));
  return new RegExp(words.join('\\s*'));
}

describe('EBATT-993 NiCd Calculation Record — the IEEE 1115 surface', () => {
  it(
    'should print the NiCd title, C5 basis, printed-rows Kt and five Method items',
    async () => {
      const text = await renderText(
        calculationRecord(nicadProps(DATASHEET_NOTES, BASIS_5_20)),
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
        'Effective Efficiency (reference only)',
      ]) {
        expect(text, `the NiCd record did not render "${needle}"`).toContain(needle);
      }
      // The renderer hyphenates "printed" as "print- ed" in the table cell.
      expect(
        tolerant("this product's printed discharge rows").test(text),
        'the printed-rows Kt sentence is missing',
      ).toBe(true);
      for (const item of NICAD_METHOD_ITEMS) {
        expect(tolerant(item).test(text), `NiCd Method item missing: ${item}`).toBe(true);
      }

      expect(text).not.toContain(GENERIC_ESTIMATE_RECORD_TITLE);
      expect(text).not.toContain(GENERIC_ESTIMATE_LABEL);
      expect(text).not.toContain('lead-acid correction table');
      for (const item of GENERIC_METHOD_ITEMS) {
        expect(tolerant(item).test(text), `generic Method item returned: ${item}`).toBe(false);
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    'should print the table-governed basis without claiming C5 or the printed rows',
    async () => {
      const text = await renderText(
        calculationRecord(nicadProps(TABLE_NOTES, BASIS_8_20)),
      );
      expect(text).toContain('8-hour rate at 20 °C');
      expect(text).toContain('the shipped generic NiCd table, whose source is not recorded');
      expect(text).not.toContain('C5, 20 °C');
      expect(text).not.toContain("this product's printed discharge rows");
    },
    RENDER_TIMEOUT_MS,
  );
});

describe('EBATT-993 NiCd Calculation Record — rows and engine label', () => {
  const result = {
    ...makeResult(),
    complianceNotes: DATASHEET_NOTES,
    sizingProvenance: 'out-of-scope-chemistry' as const,
    capacityRatingBasis: BASIS_5_20,
  };
  const nicadPropsFor = nicadProps(DATASHEET_NOTES, BASIS_5_20);

  it('should tag the unread efficiency value for NiCd and keep the VRLA tag', () => {
    const nicadRows = buildSystemParamsRows(nicadPropsFor.batterySpecs, nicadPropsFor.calculations, result);
    const efficiency = nicadRows.find((row) => String(row.parameter).startsWith('Effective Efficiency'));
    expect(efficiency?.parameter).toBe('Effective Efficiency (reference only)');

    const vrla = makeCertProps();
    const vrlaRows = buildSystemParamsRows(vrla.batterySpecs, vrla.calculations, vrla.ieee485Result);
    const vrlaEfficiency = vrlaRows.find((row) => String(row.parameter).startsWith('Effective Efficiency'));
    expect(vrlaEfficiency?.parameter).toBe('Effective Efficiency (reference only)');
  });

  it('should keep the bare efficiency label for a pre-L2 lithium result', () => {
    const base = makeCertProps();
    const lithium = {
      ...base,
      batterySpecs: { ...base.batterySpecs, type: 'lithium' as const, typeName: 'Lithium-Ion' },
    };
    const rows = buildSystemParamsRows(lithium.batterySpecs, lithium.calculations, makeResult());
    const efficiency = rows.find((row) => String(row.parameter).startsWith('Effective Efficiency'));
    expect(efficiency?.parameter).toBe('Effective Efficiency');
  });

  it('should name the 1115 NiCd method in the engine version and keep VRLA exact', () => {
    const rows = buildAssumptionsRows(nicadPropsFor.batterySpecs, nicadPropsFor.calculations, result);
    const version = rows.find((row) => row.parameter === 'Calculation Engine Version');
    expect(String(version?.value)).toBe(nicadEngineVersionLabel());
    expect(String(version?.value)).toContain(IEEE485_ENGINE_VERSION.split(' — ')[0]);
    expect(String(version?.value)).toContain('IEEE Std 1115-2025 NiCd method');

    const vrla = makeCertProps();
    const vrlaRows = buildAssumptionsRows(vrla.batterySpecs, vrla.calculations, vrla.ieee485Result);
    const vrlaVersion = vrlaRows.find((row) => row.parameter === 'Calculation Engine Version');
    expect(vrlaVersion?.value).toBe(IEEE485_ENGINE_VERSION);
  });
});
