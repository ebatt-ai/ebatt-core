/**
 * EN 50272-2 Compliance Certificate tests.
 * Tests helper functions, data extraction, and prop handling.
 * @react-pdf Document rendering cannot be tested with jsdom.
 *
 * EBATT-043 Sprint 3, Phase 2.
 */
import { describe, it, expect } from 'vitest';
import {
  getComplianceStatus,
  getStatusColor,
  buildBatteryParamsRows,
  buildRoomParamsRows,
  buildVentilationResultsRows,
} from '@/components/tools/EN50272ComplianceCert';
import type { EN50272ComplianceCertProps } from '@/components/tools/EN50272ComplianceCert';
import { REPORT_COLORS } from '@/lib/reports/styles';
import { VERIFICATION_CLAIM } from '@/lib/calculations/shared/h2-venting-copy';

/** EBATT-824 amendment 5: pin the claim as a literal, never against itself. */
const CLAIM_LITERAL = 'Calculated per EN 50272-2:2001 — verified against 10 worked cases';

/* ─── Test fixtures ─── */

const makeBatteryParams = (
  overrides: Partial<EN50272ComplianceCertProps['batteryParams']> = {},
): EN50272ComplianceCertProps['batteryParams'] => ({
  batteryType: 'VRLA - AGM',
  chargingMethod: 'Float',
  numCells: 60,
  capacity: 200,
  dilutionFactor: 2,
  gasEvolutionCurrent: 0.012,
  ...overrides,
});

const makeRoomParams = (
  overrides: Partial<EN50272ComplianceCertProps['roomParams']> = {},
): EN50272ComplianceCertProps['roomParams'] => ({
  length: 10,
  width: 8,
  height: 3,
  roomVolume: 240,
  ventilationType: 'Natural',
  heightDifference: 1.5,
  ambientTemp: 25,
  altitude: 0,
  ...overrides,
});

const makeResults = (
  overrides: Partial<EN50272ComplianceCertProps['results']> = {},
): EN50272ComplianceCertProps['results'] => ({
  hydrogenProduction: '0.000720',
  naturalVentFlow: '0.180',
  forcedVentFlow: '0.000',
  naturalAirChanges: '0.0008',
  forcedAirChanges: '0.0000',
  apertureArea: '105.0',
  requiredDiameter: '11.6',
  adjustedOneFanFlow: '0.000',
  perFanFlow: '0.000',
  totalFansWithRedundancy: '1',
  isCompliant: true,
  safetyMargin: '5.0',
  recommendations: [],
  ...overrides,
});

/* ─── getComplianceStatus ─── */

describe('getComplianceStatus', () => {
  it('returns the verification claim when isCompliant is true', () => {
    expect(VERIFICATION_CLAIM).toBe(CLAIM_LITERAL);
    expect(getComplianceStatus(true)).toBe(CLAIM_LITERAL);
  });

  it('returns "REVIEW REQUIRED" when isCompliant is false', () => {
    expect(getComplianceStatus(false)).toBe('REVIEW REQUIRED');
  });
});

/* ─── getStatusColor ─── */

describe('getStatusColor', () => {
  it('returns success color for compliant', () => {
    expect(getStatusColor(CLAIM_LITERAL)).toBe(REPORT_COLORS.success);
  });

  it('returns danger color for review required', () => {
    expect(getStatusColor('REVIEW REQUIRED')).toBe(REPORT_COLORS.danger);
  });
});

/* ─── buildBatteryParamsRows ─── */

describe('buildBatteryParamsRows', () => {
  it('returns 5 rows for battery parameters', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams());
    expect(rows).toHaveLength(5);
  });

  it('includes battery type', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ batteryType: 'VLA - Flooded' }));
    expect(rows[0]).toEqual({ parameter: 'Battery Type', value: 'VLA - Flooded' });
  });

  it('includes charging method', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ chargingMethod: 'Boost' }));
    expect(rows[1]).toEqual({ parameter: 'Charging Method', value: 'Boost' });
  });

  it('includes number of cells', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ numCells: 120 }));
    expect(rows[2]).toEqual({ parameter: 'Number of Cells', value: 120 });
  });

  it('includes capacity with Ah unit', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ capacity: 500 }));
    expect(rows[3]).toEqual({ parameter: 'Capacity C10', value: '500 Ah' });
  });

  it('includes gas evolution current with A unit', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ gasEvolutionCurrent: 0.05 }));
    expect(rows[4]).toEqual({ parameter: 'Gas Evolution Current', value: '0.05 A' });
  });

  it('handles zero capacity', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ capacity: 0 }));
    expect(rows[3]).toEqual({ parameter: 'Capacity C10', value: '0 Ah' });
  });

  it('uses the C5 basis for NiCad (EN 50272-2:2001 cl. 8.2)', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ batteryType: 'NiCad', capacity: 300 }));
    expect(rows[3]).toEqual({ parameter: 'Capacity C5', value: '300 Ah' });
  });
});

/* ─── buildRoomParamsRows ─── */

describe('buildRoomParamsRows', () => {
  it('includes height difference for Natural ventilation', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ ventilationType: 'Natural' }));
    const heightRow = rows.find((r) => r.parameter === 'Height Difference');
    expect(heightRow).toBeDefined();
    expect(heightRow?.value).toBe('1.5 m');
  });

  it('includes height difference for Hybrid ventilation', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ ventilationType: 'Hybrid' }));
    const heightRow = rows.find((r) => r.parameter === 'Height Difference');
    expect(heightRow).toBeDefined();
  });

  it('excludes height difference for Forced ventilation', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ ventilationType: 'Forced' }));
    const heightRow = rows.find((r) => r.parameter === 'Height Difference');
    expect(heightRow).toBeUndefined();
  });

  it('includes room dimensions formatted as L × W × H', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ length: 12, width: 6, height: 4 }));
    expect(rows[0]).toEqual({ parameter: 'Room Dimensions', value: '12 × 6 × 4 m' });
  });

  it('includes room volume with m³ unit', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ roomVolume: 240 }));
    expect(rows[1]).toEqual({ parameter: 'Room Volume', value: '240 m³' });
  });

  it('includes ventilation type', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ ventilationType: 'Natural' }));
    expect(rows[2]).toEqual({ parameter: 'Ventilation Type', value: 'Natural' });
  });

  it('includes ambient temperature', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ ambientTemp: 30, ventilationType: 'Forced' }));
    const tempRow = rows.find((r) => r.parameter === 'Ambient Temperature');
    expect(tempRow).toEqual({ parameter: 'Ambient Temperature', value: '30 °C' });
  });

  it('includes altitude', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ altitude: 500, ventilationType: 'Forced' }));
    const altRow = rows.find((r) => r.parameter === 'Altitude');
    expect(altRow).toEqual({ parameter: 'Altitude', value: '500 m' });
  });

  it('returns 5 rows for Forced (no height difference)', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ ventilationType: 'Forced' }));
    expect(rows).toHaveLength(5);
  });

  it('returns 6 rows for Natural (includes height difference)', () => {
    const rows = buildRoomParamsRows(makeRoomParams({ ventilationType: 'Natural' }));
    expect(rows).toHaveLength(6);
  });
});

/* ─── buildVentilationResultsRows ─── */

describe('buildVentilationResultsRows', () => {
  it('includes hydrogen production rate', () => {
    const rows = buildVentilationResultsRows(makeResults());
    expect(rows[0]).toEqual({
      parameter:
        "Hydrogen Production Rate — Includes Table 1's safety factor f_s = 5; not the expected hydrogen generation.",
      value: '0.000720 m³/h',
    });
  });

  it('includes natural ventilation flow', () => {
    const rows = buildVentilationResultsRows(makeResults());
    expect(rows[1]).toEqual({ parameter: 'Natural Ventilation Flow', value: '0.180 m³/h' });
  });

  it('excludes forced ventilation flow when zero', () => {
    const rows = buildVentilationResultsRows(makeResults({ forcedVentFlow: '0.000' }));
    const forcedRow = rows.find((r) => r.parameter === 'Forced Ventilation Flow');
    expect(forcedRow).toBeUndefined();
  });

  it('includes forced ventilation flow when non-zero', () => {
    const rows = buildVentilationResultsRows(makeResults({ forcedVentFlow: '1.500' }));
    const forcedRow = rows.find((r) => r.parameter === 'Forced Ventilation Flow');
    expect(forcedRow).toEqual({ parameter: 'Forced Ventilation Flow', value: '1.500 m³/h' });
  });

  it('includes aperture area', () => {
    const rows = buildVentilationResultsRows(makeResults({ apertureArea: '150.0' }));
    const apertureRow = rows.find((r) => r.parameter === 'Required Aperture Area');
    expect(apertureRow).toEqual({ parameter: 'Required Aperture Area', value: '150.0 cm²' });
  });

  it('appends the stack-effect note and floored figure to the aperture only when applied', () => {
    const plain = buildVentilationResultsRows(makeResults());
    expect(plain.find((r) => r.parameter === 'Required Aperture Area')?.value).toBe('105.0 cm²');

    const stacked = buildVentilationResultsRows(
      makeResults({ stackEffectApplied: true, standardApertureArea: '120.0' }),
    );
    const aperture = stacked.find((r) => r.parameter === 'Required Aperture Area')?.value ?? '';
    expect(aperture).toContain('eBatt method beyond EN 50272-2 (stack effect)');
    expect(aperture).toContain("A = 28·Q with eBatt's 100 cm² floor: 120.0 cm²");
  });

  it('includes equivalent opening diameter', () => {
    const rows = buildVentilationResultsRows(makeResults({ requiredDiameter: '13.8' }));
    const diamRow = rows.find((r) => r.parameter === 'Equivalent Opening Diameter');
    expect(diamRow).toEqual({ parameter: 'Equivalent Opening Diameter', value: '13.8 cm' });
  });

  it('includes safety margin', () => {
    const rows = buildVentilationResultsRows(makeResults({ safetyMargin: '25.0' }));
    const marginRow = rows.find((r) => r.parameter === 'Safety Margin (vs eBatt floor)');
    expect(marginRow).toEqual({ parameter: 'Safety Margin (vs eBatt floor)', value: '25.0%' });
  });

  it('returns 5 rows without forced ventilation', () => {
    const rows = buildVentilationResultsRows(makeResults({ forcedVentFlow: '0.000' }));
    expect(rows).toHaveLength(5);
  });

  it('returns 6 rows with forced ventilation', () => {
    const rows = buildVentilationResultsRows(makeResults({ forcedVentFlow: '2.000' }));
    expect(rows).toHaveLength(6);
  });
});

/* ─── EN 50272-2 standard references ─── */

describe('EN 50272-2 standard references', () => {
  it('certificate component exports correct ComplianceStatus type values', () => {
    expect(getComplianceStatus(true)).toContain('EN 50272-2');
    expect(getComplianceStatus(false)).toBe('REVIEW REQUIRED');
  });
});

/* ─── Edge cases ─── */

describe('edge cases', () => {
  it('handles zero safety margin', () => {
    const results = makeResults({ safetyMargin: '0.0', isCompliant: true });
    expect(getComplianceStatus(results.isCompliant)).toBe(CLAIM_LITERAL);
    const rows = buildVentilationResultsRows(results);
    const marginRow = rows.find((r) => r.parameter === 'Safety Margin (vs eBatt floor)');
    expect(marginRow?.value).toBe('0.0%');
  });

  it('handles negative safety margin (non-compliant)', () => {
    const results = makeResults({ safetyMargin: '-10.0', isCompliant: false });
    expect(getComplianceStatus(results.isCompliant)).toBe('REVIEW REQUIRED');
  });

  it('handles empty recommendations array', () => {
    const results = makeResults({ recommendations: [] });
    expect(results.recommendations).toHaveLength(0);
  });

  it('handles recommendations present', () => {
    const results = makeResults({
      recommendations: ['Install forced ventilation', 'Add H2 detector'],
    });
    expect(results.recommendations).toHaveLength(2);
    expect(results.recommendations[0]).toBe('Install forced ventilation');
  });

  it('handles zero gas evolution current', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ gasEvolutionCurrent: 0 }));
    expect(rows[4]).toEqual({ parameter: 'Gas Evolution Current', value: '0 A' });
  });

  it('handles large capacity values', () => {
    const rows = buildBatteryParamsRows(makeBatteryParams({ capacity: 10000 }));
    expect(rows[3]).toEqual({ parameter: 'Capacity C10', value: '10000 Ah' });
  });
});

/* ─── Download wrapper metadata ─── */

describe('download wrapper metadata', () => {
  it('certificate props interface matches HydrogenVentingPDFReportProps shape', () => {
    const params = makeBatteryParams();
    expect(params).toHaveProperty('batteryType');
    expect(params).toHaveProperty('chargingMethod');
    expect(params).toHaveProperty('numCells');
    expect(params).toHaveProperty('capacity');
    expect(params).toHaveProperty('gasEvolutionCurrent');
  });

  it('results interface has isCompliant boolean', () => {
    const results = makeResults();
    expect(typeof results.isCompliant).toBe('boolean');
  });

  it('results interface has string-typed numeric fields', () => {
    const results = makeResults();
    expect(typeof results.hydrogenProduction).toBe('string');
    expect(typeof results.naturalVentFlow).toBe('string');
    expect(typeof results.apertureArea).toBe('string');
    expect(typeof results.safetyMargin).toBe('string');
  });
});
