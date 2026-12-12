import { describe, it, expect } from 'vitest';
import {
  hydrateBatterySearchFromProject,
  buildShortlistPatch,
  buildSelectedBatteryPatch,
  APP_PC_TO_BS,
  type BatterySearchHydration,
} from '@/lib/project-context/calculator-hydrate';
import { ProjectContextPatchSchema } from '@/lib/project-context/schemas';
import type {
  ProjectContext,
  WorkflowStage,
  StageStatus,
  BatterySnapshot,
  SizingInputs,
} from '@/lib/project-context/types';

const DEFAULTS: BatterySearchHydration = {
  applicationType: '',
  chemistry: 'VRLA',
  systemVoltage: 125,
  minCapacityAh: '',
  temperatureMin: '',
  temperatureMax: '',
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
    stageStatuses: {
      1: 'not-started',
      2: 'not-started',
      3: 'not-started',
      4: 'not-started',
      5: 'not-started',
      6: 'not-started',
      7: 'not-started',
      8: 'not-started',
      9: 'not-started',
      10: 'not-started',
    } as Record<WorkflowStage, StageStatus>,
    projectType: 'battery',
    application: null,
    location: {
      country: null,
      region: null,
      lat: null,
      lng: null,
      altitudeM: null,
      seismicZone: null,
    },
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
    selectedBattery: {
      batteryId: null,
      userBatteryId: null,
      quantity: null,
      seriesGroups: null,
      parallelGroups: null,
    },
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

describe('hydrateBatterySearchFromProject', () => {
  it('returns defaults when project is null', () => {
    expect(hydrateBatterySearchFromProject(null, DEFAULTS)).toEqual(DEFAULTS);
  });

  it('populates form from telecom/48V/VRLA project', () => {
    const project = makeProject({
      application: 'telecom',
      systemVoltageV: 48,
      chemistryPreference: 'VRLA',
    });
    const h = hydrateBatterySearchFromProject(project, DEFAULTS);
    expect(h.applicationType).toBe('telecom');
    expect(h.systemVoltage).toBe(48);
    expect(h.chemistry).toBe('VRLA');
  });

  it('pulls minCapacityAh from ieee485Result.requiredAh', () => {
    const project = makeProject({
      ieee485Result: { requiredAh: 320 } as unknown,
    });
    const h = hydrateBatterySearchFromProject(project, DEFAULTS);
    expect(h.minCapacityAh).toBe(320);
  });

  it('falls back to ieee485Result.requiredCellCapacity (live field name)', () => {
    const project = makeProject({
      ieee485Result: { requiredCellCapacity: 256 } as unknown,
    });
    const h = hydrateBatterySearchFromProject(project, DEFAULTS);
    expect(h.minCapacityAh).toBe(256);
  });

  it('maps temperatureRangeC min/max to strings', () => {
    const project = makeProject({
      temperatureRangeC: { min: -20, max: 40 },
    });
    const h = hydrateBatterySearchFromProject(project, DEFAULTS);
    expect(h.temperatureMin).toBe('-20');
    expect(h.temperatureMax).toBe('40');
  });
});

describe('buildShortlistPatch', () => {
  it('adds a new battery id', () => {
    const patch = buildShortlistPatch([], { type: 'add', batteryId: 'b1' });
    expect(patch.shortlistBatteryIds).toEqual(['b1']);
  });

  it('is idempotent when adding an id already in the list', () => {
    const patch = buildShortlistPatch(['b1'], { type: 'add', batteryId: 'b1' });
    expect(patch).toEqual({});
  });

  it('caps shortlist at 64 entries when adding past the cap', () => {
    const full = Array.from({ length: 64 }, (_, i) => `b${i}`);
    const patch = buildShortlistPatch(full, { type: 'add', batteryId: 'b-new' });
    expect(patch.shortlistBatteryIds).toHaveLength(64);
    // The new entry is truncated (slice keeps the first 64)
    expect(patch.shortlistBatteryIds).not.toContain('b-new');
  });

  it('removes an id', () => {
    const patch = buildShortlistPatch(['b1', 'b2', 'b3'], {
      type: 'remove',
      batteryId: 'b2',
    });
    expect(patch.shortlistBatteryIds).toEqual(['b1', 'b3']);
  });
});

describe('buildSelectedBatteryPatch', () => {
  it('preserves higher prior stage (7 stays 7)', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: 'b1',
      priorStage: 7,
    });
    expect(patch.stage).toBe(7);
    expect(patch.selectedBattery?.batteryId).toBe('b1');
    expect(patch).not.toHaveProperty('stageStatuses');
  });

  it('advances to stage 5 when prior stage is below 5', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: 'b1',
      priorStage: 3,
    });
    expect(patch.stage).toBe(5);
    expect(patch).not.toHaveProperty('stageStatuses');
  });

  it('fills selectedBattery with nulls for non-id fields', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: 'b42',
      priorStage: 5,
    });
    expect(patch.selectedBattery).toEqual({
      batteryId: 'b42',
      userBatteryId: null,
      quantity: null,
      seriesGroups: null,
      parallelGroups: null,
      snapshot: null,
    });
  });

  // EBATT-248 Sprint 2: configuration + snapshot persistence
  const SNAPSHOT: BatterySnapshot = {
    batteryId: '42',
    model: 'PowerSafe SBS 190F',
    manufacturer: 'EnerSys',
    chemistry: 'VRLA',
    blockVoltageV: 12,
    cellCount: 6,
    capacityAh: 190,
    dimensionsMm: { lengthMm: 561, widthMm: 124, heightMm: 283 },
    weightKg: 31.5,
    capturedAt: '2026-06-12T10:00:00.000Z',
  };

  it('maps configuration to quantity/seriesGroups/parallelGroups', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: '42',
      priorStage: 3,
      configuration: { cellsInSeries: 10, stringsInParallel: 2, totalUnits: 20 },
    });
    expect(patch.selectedBattery?.quantity).toBe(20);
    // Configuration.cellsInSeries is units-in-series (spec EBATT-248 §2)
    expect(patch.selectedBattery?.seriesGroups).toBe(10);
    expect(patch.selectedBattery?.parallelGroups).toBe(2);
  });

  it('freezes the snapshot verbatim including capturedAt passthrough', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: '42',
      priorStage: 3,
      snapshot: SNAPSHOT,
    });
    expect(patch.selectedBattery?.snapshot).toEqual(SNAPSHOT);
  });

  it('is back-compat when configuration and snapshot are omitted', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: 'b1',
      priorStage: 7,
    });
    expect(patch.selectedBattery).toEqual({
      batteryId: 'b1',
      userBatteryId: null,
      quantity: null,
      seriesGroups: null,
      parallelGroups: null,
      snapshot: null,
    });
    // Stage behavior unchanged: max(5, prior); no stageStatuses (EBATT-550)
    expect(patch.stage).toBe(7);
    expect(patch).not.toHaveProperty('stageStatuses');
  });

  it('produces a patch that parses under ProjectContextPatchSchema (boundary contract)', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: '42',
      priorStage: 4,
      configuration: { cellsInSeries: 10, stringsInParallel: 2, totalUnits: 20 },
      snapshot: SNAPSHOT,
    });
    const result = ProjectContextPatchSchema.safeParse(patch);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.selectedBattery?.snapshot).toEqual(SNAPSHOT);
    }
  });

  it('should not stamp a layout stale on re-select; the server derives it (EBATT-545)', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: 'b1',
      priorStage: 9,
    });
    expect(patch.stage).toBe(9);
    expect(patch).not.toHaveProperty('stageStatuses');
  });

  it('a re-select patch parses under ProjectContextPatchSchema and carries no stageStatuses', () => {
    const patch = buildSelectedBatteryPatch({
      batteryId: '42',
      priorStage: 9,
      configuration: { cellsInSeries: 10, stringsInParallel: 2, totalUnits: 20 },
      snapshot: SNAPSHOT,
    });
    const result = ProjectContextPatchSchema.safeParse(patch);
    expect(result.success).toBe(true);
    if (result.success) {
      expect('stageStatuses' in result.data).toBe(false);
    }
  });
});

describe('APP_PC_TO_BS', () => {
  it('has the spec-locked mappings', () => {
    expect(APP_PC_TO_BS.ups).toBe('data_center');
    expect(APP_PC_TO_BS.off_grid).toBe('telecom');
    expect(APP_PC_TO_BS.other).toBe('');
    expect(APP_PC_TO_BS.telecom).toBe('telecom');
    expect(APP_PC_TO_BS.substation).toBe('substation');
    expect(APP_PC_TO_BS.data_center).toBe('data_center');
    expect(APP_PC_TO_BS.hybrid).toBe('telecom');
  });
});

// ---------------------------------------------------------------------------
// EBATT-548 (#1129): backup time (D-4) and D8 design life (D-3)
// ---------------------------------------------------------------------------

/** All-null D8 sizing inputs (types.ts SizingInputs). */
const SIZING: SizingInputs = {
  agingFactor: null,
  endOfDischargeVpc: null,
  designMarginFactor: null,
  designLifeYears: null,
  sizingTemperatureC: null,
};

describe('hydrateBatterySearchFromProject — EBATT-548 backup time and design life', () => {
  it('should hydrate the ZR-108 record with its backup time and design life', () => {
    const project = makeProject({
      application: 'substation',
      systemVoltageV: 108,
      backupTimeMinutes: 480,
      temperatureRangeC: { min: 15, max: 30 },
      chemistryPreference: 'VRLA',
      sizingInputs: { ...SIZING, designLifeYears: 10 },
      ieee485Result: { requiredCellCapacity: 320 } as unknown,
    });
    expect(hydrateBatterySearchFromProject(project, DEFAULTS)).toEqual({
      applicationType: 'substation',
      chemistry: 'VRLA',
      systemVoltage: 108,
      minCapacityAh: 320,
      temperatureMin: '15',
      temperatureMax: '30',
      backupTimeMinutes: '480',
      designLifeMinYears: '10',
    });
  });

  it.each([null, 0, -5, Number.NaN])(
    'should fall back to the defaults when backup time and design life are %s',
    (v) => {
      const project = makeProject({
        backupTimeMinutes: v,
        sizingInputs: { ...SIZING, designLifeYears: v },
      });
      const h = hydrateBatterySearchFromProject(project, DEFAULTS);
      expect(h.backupTimeMinutes).toBeUndefined();
      expect(h.designLifeMinYears).toBeUndefined();
    },
  );

  it("should pass the caller's defaults through when the project holds neither", () => {
    const h = hydrateBatterySearchFromProject(makeProject(), {
      ...DEFAULTS,
      backupTimeMinutes: '60',
      designLifeMinYears: '',
    });
    expect(h.backupTimeMinutes).toBe('60');
    expect(h.designLifeMinYears).toBe('');
  });

  it('should not throw on a legacy partial record without sizingInputs', () => {
    const legacy = { id: 'p', name: 'Legacy' } as ProjectContext;
    expect(() => hydrateBatterySearchFromProject(legacy, DEFAULTS)).not.toThrow();
    const h = hydrateBatterySearchFromProject(legacy, DEFAULTS);
    expect(h.backupTimeMinutes).toBeUndefined();
    expect(h.designLifeMinYears).toBeUndefined();
  });
});
