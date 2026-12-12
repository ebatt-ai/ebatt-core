/**
 * EBATT-206 Sprint 2: hydrateRoomLayout3DFromProject + buildLayoutArtifactsPatch unit tests.
 */
import { describe, it, expect } from 'vitest';
import {
  hydrateRoomLayout3DFromProject,
  buildLayoutArtifactsPatch,
  type RoomLayout3DHydration,
} from '@/lib/project-context/calculator-hydrate';
import type {
  ProjectContext,
  WorkflowStage,
  StageStatus,
  BatterySnapshot,
} from '@/lib/project-context/types';

const DEFAULTS: RoomLayout3DHydration = {
  roomLengthM: null,
  roomWidthM: null,
  roomHeightM: null,
  batteryId: null,
  cabinetPlacements: [],
  terminalClearanceMm: 180,
  layoutArtifacts: {},
  batteryCountHint: null,
  // EBATT-270: battery model/dimension/voltage defaults.
  batteryWidthMm: null,
  batteryDepthMm: null,
  batteryHeightMm: null,
  batteryNominalVoltageV: null,
  batteryModel: null,
  batteryManufacturer: null,
  batteryChemistry: null,
  batteryCapacityAh: null,
  batteryWeightKg: null,
};

/** Full BatterySnapshot fixture (partial snapshots do not type-check). */
function makeSnapshot(overrides: Partial<BatterySnapshot> = {}): BatterySnapshot {
  return {
    batteryId: 'bat-123',
    model: 'PowerBlock 12-100',
    manufacturer: 'Acme',
    chemistry: 'VRLA',
    blockVoltageV: 12,
    cellCount: 6,
    capacityAh: 100,
    dimensionsMm: { lengthMm: 400, widthMm: 170, heightMm: 220 },
    weightKg: 32,
    capturedAt: '2026-06-01T00:00:00Z',
    ...overrides,
  };
}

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
      1: 'not-started', 2: 'not-started', 3: 'not-started', 4: 'not-started',
      5: 'not-started', 6: 'not-started', 7: 'not-started', 8: 'not-started',
      9: 'not-started', 10: 'not-started',
    } as Record<WorkflowStage, StageStatus>,
    projectType: 'battery',
    application: null,
    location: {
      country: null, region: null, lat: null, lng: null,
      altitudeM: null, seismicZone: null,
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

describe('hydrateRoomLayout3DFromProject', () => {
  it('returns defaults unchanged when project is null', () => {
    expect(hydrateRoomLayout3DFromProject(null, DEFAULTS)).toEqual(DEFAULTS);
  });

  it('reads full roomDimensions from project', () => {
    const p = makeProject({
      roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.roomLengthM).toBe(6);
    expect(h.roomWidthM).toBe(4);
    expect(h.roomHeightM).toBe(3);
  });

  it('falls back to defaults for null roomDimensions entries', () => {
    const p = makeProject({
      roomDimensions: { lengthM: 6, widthM: null, heightM: null },
    });
    const defaultsWithWidth: RoomLayout3DHydration = {
      ...DEFAULTS,
      roomWidthM: 10,
    };
    const h = hydrateRoomLayout3DFromProject(p, defaultsWithWidth);
    expect(h.roomLengthM).toBe(6);
    expect(h.roomWidthM).toBe(10);
    expect(h.roomHeightM).toBe(null);
  });

  it('rejects non-finite roomDimensions values (NaN/Infinity) and falls back to defaults', () => {
    const p = makeProject({
      roomDimensions: { lengthM: Number.NaN, widthM: Number.POSITIVE_INFINITY, heightM: 3 },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.roomLengthM).toBe(null);
    expect(h.roomWidthM).toBe(null);
    expect(h.roomHeightM).toBe(3);
  });

  it('reads batteryId from selectedBattery', () => {
    const p = makeProject({
      selectedBattery: {
        batteryId: 'bat-123',
        userBatteryId: null,
        quantity: null,
        seriesGroups: null,
        parallelGroups: null,
      },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.batteryId).toBe('bat-123');
  });

  it('copies cabinetPlacements array from project', () => {
    const placements = [{ id: 'p1' }, { id: 'p2' }];
    const p = makeProject({ cabinetPlacements: placements });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.cabinetPlacements).toBe(placements);
  });

  it('falls back to defaults.cabinetPlacements when PC stores a non-array', () => {
    const p = makeProject({ cabinetPlacements: 'not-an-array' as unknown as unknown[] });
    const defaultsWithPlacement: RoomLayout3DHydration = {
      ...DEFAULTS,
      cabinetPlacements: [{ fallback: true }],
    };
    const h = hydrateRoomLayout3DFromProject(p, defaultsWithPlacement);
    expect(h.cabinetPlacements).toEqual([{ fallback: true }]);
  });

  it('always returns defaults.terminalClearanceMm (not in PC)', () => {
    const p = makeProject({
      roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
    });
    const defaultsWithClearance: RoomLayout3DHydration = {
      ...DEFAULTS,
      terminalClearanceMm: 200,
    };
    const h = hydrateRoomLayout3DFromProject(p, defaultsWithClearance);
    expect(h.terminalClearanceMm).toBe(200);
  });

  // EBATT-248 Sprint 3: batteryCountHint (topology-derived block count)
  it('derives batteryCountHint from snapshot + IEEE 485 result (clean monobloc)', () => {
    const p = makeProject({
      ieee485Result: { cellsInSeries: 24 },
      selectedBattery: {
        batteryId: 'bat-123',
        userBatteryId: null,
        quantity: null,
        seriesGroups: null,
        parallelGroups: 2,
        snapshot: makeSnapshot({ cellCount: 6, chemistry: 'VRLA' }),
      },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    // ceil(24 cells / 6 per block) × 2 parallel = 8 blocks
    expect(h.batteryCountHint).toBe(8);
  });

  it('falls back to quantity for legacy rows without a snapshot', () => {
    const p = makeProject({
      selectedBattery: {
        batteryId: 'bat-123',
        userBatteryId: null,
        quantity: 10,
        seriesGroups: null,
        parallelGroups: null,
        snapshot: null,
      },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.batteryCountHint).toBe(10);
  });

  it('uses quantity for Li-ion snapshots (per-vendor BMS topology)', () => {
    const p = makeProject({
      ieee485Result: { cellsInSeries: 24 },
      selectedBattery: {
        batteryId: 'bat-123',
        userBatteryId: null,
        quantity: 12,
        seriesGroups: null,
        parallelGroups: null,
        snapshot: makeSnapshot({ chemistry: 'LiFePO4' }),
      },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.batteryCountHint).toBe(12);
  });

  it('returns null batteryCountHint when nothing is selected', () => {
    const h = hydrateRoomLayout3DFromProject(makeProject(), DEFAULTS);
    expect(h.batteryCountHint).toBe(null);
  });

  // EBATT-270 Sprint 1: battery model/dimensions/voltage pre-fill from snapshot.
  it('maps snapshot dimensions/voltage/model with the correct axis mapping', () => {
    const p = makeProject({
      selectedBattery: {
        batteryId: 'bat-123',
        userBatteryId: null,
        quantity: null,
        seriesGroups: null,
        parallelGroups: null,
        snapshot: makeSnapshot(),
      },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    // dimensionsMm: { lengthMm: 400, widthMm: 170, heightMm: 220 }
    expect(h.batteryWidthMm).toBe(170); // widthMm → batteryWidth (across shelf)
    expect(h.batteryDepthMm).toBe(400); // lengthMm → batteryDepth (into cabinet)
    expect(h.batteryHeightMm).toBe(220); // heightMm → batteryHeight (vertical)
    expect(h.batteryNominalVoltageV).toBe(12); // blockVoltageV → nominalVoltage
    expect(h.batteryModel).toBe('PowerBlock 12-100');
    expect(h.batteryManufacturer).toBe('Acme');
    expect(h.batteryChemistry).toBe('VRLA');
    expect(h.batteryCapacityAh).toBe(100);
    expect(h.batteryWeightKg).toBe(32);
  });

  it('falls back to null defaults when selectedBattery has no snapshot', () => {
    const p = makeProject({
      selectedBattery: {
        batteryId: 'bat-123',
        userBatteryId: null,
        quantity: 10,
        seriesGroups: null,
        parallelGroups: null,
        snapshot: null,
      },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.batteryWidthMm).toBe(null);
    expect(h.batteryDepthMm).toBe(null);
    expect(h.batteryHeightMm).toBe(null);
    expect(h.batteryNominalVoltageV).toBe(null);
    expect(h.batteryModel).toBe(null);
    expect(h.batteryManufacturer).toBe(null);
    expect(h.batteryChemistry).toBe(null);
    expect(h.batteryCapacityAh).toBe(null);
    expect(h.batteryWeightKg).toBe(null);
  });

  it('returns the new battery fields equal to defaults when project is null', () => {
    const h = hydrateRoomLayout3DFromProject(null, DEFAULTS);
    expect(h.batteryWidthMm).toBe(DEFAULTS.batteryWidthMm);
    expect(h.batteryDepthMm).toBe(DEFAULTS.batteryDepthMm);
    expect(h.batteryHeightMm).toBe(DEFAULTS.batteryHeightMm);
    expect(h.batteryNominalVoltageV).toBe(DEFAULTS.batteryNominalVoltageV);
    expect(h.batteryModel).toBe(DEFAULTS.batteryModel);
  });

  it('keeps batteryWeightKg null when the snapshot weight is null (not coerced)', () => {
    const p = makeProject({
      selectedBattery: {
        batteryId: 'bat-123',
        userBatteryId: null,
        quantity: null,
        seriesGroups: null,
        parallelGroups: null,
        snapshot: makeSnapshot({ weightKg: null }),
      },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.batteryWeightKg).toBe(null);
  });

  it('reads layoutArtifacts from project', () => {
    const p = makeProject({
      layoutArtifacts: { glbUrl: 'https://r2/x.glb', pngUrl: 'https://r2/x.png' },
    });
    const h = hydrateRoomLayout3DFromProject(p, DEFAULTS);
    expect(h.layoutArtifacts).toEqual({
      glbUrl: 'https://r2/x.glb',
      pngUrl: 'https://r2/x.png',
    });
  });
});

describe('buildLayoutArtifactsPatch', () => {
  it('wraps artifacts in a ProjectContextPatch', () => {
    const patch = buildLayoutArtifactsPatch({ glbUrl: 'https://r2/model.glb' });
    expect(patch).toEqual({ layoutArtifacts: { glbUrl: 'https://r2/model.glb' } });
  });

  it('preserves empty artifacts', () => {
    expect(buildLayoutArtifactsPatch({})).toEqual({ layoutArtifacts: {} });
  });

  it('preserves both glbUrl and pngUrl', () => {
    const artifacts = { glbUrl: 'https://r2/x.glb', pngUrl: 'https://r2/x.png' };
    expect(buildLayoutArtifactsPatch(artifacts)).toEqual({ layoutArtifacts: artifacts });
  });
});
