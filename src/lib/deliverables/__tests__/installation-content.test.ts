import { describe, it, expect } from 'vitest';
import {
  getInstallationContent,
  getMaintenanceContent,
  buildInstallationContext,
  type InstallationContext,
  type InstallationContent,
  type MaintenanceContent,
} from '../installation-content';

function makeContext(overrides: Partial<InstallationContext> = {}): InstallationContext {
  return {
    batteryModel: 'Test Battery 100Ah',
    chemistry: 'vrla',
    chemistryName: 'VRLA (Valve-Regulated Lead-Acid)',
    quantity: 60,
    systemVoltage: 125,
    capacity: 100,
    cellsInSeries: 60,
    ...overrides,
  };
}

function assertNonEmptySections(content: InstallationContent): void {
  expect(content.preInstallationChecks.length).toBeGreaterThan(0);
  expect(content.handlingInstructions.length).toBeGreaterThan(0);
  expect(content.ventilationVerification.length).toBeGreaterThan(0);
  expect(content.electricalConnectionSequence.length).toBeGreaterThan(0);
  expect(content.commissioningTests.length).toBeGreaterThan(0);
}

function assertNonEmptyMaintenance(content: MaintenanceContent): void {
  expect(content.calendar.length).toBeGreaterThan(0);
  expect(content.visualInspection.length).toBeGreaterThan(0);
  expect(content.electricalTesting.length).toBeGreaterThan(0);
  expect(content.replacementCriteria.length).toBeGreaterThan(0);
  expect(content.spareParts.length).toBeGreaterThan(0);
  expect(content.emergencyProcedures.length).toBeGreaterThan(0);
}

describe('getInstallationContent', () => {
  describe('VRLA chemistry', () => {
    it('returns non-empty arrays for all sections', () => {
      const content = getInstallationContent('vrla', makeContext());
      assertNonEmptySections(content);
    });

    it('includes upright orientation in handling instructions', () => {
      const content = getInstallationContent('vrla', makeContext());
      const hasUpright = content.handlingInstructions.some(
        (item) => item.item.toLowerCase().includes('upright'),
      );
      expect(hasUpright).toBe(true);
    });

    it('includes acid spill PPE in handling instructions', () => {
      const content = getInstallationContent('vrla', makeContext());
      const hasAcidPPE = content.handlingInstructions.some(
        (item) => item.item.toLowerCase().includes('acid') && item.item.toLowerCase().includes('ppe'),
      );
      expect(hasAcidPPE).toBe(true);
    });

    it('handles AGM chemistry alias → VRLA content', () => {
      const content = getInstallationContent('AGM', makeContext({ chemistry: 'AGM' }));
      assertNonEmptySections(content);
      const hasUpright = content.handlingInstructions.some(
        (item) => item.item.toLowerCase().includes('upright'),
      );
      expect(hasUpright).toBe(true);
    });

    it('handles GEL chemistry alias → VRLA content', () => {
      const content = getInstallationContent('gel', makeContext({ chemistry: 'gel' }));
      assertNonEmptySections(content);
    });
  });

  describe('LiFePO4 chemistry', () => {
    it('returns non-empty arrays for all sections', () => {
      const ctx = makeContext({ chemistry: 'lithium' });
      const content = getInstallationContent('lithium', ctx);
      assertNonEmptySections(content);
    });

    it('includes BMS verification in pre-installation checks', () => {
      const ctx = makeContext({ chemistry: 'lithium' });
      const content = getInstallationContent('LiFePO4', ctx);
      const hasBMS = content.preInstallationChecks.some(
        (item) => item.item.toLowerCase().includes('bms'),
      );
      expect(hasBMS).toBe(true);
    });

    it('handles lithium alias', () => {
      const content = getInstallationContent('lithium', makeContext({ chemistry: 'lithium' }));
      assertNonEmptySections(content);
    });

    it('handles LFP alias', () => {
      const content = getInstallationContent('LFP', makeContext({ chemistry: 'LFP' }));
      assertNonEmptySections(content);
    });
  });

  describe('VLA chemistry', () => {
    it('returns non-empty arrays for all sections', () => {
      const ctx = makeContext({ chemistry: 'vla' });
      const content = getInstallationContent('vla', ctx);
      assertNonEmptySections(content);
    });

    it('includes full acid PPE in handling instructions', () => {
      const ctx = makeContext({ chemistry: 'vla' });
      const content = getInstallationContent('vla', ctx);
      const hasFullPPE = content.handlingInstructions.some(
        (item) => item.item.toLowerCase().includes('face shield') || item.item.toLowerCase().includes('full acid'),
      );
      expect(hasFullPPE).toBe(true);
    });

    it('includes strictly upright orientation', () => {
      const ctx = makeContext({ chemistry: 'vla' });
      const content = getInstallationContent('vla', ctx);
      const hasStrictUpright = content.handlingInstructions.some(
        (item) => item.item.toLowerCase().includes('strictly upright'),
      );
      expect(hasStrictUpright).toBe(true);
    });

    it('handles flooded alias', () => {
      const content = getInstallationContent('flooded', makeContext({ chemistry: 'flooded' }));
      assertNonEmptySections(content);
    });
  });

  describe('NiCd chemistry', () => {
    it('returns non-empty arrays for all sections', () => {
      const ctx = makeContext({ chemistry: 'nicad' });
      const content = getInstallationContent('nicad', ctx);
      assertNonEmptySections(content);
    });

    it('includes KOH electrolyte mention', () => {
      const ctx = makeContext({ chemistry: 'nicad' });
      const content = getInstallationContent('NiCd', ctx);
      const hasKOH = content.handlingInstructions.some(
        (item) => (item.item + (item.detail ?? '')).includes('KOH'),
      );
      expect(hasKOH).toBe(true);
    });

    it('uses 1.2V per cell in electrical sequence', () => {
      const ctx = makeContext({ chemistry: 'nicad', cellsInSeries: 100 });
      const content = getInstallationContent('nicad', ctx);
      const hasNominal = content.electricalConnectionSequence.some(
        (item) => item.item.includes('1.2V') || (item.detail ?? '').includes('1.2V'),
      );
      expect(hasNominal).toBe(true);
    });
  });

  describe('seismic content', () => {
    it('returns null seismicRestraint when no seismic zone', () => {
      const content = getInstallationContent('vrla', makeContext());
      expect(content.seismicRestraint).toBeNull();
    });

    it('returns seismic content when seismicZone is provided', () => {
      const ctx = makeContext({ seismicZone: 'Zone 4' });
      const content = getInstallationContent('vrla', ctx);
      expect(content.seismicRestraint).not.toBeNull();
      expect(content.seismicRestraint!.length).toBeGreaterThan(0);
    });

    it('includes the seismic zone value in content', () => {
      const ctx = makeContext({ seismicZone: 'Zone 3' });
      const content = getInstallationContent('vrla', ctx);
      const hasZone = content.seismicRestraint!.some(
        (item) => item.item.includes('Zone 3'),
      );
      expect(hasZone).toBe(true);
    });
  });

  describe('H2 airflow rate', () => {
    it('includes airflow rate in ventilation when provided', () => {
      const ctx = makeContext({ h2AirflowRate: 12.5 });
      const content = getInstallationContent('vrla', ctx);
      const hasAirflow = content.ventilationVerification.some(
        (item) => item.item.includes('12.50'),
      );
      expect(hasAirflow).toBe(true);
    });

    it('does not include specific airflow rate when not provided', () => {
      const content = getInstallationContent('vrla', makeContext());
      const hasAirflow = content.ventilationVerification.some(
        (item) => item.item.includes('m³/h'),
      );
      expect(hasAirflow).toBe(false);
    });
  });

  describe('unknown chemistry fallback', () => {
    it('falls back to VRLA for unknown chemistry string', () => {
      const content = getInstallationContent('unknown_chemistry', makeContext());
      const hasUpright = content.handlingInstructions.some(
        (item) => item.item.toLowerCase().includes('upright'),
      );
      expect(hasUpright).toBe(true);
    });
  });
});

describe('getMaintenanceContent', () => {
  describe('VRLA maintenance', () => {
    it('returns non-empty arrays for all sections', () => {
      assertNonEmptyMaintenance(getMaintenanceContent('vrla'));
    });

    it('includes impedance testing in calendar', () => {
      const content = getMaintenanceContent('vrla');
      const hasImpedance = content.calendar.some(
        (task) => task.task.toLowerCase().includes('impedance'),
      );
      expect(hasImpedance).toBe(true);
    });
  });

  describe('LiFePO4 maintenance', () => {
    it('returns non-empty arrays for all sections', () => {
      assertNonEmptyMaintenance(getMaintenanceContent('LiFePO4'));
    });

    it('includes BMS health check in calendar', () => {
      const content = getMaintenanceContent('LiFePO4');
      const hasBMS = content.calendar.some(
        (task) => task.task.toLowerCase().includes('bms health check'),
      );
      expect(hasBMS).toBe(true);
    });

    it('includes thermal event in emergency procedures', () => {
      const content = getMaintenanceContent('lithium');
      const hasThermal = content.emergencyProcedures.some(
        (proc) => proc.toLowerCase().includes('thermal'),
      );
      expect(hasThermal).toBe(true);
    });
  });

  describe('VLA maintenance', () => {
    it('returns non-empty arrays for all sections', () => {
      assertNonEmptyMaintenance(getMaintenanceContent('vla'));
    });

    it('includes electrolyte level check in calendar', () => {
      const content = getMaintenanceContent('vla');
      const hasElectrolyte = content.calendar.some(
        (task) => task.task.toLowerCase().includes('electrolyte level'),
      );
      expect(hasElectrolyte).toBe(true);
    });

    it('includes specific gravity measurement', () => {
      const content = getMaintenanceContent('vla');
      const hasSG = content.calendar.some(
        (task) => task.task.toLowerCase().includes('specific gravity'),
      );
      expect(hasSG).toBe(true);
    });
  });

  describe('NiCd maintenance', () => {
    it('returns non-empty arrays for all sections', () => {
      assertNonEmptyMaintenance(getMaintenanceContent('NiCd'));
    });

    it('references IEEE 1106 for capacity testing', () => {
      const content = getMaintenanceContent('nicad');
      const hasIEEE1106 = content.calendar.some(
        (task) => task.procedure.includes('IEEE 1106'),
      );
      expect(hasIEEE1106).toBe(true);
    });

    it('includes boric acid for alkali spill in emergency', () => {
      const content = getMaintenanceContent('NiCd');
      const hasBoric = content.emergencyProcedures.some(
        (proc) => proc.toLowerCase().includes('boric acid'),
      );
      expect(hasBoric).toBe(true);
    });
  });

  describe('replacement criteria', () => {
    it('includes 80% capacity threshold for all chemistries', () => {
      for (const chem of ['vrla', 'vla', 'lithium', 'nicad']) {
        const content = getMaintenanceContent(chem);
        const has80 = content.replacementCriteria.some(
          (c) => c.includes('80%'),
        );
        expect(has80).toBe(true);
      }
    });
  });
});

describe('buildInstallationContext', () => {
  it('builds context from workflow data', () => {
    const ctx = buildInstallationContext({
      requirements: { chemistry: 'VRLA', systemVoltage: 125, batteryModel: 'PowerSafe SBS' },
      sizingResult: { cellsInSeries: 60, requiredCellCapacity: 200 },
      spatialResult: { room: { length: 6, width: 4 } },
    });
    expect(ctx.chemistry).toBe('vrla');
    expect(ctx.systemVoltage).toBe(125);
    expect(ctx.cellsInSeries).toBe(60);
    expect(ctx.capacity).toBe(200);
    expect(ctx.batteryModel).toBe('PowerSafe SBS');
    expect(ctx.roomDimensions).toEqual({ length: 6, width: 4, height: 3 });
  });

  it('extracts H2 airflow from workflow steps', () => {
    const ctx = buildInstallationContext({
      requirements: { chemistry: 'vla' },
      sizingResult: { cellsInSeries: 60 },
      spatialResult: null,
      steps: [
        { step: 'h2_venting', status: 'complete', input_params: { airflowRate: 15.7 } },
      ],
    });
    expect(ctx.h2AirflowRate).toBe(15.7);
  });

  it('handles missing requirements gracefully', () => {
    const ctx = buildInstallationContext({
      requirements: null,
      sizingResult: null,
      spatialResult: null,
    });
    expect(ctx.chemistry).toBe('vrla');
    expect(ctx.systemVoltage).toBe(125);
    expect(ctx.cellsInSeries).toBe(0);
  });

  it('sets seismicZone when present in requirements', () => {
    const ctx = buildInstallationContext({
      requirements: { seismicZone: 'Zone 4' },
      sizingResult: null,
      spatialResult: null,
    });
    expect(ctx.seismicZone).toBe('Zone 4');
  });

  it('leaves seismicZone undefined when not present', () => {
    const ctx = buildInstallationContext({
      requirements: { chemistry: 'vrla' },
      sizingResult: null,
      spatialResult: null,
    });
    expect(ctx.seismicZone).toBeUndefined();
  });
});
