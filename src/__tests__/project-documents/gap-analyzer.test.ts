/**
 * Tests for gap analyzer (EBATT-052 Sprint 2).
 */
import { describe, it, expect } from 'vitest';
import { analyzeGaps, isFieldSatisfied } from '@/lib/project-documents/gap-analyzer';
import { identifyGaps } from '@/lib/project-documents/extraction-schemas';

/** Audit J1 run 2 (#1124): the load is listed but never totalled. Verbatim from EBATT-544 §8.A. */
const AUDIT_J1_RUN2: Record<string, unknown> = {
  projectType: 'substation',
  systemVoltage: 108,
  backupDuration: 8,
  preferredChemistry: 'VRLA',
  complianceStandards: ['IEEE 485-2020', 'IEEE 1188', 'IEEE 1375', 'IEEE 946'],
  designLifeYears: 10,
  designMarginPercent: 15,
  agingFactor: 1.25,
  ambientTemperature: 30,
  temperatureCompensation: true,
  loadSummary: 'Standing load (protection/control/comms), continuous, 2500W (~23.15A), 480min; Breaker momentary trip (10 feeders x 5A), momentary, 50A, 1min; Breaker momentary close (10 feeders x 10A), momentary, 100A, 1min',
};

/** Critical fields of the general type other than the load, so only the load decides the gate. */
const BASE = { systemVoltage: 48, backupDuration: 4 };

function criticalFields(params: Record<string, unknown>, type: 'substation' | 'general'): string[] {
  return analyzeGaps(params, type).criticalGaps.map((g) => g.field);
}

describe('gap-analyzer', () => {
  describe('analyzeGaps — substation', () => {
    it('should identify all gaps for empty params', () => {
      const result = analyzeGaps({}, 'substation');

      expect(result.criticalGaps.length).toBeGreaterThan(0);
      expect(result.optionalGaps.length).toBeGreaterThan(0);
      expect(result.completenessPercent).toBe(0);
      expect(result.canStartWorkflow).toBe(false);
    });

    it('should return zero critical gaps when all critical fields present', () => {
      const params = {
        systemVoltage: 125,
        backupDuration: 4,
        totalContinuousLoad: 50,
        loadSummary: 'Relay, continuous, 5A',
      };
      const result = analyzeGaps(params, 'substation');

      expect(result.criticalGaps).toHaveLength(0);
      expect(result.canStartWorkflow).toBe(true);
    });

    it('should include substation-specific critical field (loadSummary)', () => {
      const result = analyzeGaps({}, 'substation');

      const criticalFields = result.criticalGaps.map((g) => g.field);
      expect(criticalFields).toContain('loadSummary');
    });

    it('should include substation-specific optional fields', () => {
      const result = analyzeGaps({}, 'substation');

      const optionalFields = result.optionalGaps.map((g) => g.field);
      expect(optionalFields).toContain('stationType');
      expect(optionalFields).toContain('switchgearType');
    });
  });

  describe('analyzeGaps — data_center', () => {
    it('should require tierLevel and redundancy', () => {
      const result = analyzeGaps({}, 'data_center');

      const criticalFields = result.criticalGaps.map((g) => g.field);
      expect(criticalFields).toContain('tierLevel');
      expect(criticalFields).toContain('redundancy');
    });

    it('should return canStartWorkflow when data center critical fields met', () => {
      const params = {
        systemVoltage: 48,
        backupDuration: 0.25,
        totalContinuousLoad: 200,
        tierLevel: 3,
        redundancy: '2N',
      };
      const result = analyzeGaps(params, 'data_center');

      expect(result.canStartWorkflow).toBe(true);
    });
  });

  describe('analyzeGaps — telecom_ups', () => {
    it('should require equipmentLoad', () => {
      const result = analyzeGaps({}, 'telecom_ups');

      const criticalFields = result.criticalGaps.map((g) => g.field);
      expect(criticalFields).toContain('equipmentLoad');
    });
  });

  describe('analyzeGaps — renewable', () => {
    it('should require cyclesPerDay and depthOfDischarge', () => {
      const result = analyzeGaps({}, 'renewable');

      const criticalFields = result.criticalGaps.map((g) => g.field);
      expect(criticalFields).toContain('cyclesPerDay');
      expect(criticalFields).toContain('depthOfDischarge');
    });
  });

  describe('analyzeGaps — general', () => {
    it('should only require base critical fields', () => {
      const result = analyzeGaps({}, 'general');

      const criticalFields = result.criticalGaps.map((g) => g.field);
      expect(criticalFields).toContain('systemVoltage');
      expect(criticalFields).toContain('backupDuration');
      expect(criticalFields).toContain('totalContinuousLoad');
      expect(criticalFields).toHaveLength(3); // only base critical, no type-specific
    });
  });

  describe('completenessPercent', () => {
    it('should be 100% when all fields present', () => {
      const params = {
        systemVoltage: 125,
        backupDuration: 4,
        totalContinuousLoad: 50,
        roomLength: 6,
        roomWidth: 4,
        roomHeight: 3,
        ambientTemperature: 25,
        preferredChemistry: 'VRLA',
        designLifeYears: 20,
        complianceStandards: ['IEEE 485'],
        designMarginPercent: 10,
        agingFactor: 1.25,
        preferredManufacturer: 'EnerSys',
        seismicZone: 'Zone 1',
      };
      const result = analyzeGaps(params, 'general');

      expect(result.completenessPercent).toBe(100);
    });

    it('should calculate correct percentage for partial extraction', () => {
      // general has 3 critical + 11 optional = 14 total fields (9 base optional + 2 general-specific)
      const params = {
        systemVoltage: 125,
        backupDuration: 4,
        totalContinuousLoad: 50,
        roomLength: 6,
        roomWidth: 4,
        // 5 out of 14 present
      };
      const result = analyzeGaps(params, 'general');

      // 5 present / (3 critical + 9 base optional + 2 general optional) = 5/14 ≈ 36%
      expect(result.completenessPercent).toBeGreaterThan(30);
      expect(result.completenessPercent).toBeLessThan(40);
    });

    it('should treat empty strings as missing', () => {
      const params = {
        complianceStandards: [],
        loadSummary: '',
      };
      const result = analyzeGaps(params, 'substation');

      const criticalFields = result.criticalGaps.map((g) => g.field);
      expect(criticalFields).toContain('loadSummary');
    });
  });

  describe('gap severity', () => {
    it('should mark all critical gaps as severity critical', () => {
      const result = analyzeGaps({}, 'substation');
      for (const gap of result.criticalGaps) {
        expect(gap.severity).toBe('critical');
      }
    });

    it('should mark all optional gaps as severity optional', () => {
      const result = analyzeGaps({}, 'substation');
      for (const gap of result.optionalGaps) {
        expect(gap.severity).toBe('optional');
      }
    });

    it('should include description for each gap', () => {
      const result = analyzeGaps({}, 'substation');
      for (const gap of [...result.criticalGaps, ...result.optionalGaps]) {
        expect(gap.description).toBeTruthy();
        expect(gap.description.length).toBeGreaterThan(5);
      }
    });
  });

  describe('EBATT-544 alternatives', () => {
    it('should open the gate for the audit J1 run-2 extraction that lists but does not total the load', () => {
      const result = analyzeGaps(AUDIT_J1_RUN2, 'substation');
      expect(result.canStartWorkflow).toBe(true);
      expect(result.criticalGaps.map((g) => g.field)).not.toContain('totalContinuousLoad');
    });

    it('should not report totalContinuousLoad from identifyGaps for the audit J1 run-2 extraction', () => {
      expect(identifyGaps(AUDIT_J1_RUN2)).not.toContain('totalContinuousLoad');
    });

    it.each(['2500 W', '2.5 kW', '23.15A', '2500W (~23.15A)'])(
      'should satisfy totalContinuousLoad when a continuous entry is rated %s',
      (rating) => {
        const params = { ...BASE, loadSummary: `Standing, continuous, ${rating}, 480min` };
        expect(isFieldSatisfied(params, 'totalContinuousLoad')).toBe(true);
      },
    );

    it('should keep totalContinuousLoad critical when only momentary and non_continuous loads are listed', () => {
      const params = {
        ...BASE,
        loadSummary: 'Trip coils, momentary, 50A, 1min; Emergency lighting, non_continuous, 10A, 60min',
      };
      expect(criticalFields(params, 'general')).toContain('totalContinuousLoad');
    });

    it.each([
      'Standing load, continuous',
      'Standing, continuous, 0 W, 480min',
      'Standing, continuous, 2500 Wh, 480min',
    ])('should not satisfy totalContinuousLoad from %s', (loadSummary) => {
      expect(isFieldSatisfied({ ...BASE, loadSummary }, 'totalContinuousLoad')).toBe(false);
    });

    it('should satisfy totalContinuousLoad when the load name contains commas', () => {
      const params = { ...BASE, loadSummary: 'Protection, control and comms, continuous, 2500W, 480min' };
      expect(isFieldSatisfied(params, 'totalContinuousLoad')).toBe(true);
    });

    it('should satisfy totalContinuousLoad from totalLoadAmps alone', () => {
      expect(isFieldSatisfied({ totalLoadAmps: 23.15 }, 'totalContinuousLoad')).toBe(true);
    });

    it('should satisfy loadSummary and totalContinuousLoad from a readable load schedule', () => {
      const params = { ...BASE, loadScheduleSummary: '0-1min: 73A; 1-479min: 23A; 479-480min: 116A' };
      const critical = criticalFields(params, 'substation');
      expect(critical).not.toContain('loadSummary');
      expect(critical).not.toContain('totalContinuousLoad');
    });

    it('should keep loadSummary and totalContinuousLoad critical for an unreadable load schedule', () => {
      const critical = criticalFields({ ...BASE, loadScheduleSummary: '0-1min: 2500W + 50A' }, 'substation');
      expect(critical).toContain('loadSummary');
      expect(critical).toContain('totalContinuousLoad');
    });

    it('should count ambientTemperature as stated when both ends of the range are present', () => {
      const withRange = analyzeGaps({ ...BASE, ambientTemperatureMin: 15, ambientTemperatureMax: 30 }, 'general');
      const without = analyzeGaps(BASE, 'general');
      expect(withRange.optionalGaps.map((g) => g.field)).not.toContain('ambientTemperature');
      // general: 3 critical + 11 optional = 14 fields; 3/14 → 21 %, 2/14 → 14 %
      expect(withRange.completenessPercent).toBe(21);
      expect(without.completenessPercent).toBe(14);
      expect(identifyGaps({ ambientTemperatureMin: 15, ambientTemperatureMax: 30 })).not.toContain('ambientTemperature');
    });

    it('should keep the ambientTemperature gap when only the range minimum is present', () => {
      const result = analyzeGaps({ ...BASE, ambientTemperatureMin: 15 }, 'general');
      expect(result.optionalGaps.map((g) => g.field)).toContain('ambientTemperature');
      expect(identifyGaps({ ambientTemperatureMin: 15 })).toContain('ambientTemperature');
    });

    it('should treat an empty string as missing in both isFieldSatisfied and identifyGaps', () => {
      expect(isFieldSatisfied({ systemVoltage: '' }, 'systemVoltage')).toBe(false);
      expect(identifyGaps({ preferredChemistry: '' })).toContain('preferredChemistry');
    });
  });

  describe('EBATT-778 acceptable chemistries', () => {
    const STATED = { systemVoltage: 125, backupDuration: 8, totalContinuousLoad: 40 };
    const optional = (params: Record<string, unknown>): string[] =>
      analyzeGaps(params, 'general').optionalGaps.map((g) => g.field);

    it('should clear the preferredChemistry gap and keep the gate open when several are acceptable', () => {
      const params = { ...STATED, acceptableChemistries: ['VRLA', 'VLA', 'NiCd'] };
      expect(analyzeGaps(params, 'general').canStartWorkflow).toBe(true);
      expect(optional(params)).not.toContain('preferredChemistry');
    });

    it('should keep preferredChemistry an optional gap that never closes the gate without the list', () => {
      expect(analyzeGaps(STATED, 'general').canStartWorkflow).toBe(true);
      expect(optional(STATED)).toContain('preferredChemistry');
    });

    it('should satisfy preferredChemistry only from a list of two or more', () => {
      expect(isFieldSatisfied({ acceptableChemistries: ['VRLA', 'NiCd'] }, 'preferredChemistry')).toBe(true);
      expect(isFieldSatisfied({ acceptableChemistries: ['NiCd'] }, 'preferredChemistry')).toBe(false);
      expect(isFieldSatisfied({}, 'preferredChemistry')).toBe(false);
    });
  });
});
