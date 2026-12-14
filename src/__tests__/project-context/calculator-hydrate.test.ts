import { describe, it, expect, vi } from 'vitest';
import { calculateIEEE485BatterySize } from '@/lib/calculations/server/engine-ieee485';
import {
  hydrateIEEE485FromProject,
  projectStepsToCalculatorLoads,
  buildIEEE485Patch,
  hydrateH2VentFromProject,
  buildH2VentPatch,
  restorableH2VentInputs,
  sameH2VentInputs,
  sameH2VentRoom,
  openH2VentForm,
  CHEMISTRY_TO_CALC,
  CALC_TO_CHEMISTRY,
  CHEMISTRY_TO_H2_TYPE,
  APPLICATION_TO_INDUSTRY,
  INDUSTRY_TO_APPLICATION,
  type IEEE485Hydration,
  type H2VentHydration,
  type H2VentInputs,
} from '@/lib/project-context/calculator-hydrate';
import type { ProjectContext, SelectedBattery, WorkflowStage, StageStatus } from '@/lib/project-context/types';
import { ProjectContextPatchSchema } from '@/lib/project-context/schemas';
import type { LoadStep as CalculatorLoad } from '@/lib/calculations/shared/types';

// EBATT-540: the engine module imports 'server-only' (Next.js build guard — no-op in tests).
vi.mock('server-only', () => ({}));

const DEFAULTS: IEEE485Hydration = {
  batteryType: 'vrla',
  industry: 'dataCenter',
  systemVoltage: '48',
  temperature: '25',
  designMargin: '1.15',
  loads: [],
};

/** Minimal ProjectContext for testing — only fields used by hydration */
function makeProject(overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    id: 'test-id',
    userId: 'u1',
    name: 'Test',
    projectCode: 'PRJ-FIXTURE',
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    archivedAt: null,
    stage: 1 as WorkflowStage,
    stageStatuses: { 1: 'not-started', 2: 'not-started', 3: 'not-started', 4: 'not-started', 5: 'not-started', 6: 'not-started', 7: 'not-started', 8: 'not-started', 9: 'not-started', 10: 'not-started' } as Record<WorkflowStage, StageStatus>,
    projectType: 'battery',
    application: null,
    location: { country: null, region: null, lat: null, lng: null, altitudeM: null, seismicZone: null },
    systemVoltageV: null,
    loadProfile: { presetId: null, steps: [] },
    backupTimeMinutes: null,
    temperatureRangeC: null,
    redundancy: null,
    standards: [],
    chemistryPreference: null,
    seismicZone: null,
    ieee485Result: null,
    dcSystemResult: null,
    h2VentResult: null,
    selectedBattery: { batteryId: null, userBatteryId: null, quantity: null, seriesGroups: null, parallelGroups: null },
    shortlistBatteryIds: [],
    riskAssessment: null,
    escalationStatus: null,
    escalationId: null,
    rfqId: null,
    rfqStatus: null,
    manufacturersInvited: [],
    normalisedQuoteIds: [],
    selectedQuoteId: null,
    roomDimensions: { lengthM: null, widthM: null, heightM: null },
    cabinetPlacements: [],
    clearanceValidation: null,
    h2ZoneResult: null,
    layoutArtifacts: {},
    ventPorts: [],
    ventilationResult: null,
    sectorPreset: null,
    selectedCandidateIndex: null,
    placementOverrides: null,
    drawingSet: null,
    documentRegisterId: null,
    designPackageId: null,
    complianceChecklistItems: [],
    hybridTopology: null,
    hybridSimulationId: null,
    hybridOptimisationId: null,
    hybridSelectedDesign: null,
    primaryConversationId: null,
    pinnedArtifactIds: [],
    versionLabel: null,
    parentVersionId: null,
    ...overrides,
  };
}

describe('hydrateIEEE485FromProject', () => {
  it('should return defaults when project is null', () => {
    expect(hydrateIEEE485FromProject(null, DEFAULTS)).toEqual(DEFAULTS);
  });

  it('should return defaults when project has no relevant fields', () => {
    const project = makeProject();
    expect(hydrateIEEE485FromProject(project, DEFAULTS)).toEqual(DEFAULTS);
  });

  it('should map chemistryPreference to batteryType', () => {
    for (const [pcChem, calcType] of Object.entries(CHEMISTRY_TO_CALC)) {
      const project = makeProject({ chemistryPreference: pcChem });
      const result = hydrateIEEE485FromProject(project, DEFAULTS);
      expect(result.batteryType).toBe(calcType);
    }
  });

  it('should map application to industry', () => {
    for (const [app, ind] of Object.entries(APPLICATION_TO_INDUSTRY)) {
      const project = makeProject({ application: app as ProjectContext['application'] });
      const result = hydrateIEEE485FromProject(project, DEFAULTS);
      expect(result.industry).toBe(ind);
    }
  });

  it('should map systemVoltageV to systemVoltage string', () => {
    const project = makeProject({ systemVoltageV: 110 });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result.systemVoltage).toBe('110');
  });

  it('should map temperatureRangeC.min to temperature string', () => {
    const project = makeProject({ temperatureRangeC: { min: 15, max: 35 } });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result.temperature).toBe('15');
  });

  it('should ignore unknown chemistry values', () => {
    const project = makeProject({ chemistryPreference: 'SodiumIon' });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result.batteryType).toBe(DEFAULTS.batteryType);
  });
});

describe('buildIEEE485Patch', () => {
  it('should include ieee485Result in patch', () => {
    const patch = buildIEEE485Patch({
      batteryType: 'vrla',
      industry: 'dataCenter',
      systemVoltage: '48',
      ieee485Result: { capacity: 200 },
      currentStage: 1 as WorkflowStage,
    });
    expect(patch.ieee485Result).toEqual({ capacity: 200 });
  });

  it('should reverse-map chemistry', () => {
    for (const [calcType, pcChem] of Object.entries(CALC_TO_CHEMISTRY)) {
      const patch = buildIEEE485Patch({
        batteryType: calcType,
        industry: 'dataCenter',
        systemVoltage: '48',
        ieee485Result: null,
        currentStage: 1 as WorkflowStage,
      });
      expect(patch.chemistryPreference).toBe(pcChem);
    }
  });

  it('should advance stage to 4 when below', () => {
    const patch = buildIEEE485Patch({
      batteryType: 'vrla',
      industry: 'dataCenter',
      systemVoltage: '48',
      ieee485Result: null,
      currentStage: 2 as WorkflowStage,
    });
    expect(patch.stage).toBe(4);
  });

  it('should NOT regress stage when already at or above 4', () => {
    const patch = buildIEEE485Patch({
      batteryType: 'vrla',
      industry: 'dataCenter',
      systemVoltage: '48',
      ieee485Result: null,
      currentStage: 6 as WorkflowStage,
    });
    expect(patch.stage).toBeUndefined();
  });

  it('should send no stageStatuses (D5: status is derived on read)', () => {
    const patch = buildIEEE485Patch({
      batteryType: 'vrla',
      industry: 'dataCenter',
      systemVoltage: '48',
      ieee485Result: null,
      currentStage: 1 as WorkflowStage,
    });
    expect(patch).not.toHaveProperty('stageStatuses');
  });

  it('should reverse-map application from industry when currentApplication is null', () => {
    for (const [ind, app] of Object.entries(INDUSTRY_TO_APPLICATION)) {
      const patch = buildIEEE485Patch({
        batteryType: 'vrla',
        industry: ind,
        systemVoltage: '48',
        ieee485Result: null,
        currentStage: 1 as WorkflowStage,
        currentApplication: null,
      });
      expect(patch.application).toBe(app);
    }
  });

  // #40: prevent the calculator from silently overwriting a user-chosen
  // project.application whenever a calc runs. Only patch when currently null.
  it('should NOT overwrite application when currentApplication is already set (#40)', () => {
    const patch = buildIEEE485Patch({
      batteryType: 'vrla',
      industry: 'dataCenter',
      systemVoltage: '48',
      ieee485Result: null,
      currentStage: 1 as WorkflowStage,
      currentApplication: 'ups',
    });
    expect(patch.application).toBeUndefined();
  });

  // #40: backwards-compat when the caller doesn't pass currentApplication
  // (treat undefined as "first time" so initialization still works).
  it('should patch application when currentApplication is undefined (first-time init)', () => {
    const patch = buildIEEE485Patch({
      batteryType: 'vrla',
      industry: 'dataCenter',
      systemVoltage: '48',
      ieee485Result: null,
      currentStage: 1 as WorkflowStage,
    });
    expect(patch.application).toBe('data_center');
  });

  // EBATT-550 (D5): the EBATT-248 S5 stale stamp moved to the server's layout basis.
  it('should not stamp a layout stale; the server derives it from the layout basis (EBATT-545)', () => {
    const patch = buildIEEE485Patch({
      batteryType: 'vrla',
      industry: 'dataCenter',
      systemVoltage: '48',
      ieee485Result: { requiredCellCapacity: 320 },
      currentStage: 9 as WorkflowStage,
    });
    expect(patch).not.toHaveProperty('stageStatuses');
    expect(patch.stage).toBeUndefined();
  });
});

describe('EBATT-554 buildIEEE485Patch loadProfile', () => {
  const calcRow = (id: number, description: string, power: number, startTime: number, endTime: number): CalculatorLoad => ({
    id, type: 'dc', power, current: 0, startTime, endTime,
    duration: endTime - startTime, powerFactor: 1, inverterEfficiency: 0.92, description,
  });
  const ROWS = [calcRow(1, 'Standing load', 2.5, 0, 480), calcRow(2, 'Breaker close', 13.3, 479, 480)];
  const BASE = {
    batteryType: 'vrla', industry: 'dataCenter', systemVoltage: '108',
    ieee485Result: { capacity: 200 }, currentStage: 4 as WorkflowStage,
  };

  it('should write the rows as a schema-valid loadProfile of duty-cycle periods', () => {
    const patch = buildIEEE485Patch({ ...BASE, loads: ROWS });
    expect(patch.loadProfile?.presetId).toBeNull();
    const steps = patch.loadProfile?.steps ?? [];
    expect(steps.map((s) => [s.durationMinutes, s.label])).toEqual([
      [479, 'Standing load'],
      [1, 'Standing load + Breaker close'],
    ]);
    expect(steps[0].loadKw).toBe(2.5);
    expect(steps[1].loadKw).toBeCloseTo(15.8);
    expect(ProjectContextPatchSchema.shape.loadProfile.safeParse(patch.loadProfile).success).toBe(true);
  });

  it('should not write loadProfile when no loads are passed', () => {
    expect('loadProfile' in buildIEEE485Patch(BASE)).toBe(false);
  });

  it('should not write loadProfile when the rows leave an idle period', () => {
    const patch = buildIEEE485Patch({ ...BASE, loads: [calcRow(1, 'A', 5, 0, 60), calcRow(2, 'B', 5, 120, 180)] });
    expect('loadProfile' in patch).toBe(false);
  });

  it('should hydrate the written loadProfile back to rows ending at the last row end', () => {
    const patch = buildIEEE485Patch({ ...BASE, loads: ROWS });
    const loads = hydrateIEEE485FromProject(
      makeProject({ systemVoltageV: 108, loadProfile: patch.loadProfile! }),
      DEFAULTS,
    ).loads;
    expect(loads).toHaveLength(2);
    expect(loads[1].endTime).toBe(480);
    expect(loads[0].power).toBe(2.5);
    expect(loads[1].power).toBeCloseTo(15.8);
  });
});

// ---------------------------------------------------------------------------
// EBATT-540 Sprint 1: range kept on save, D8 pre-fill, restorable saved result
// ---------------------------------------------------------------------------

/** The three seed steps of the 108 VDC sample spec — byte-equal to scripts/seed-zero-reentry-e2e.ts:44-46. */
const SEED_STEPS = [
  { durationMinutes: 1, loadKw: 7.9, label: 'Standing + breaker trip' },
  { durationMinutes: 478, loadKw: 2.5, label: 'Standing load' },
  { durationMinutes: 1, loadKw: 13.3, label: 'Standing + breaker close' },
];

/** A real engine result after the JSON round trip that D1 storage applies. */
function storedEngineResult(): Record<string, unknown> {
  const r = calculateIEEE485BatterySize(
    projectStepsToCalculatorLoads(SEED_STEPS, 108), 'vrla', 15, 1.15, 108, 1.25,
  );
  return JSON.parse(JSON.stringify(r)) as Record<string, unknown>;
}

describe('EBATT-540 buildIEEE485Patch temperature range', () => {
  it('should not write temperatureRangeC from the single sizing temperature (#1126)', () => {
    const patch = buildIEEE485Patch({
      batteryType: 'vrla',
      industry: 'dataCenter',
      systemVoltage: '108',
      ieee485Result: null,
      currentStage: 1 as WorkflowStage,
    });
    expect(patch.chemistryPreference).toBe('VRLA');
    expect(patch.systemVoltageV).toBe(108);
    expect('temperatureRangeC' in patch).toBe(false);
  });
});

describe('EBATT-540 hydrateIEEE485FromProject D8 sizing inputs', () => {
  it('should pre-fill all four D8 inputs, the sizing basis winning over the range minimum', () => {
    const project = makeProject({
      temperatureRangeC: { min: 15, max: 30 },
      sizingInputs: {
        agingFactor: 1.25, endOfDischargeVpc: 1.85, designMarginFactor: 1.2,
        sizingTemperatureC: 12, designLifeYears: 20,
      },
    });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result.temperature).toBe('12');
    expect(result.designMargin).toBe('1.2');
    expect(result.savedDesignMargin).toBe('1.2');
    expect(result.agingFactor).toBe('1.25');
    expect(result.endOfDischargeVoltage).toBe('1.85');
  });

  it('should leave the optional keys absent when every D8 input is null', () => {
    const project = makeProject({
      temperatureRangeC: { min: 15, max: 30 },
      sizingInputs: {
        agingFactor: null, endOfDischargeVpc: null, designMarginFactor: null,
        sizingTemperatureC: null, designLifeYears: null,
      },
    });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result.temperature).toBe('15');
    expect(result.designMargin).toBe(DEFAULTS.designMargin);
    expect(result).not.toHaveProperty('savedDesignMargin');
    expect(result).not.toHaveProperty('agingFactor');
    expect(result).not.toHaveProperty('endOfDischargeVoltage');
    expect(result).not.toHaveProperty('savedResult');
  });

  it('should behave as before when the project has no sizingInputs', () => {
    const project = makeProject({ systemVoltageV: 110, temperatureRangeC: { min: 15, max: 30 } });
    expect(project.sizingInputs).toBeUndefined();
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result).not.toHaveProperty('savedDesignMargin');
    expect(result).toEqual({
      ...DEFAULTS, systemVoltage: '110', temperature: '15',
    });
  });
});

describe('EBATT-540 hydrateIEEE485FromProject savedResult', () => {
  it('should restore a real engine result that went through a JSON round trip (#1127)', () => {
    const stored = storedEngineResult();
    const result = hydrateIEEE485FromProject(makeProject({ ieee485Result: stored }), DEFAULTS);
    expect(result.savedResult).toEqual(stored);
  });

  const withoutKey = (key: string): Record<string, unknown> => {
    const r = structuredClone(storedEngineResult());
    delete r[key];
    return r;
  };
  const withKey = (key: string, value: unknown): Record<string, unknown> => ({
    ...structuredClone(storedEngineResult()), [key]: value,
  });
  const firstPeriodWithoutActiveLoads = (): Record<string, unknown> => {
    const r = structuredClone(storedEngineResult());
    delete (r.periods as Record<string, unknown>[])[0].activeLoads;
    return r;
  };

  it('should restore a post-EBATT-986 result carrying datasheetKtApplied and an envelope-only flag', () => {
    const stored = {
      ...withKey('subHourFloorApplied', false),
      datasheetKtApplied: true,
    };
    const result = hydrateIEEE485FromProject(makeProject({ ieee485Result: stored }), DEFAULTS);
    expect(result.savedResult).toEqual(stored);
  });

  it('should restore a pre-EBATT-986 result with the old flag and no datasheetKtApplied key', () => {
    const stored = withKey('subHourFloorApplied', true);
    expect('datasheetKtApplied' in stored).toBe(false);
    const result = hydrateIEEE485FromProject(makeProject({ ieee485Result: stored }), DEFAULTS);
    expect(result.savedResult).toEqual(stored);
  });

  it.each<[string, unknown]>([
    ['null', null],
    ['a string', 'x'],
    ['an empty object', {}],
    ['a result without worstCaseKtPeriod (older engine)', withoutKey('worstCaseKtPeriod')],
    ['a result with requiredCellCapacity 0', withKey('requiredCellCapacity', 0)],
    ['a result whose periods is not an array', withKey('periods', 'x')],
    ['a result whose first period lacks activeLoads', firstPeriodWithoutActiveLoads()],
    ['a result with non-string warnings', withKey('warnings', [1])],
  ])('should not restore %s', (_label, stored) => {
    const result = hydrateIEEE485FromProject(makeProject({ ieee485Result: stored }), DEFAULTS);
    expect(result).not.toHaveProperty('savedResult');
  });
});

describe('EBATT-554 hydrateIEEE485FromProject backup-time default (D-5)', () => {
  const STEP = [{ durationMinutes: 60, loadKw: 5, label: 'Load' }];
  const withSteps = (systemVoltageV: number | null): ProjectContext =>
    makeProject({ systemVoltageV, backupTimeMinutes: 480, loadProfile: { presetId: null, steps: STEP } });

  it('should give the backup time as defaultLoadMinutes when the project holds no steps', () => {
    const result = hydrateIEEE485FromProject(makeProject({ backupTimeMinutes: 480 }), DEFAULTS);
    expect(result.defaultLoadMinutes).toBe(480);
    expect(result.loads).toEqual(DEFAULTS.loads);
  });

  it('should map the steps and give no defaultLoadMinutes when steps and a voltage are held', () => {
    const result = hydrateIEEE485FromProject(withSteps(108), DEFAULTS);
    expect(result.loads).toHaveLength(1);
    expect('defaultLoadMinutes' in result).toBe(false);
  });

  it('should give neither mapped loads nor defaultLoadMinutes when steps are held without a voltage', () => {
    const result = hydrateIEEE485FromProject(withSteps(null), DEFAULTS);
    expect(result.loads).toEqual(DEFAULTS.loads);
    expect('defaultLoadMinutes' in result).toBe(false);
  });

  it.each<[number | null, number | undefined]>([
    [480, 480],
    [null, undefined],
    [0, undefined],
  ])('should handle a legacy record with no loadProfile and backup time %s', (backup, expected) => {
    const legacy = { ...makeProject({ backupTimeMinutes: backup }), loadProfile: undefined } as unknown as ProjectContext;
    const result = hydrateIEEE485FromProject(legacy, DEFAULTS);
    expect(result.defaultLoadMinutes).toBe(expected);
    expect('defaultLoadMinutes' in result).toBe(expected !== undefined);
  });
});

// ---------------------------------------------------------------------------
// H2 Venting hydration (EBATT-203 Sprint 2)
// ---------------------------------------------------------------------------

const IEEE_54_320 = { cellsInSeries: 54, requiredCellCapacity: 320 };

/** EBATT-543: a complete 9S×2P selection of a 6-cell 200 Ah block. */
function makeSelected(overrides: Partial<SelectedBattery> = {}, chemistry = 'VRLA'): SelectedBattery {
  return {
    batteryId: 'bat-1', userBatteryId: null, quantity: 18, seriesGroups: 9, parallelGroups: 2,
    snapshot: {
      batteryId: 'bat-1', model: 'M-200', manufacturer: 'Acme', chemistry, blockVoltageV: 12,
      cellCount: 6, capacityAh: 200, dimensionsMm: { lengthMm: 500, widthMm: 250, heightMm: 300 },
      weightKg: null, capturedAt: '2026-01-01T00:00:00Z',
    },
    ...overrides,
  };
}

const H2_DEFAULTS: H2VentHydration = {
  batteryType: 'VRLA',
  numCells: '24',
  batteryCapacity: '100',
  length: '5',
  width: '4',
  height: '3',
  ambientTemp: '25',
};

describe('hydrateH2VentFromProject', () => {
  it('should return defaults when project is null', () => {
    expect(hydrateH2VentFromProject(null, H2_DEFAULTS)).toEqual(H2_DEFAULTS);
  });

  it('should map chemistryPreference to H2 battery type (NiCd→NiCad)', () => {
    for (const [pcChem, h2Type] of Object.entries(CHEMISTRY_TO_H2_TYPE)) {
      const project = makeProject({ chemistryPreference: pcChem });
      const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
      expect(result.batteryType).toBe(h2Type);
    }
  });

  it('should skip LiFePO4 chemistry (leave as default)', () => {
    const project = makeProject({ chemistryPreference: 'LiFePO4' });
    const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
    expect(result.batteryType).toBe(H2_DEFAULTS.batteryType);
  });

  it('should map roomDimensions to string values', () => {
    const project = makeProject({ roomDimensions: { lengthM: 10, widthM: 8, heightM: 4 } });
    const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
    expect(result.length).toBe('10');
    expect(result.width).toBe('8');
    expect(result.height).toBe('4');
  });

  it('should map temperatureRangeC.max to ambientTemp (EBATT-543 D-4)', () => {
    const project = makeProject({ temperatureRangeC: { min: 15, max: 35 } });
    const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
    expect(result.ambientTemp).toBe('35');
  });

  it('should extract numCells and batteryCapacity from ieee485Result', () => {
    const project = makeProject({
      ieee485Result: { cellsInSeries: 60, requiredCellCapacity: 250 },
    });
    const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
    expect(result.numCells).toBe('60');
    expect(result.batteryCapacity).toBe('250');
  });

  it('should return defaults when project has no relevant fields', () => {
    const project = makeProject();
    const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
    expect(result).toEqual(H2_DEFAULTS);
    expect(result).not.toHaveProperty('batterySource');
  });

  it('should prefer the selected battery over the IEEE 485 result (EBATT-543 D-2)', () => {
    const project = makeProject({ selectedBattery: makeSelected(), ieee485Result: IEEE_54_320 });
    const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
    expect(result.numCells).toBe('54');
    expect(result.batteryCapacity).toBe('400');
    expect(result.batterySource).toBe('selectedBattery');
  });

  it('should use one string of capacity when parallelGroups is null', () => {
    const project = makeProject({ selectedBattery: makeSelected({ parallelGroups: null }) });
    expect(hydrateH2VentFromProject(project, H2_DEFAULTS).batteryCapacity).toBe('200');
  });

  it('should ignore a selected LiFePO4 battery and fall back to the IEEE 485 result', () => {
    const project = makeProject({
      selectedBattery: makeSelected({}, 'LiFePO4'),
      ieee485Result: IEEE_54_320,
      chemistryPreference: 'VLA',
    });
    const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
    expect(result).toMatchObject({ numCells: '54', batteryCapacity: '320', batterySource: 'ieee485', batteryType: 'VLA' });
  });

  it('should take batteryType from the selected battery over chemistryPreference', () => {
    const project = makeProject({ selectedBattery: makeSelected({}, 'NiCd'), chemistryPreference: 'VRLA' });
    expect(hydrateH2VentFromProject(project, H2_DEFAULTS).batteryType).toBe('NiCad');
  });

  it('should change neither cells nor capacity when the IEEE 485 result has only one of them', () => {
    const project = makeProject({ ieee485Result: { cellsInSeries: 54 } });
    const result = hydrateH2VentFromProject(project, H2_DEFAULTS);
    expect(result.numCells).toBe('24');
    expect(result.batteryCapacity).toBe('100');
    expect(result).not.toHaveProperty('batterySource');
  });
});

// ---------------------------------------------------------------------------
// EBATT-543: saved H2 inputs and the form the calculator opens with
// ---------------------------------------------------------------------------

const H2_FORM: H2VentInputs = {
  batteryType: 'VRLA', chargingMethod: 'Float', numCells: '24', batteryCapacity: '100',
  dilutionFactor: '2', length: '5', width: '4', height: '3', ventilationType: 'Natural',
  fanFlowMargin: '20', fansInParallel: '1', fanRedundancy: '1', heightDifference: '1.5',
  useStackEffect: false, deltaT: '5', ambientTemp: '25', altitude: '0',
};

const SAVED: H2VentInputs = { ...H2_FORM, dilutionFactor: '1', ventilationType: 'Hybrid', numCells: '60', length: '7' };

describe('restorableH2VentInputs', () => {
  it('should rebuild a valid stored inputs record', () => {
    expect(restorableH2VentInputs({ ventilationFlow: 1, inputs: H2_FORM })).toEqual(H2_FORM);
  });

  it('should drop keys outside the 17 known inputs', () => {
    expect(restorableH2VentInputs({ inputs: { ...H2_FORM, extra: 'x' } })).not.toHaveProperty('extra');
  });

  it('should return null when any key is missing, mistyped or inputs is not a record', () => {
    expect(restorableH2VentInputs({ inputs: { ...H2_FORM, useStackEffect: 'false' } })).toBeNull();
    expect(restorableH2VentInputs({ inputs: { ...H2_FORM, numCells: 54 } })).toBeNull();
    expect(restorableH2VentInputs(null)).toBeNull();
    expect(restorableH2VentInputs({})).toBeNull();
    expect(restorableH2VentInputs({ inputs: [] })).toBeNull();
  });
});

describe('sameH2VentInputs', () => {
  it('should treat the same values in a different key order as the same form', () => {
    const reversed = Object.fromEntries(Object.entries(H2_FORM).reverse()) as unknown as H2VentInputs;
    expect(sameH2VentInputs(H2_FORM, reversed)).toBe(true);
  });

  it('should report a difference when one text field differs', () => {
    expect(sameH2VentInputs(H2_FORM, { ...H2_FORM, numCells: '30' })).toBe(false);
  });

  it('should report a difference when useStackEffect differs', () => {
    expect(sameH2VentInputs(H2_FORM, { ...H2_FORM, useStackEffect: !H2_FORM.useStackEffect })).toBe(false);
  });
});

describe('openH2VentForm', () => {
  it('should return the current form unchanged when there is no project', () => {
    expect(openH2VentForm(null, H2_FORM)).toEqual({ form: H2_FORM, batterySource: null, roomFromProject: false });
  });

  it('should layer project-held values over saved inputs over the current form', () => {
    const project = makeProject({
      h2VentResult: { ventilationFlow: 1, inputs: SAVED },
      ieee485Result: IEEE_54_320,
      roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
    });
    const open = openH2VentForm(project, H2_FORM);
    expect(open.form).toMatchObject({ dilutionFactor: '1', ventilationType: 'Hybrid', numCells: '54', length: '6' });
    expect(open.roomFromProject).toBe(true);
    expect(open.batterySource).toBe('ieee485');
  });

  it('should restore saved inputs over the current form on a bare project', () => {
    const open = openH2VentForm(makeProject({ h2VentResult: { inputs: SAVED } }), H2_FORM);
    expect(open.form).toEqual(SAVED);
    expect(open).toMatchObject({ roomFromProject: false, batterySource: null });
  });

  it('should report roomFromProject false when the project holds only part of the room', () => {
    const project = makeProject({ roomDimensions: { lengthM: 6, widthM: null, heightM: null } });
    const open = openH2VentForm(project, H2_FORM);
    expect(open.form).toMatchObject({ length: '6', width: '4', height: '3' });
    expect(open.roomFromProject).toBe(false);
  });
});

describe('buildH2VentPatch', () => {
  it('should include h2VentResult in patch', () => {
    const patch = buildH2VentPatch({
      h2VentResult: { ventilationFlow: 1.5 },
      currentStage: 4 as WorkflowStage,
    });
    expect(patch.h2VentResult).toEqual({ ventilationFlow: 1.5 });
  });

  it('should NOT advance stage (IEEE 485 already set stage 4)', () => {
    const patch = buildH2VentPatch({
      h2VentResult: { ventilationFlow: 1.5 },
      currentStage: 4 as WorkflowStage,
    });
    expect(patch.stage).toBeUndefined();
  });

  it('should send no stageStatuses', () => {
    const patch = buildH2VentPatch({
      h2VentResult: { ventilationFlow: 1.5 },
      currentStage: 2 as WorkflowStage,
    });
    expect(patch).not.toHaveProperty('stageStatuses');
  });

  // EBATT-543 Sprint 3 (D-1, D-6)
  const result = { ventilationFlow: 1.5 };
  const HELD_ROOM = { lengthM: 6, widthM: 8, heightM: 3 };
  const build = (extra: { inputs?: H2VentInputs; replaceRoom?: typeof HELD_ROOM | { lengthM: null; widthM: null; heightM: null } }) =>
    buildH2VentPatch({ h2VentResult: result, currentStage: 4 as WorkflowStage, ...extra });
  const room = (length: string, width: string, height: string): H2VentInputs => ({ ...H2_FORM, length, width, height });

  it('should keep the result keys and store the form as inputs when inputs are given', () => {
    const patch = build({ inputs: H2_FORM });
    expect(patch.h2VentResult).toMatchObject(result);
    expect((patch.h2VentResult as { inputs: H2VentInputs }).inputs).toEqual(H2_FORM);
  });

  it('should pass the same result object and write no room when inputs are absent (Legacy)', () => {
    const patch = build({});
    expect(patch.h2VentResult).toBe(result);
    expect(patch.roomDimensions).toBeUndefined();
  });

  it('should write a changed form room as numbers', () => {
    const patch = build({ inputs: room('7', '9', '3.5'), replaceRoom: HELD_ROOM });
    expect(patch.roomDimensions).toEqual({ lengthM: 7, widthM: 9, heightM: 3.5 });
  });

  it('should not write the room when the form room equals the project room', () => {
    expect('roomDimensions' in build({ inputs: room('6', '8', '3'), replaceRoom: HELD_ROOM })).toBe(false);
  });

  it('should write a complete form room when the project holds no room', () => {
    const patch = build({ inputs: room('6', '8', '3'), replaceRoom: { lengthM: null, widthM: null, heightM: null } });
    expect(patch.roomDimensions).toEqual(HELD_ROOM);
  });

  it('should not write the room when a form dimension is empty', () => {
    expect('roomDimensions' in build({ inputs: room('7', '9', ''), replaceRoom: HELD_ROOM })).toBe(false);
  });

  it('should not write the room when replaceRoom is absent', () => {
    expect('roomDimensions' in build({ inputs: room('7', '9', '3.5') })).toBe(false);
  });

  it('should treat a difference below the room tolerance as the same room', () => {
    expect('roomDimensions' in build({ inputs: room('6.0000001', '8', '3'), replaceRoom: HELD_ROOM })).toBe(false);
    expect(build({ inputs: room('6.001', '8', '3'), replaceRoom: HELD_ROOM }).roomDimensions)
      .toEqual({ lengthM: 6.001, widthM: 8, heightM: 3 });
  });
});

describe('sameH2VentRoom', () => {
  it('should compare only the three room fields', () => {
    expect(sameH2VentRoom(H2_FORM, { ...H2_FORM })).toBe(true);
    expect(sameH2VentRoom(H2_FORM, { ...H2_FORM, length: '7' })).toBe(false);
    expect(sameH2VentRoom(H2_FORM, { ...H2_FORM, numCells: '30' })).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Loads hydration (EBATT-249 Sprint 2)
// ---------------------------------------------------------------------------

describe('projectStepsToCalculatorLoads / loads hydration', () => {
  const twoSteps = [
    { durationMinutes: 60, loadKw: 2.4, label: 'Inverter standby' },
    { durationMinutes: 120, loadKw: 0.96, label: 'Telecom rack' },
  ];

  it('should map two PC steps at 48 V with cumulative times and DC current', () => {
    const project = makeProject({
      systemVoltageV: 48,
      loadProfile: { presetId: null, steps: twoSteps },
    });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);

    expect(result.loads).toHaveLength(2);
    expect(result.loads[0]).toEqual({
      id: 1,
      type: 'dc',
      power: 2.4,
      current: (2.4 * 1000) / 48,
      startTime: 0,
      endTime: 60,
      duration: 60,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: 'Inverter standby',
    });
    expect(result.loads[1]).toEqual({
      id: 2,
      type: 'dc',
      power: 0.96,
      current: (0.96 * 1000) / 48,
      startTime: 60,
      endTime: 180,
      duration: 120,
      powerFactor: 1,
      inverterEfficiency: 0.92,
      description: 'Telecom rack',
    });
  });

  it('should keep defaults.loads when loadProfile.steps is empty', () => {
    const project = makeProject({
      systemVoltageV: 48,
      loadProfile: { presetId: null, steps: [] },
    });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result.loads).toBe(DEFAULTS.loads);
  });

  it('should keep defaults.loads when systemVoltageV is null (no divide-by-null)', () => {
    const project = makeProject({
      systemVoltageV: null,
      loadProfile: { presetId: null, steps: twoSteps },
    });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result.loads).toBe(DEFAULTS.loads);
  });

  it('should keep defaults.loads when systemVoltageV is 0 (no Infinity current)', () => {
    const project = makeProject({
      systemVoltageV: 0,
      loadProfile: { presetId: null, steps: twoSteps },
    });
    const result = hydrateIEEE485FromProject(project, DEFAULTS);
    expect(result.loads).toBe(DEFAULTS.loads);
  });

  it('should keep defaults.loads and not throw when loadProfile is absent (legacy row)', () => {
    const project = makeProject({
      systemVoltageV: 48,
      loadProfile: undefined as unknown as ProjectContext['loadProfile'],
    });
    expect(() => hydrateIEEE485FromProject(project, DEFAULTS)).not.toThrow();
    expect(hydrateIEEE485FromProject(project, DEFAULTS).loads).toBe(DEFAULTS.loads);
  });
});
