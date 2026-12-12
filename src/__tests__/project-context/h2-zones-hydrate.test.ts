import { describe, it, expect } from 'vitest';
import {
  deriveBatteryZoneBounds,
  hydrateH2ZonesFromProject,
  buildH2ZonePatch,
  type H2ZonesHydration,
} from '@/lib/project-context/calculator-hydrate';
import type {
  ProjectContext,
  WorkflowStage,
  StageStatus,
} from '@/lib/project-context/types';

const DEFAULTS: H2ZonesHydration = {
  roomLength: '10',
  roomWidth: '8',
  roomHeight: '3',
  batteryBounds: null,
  chemistryIsH2Producing: true,
};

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

describe('deriveBatteryZoneBounds', () => {
  it('returns null for empty array', () => {
    expect(deriveBatteryZoneBounds([])).toBeNull();
  });

  it("reads a placement's (x, y) as its footprint's minimum corner (#1534)", () => {
    const bounds = deriveBatteryZoneBounds([
      { position: { x: 1, y: 1 }, footprint: { x: 0.6, y: 0.6 } },
    ]);
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeCloseTo(1, 10);
    expect(bounds!.y).toBeCloseTo(1, 10);
    expect(bounds!.width).toBeCloseTo(0.6, 10);
    expect(bounds!.depth).toBeCloseTo(0.6, 10);
  });

  it('unions multiple corner-origin placements into a bounding box', () => {
    const bounds = deriveBatteryZoneBounds([
      { position: { x: 1, y: 1 }, footprint: { x: 0.6, y: 0.6 } },
      { position: { x: 3, y: 2 }, footprint: { x: 0.6, y: 0.6 } },
    ]);
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeCloseTo(1, 10);
    expect(bounds!.y).toBeCloseTo(1, 10);
    expect(bounds!.width).toBeCloseTo(2.6, 10);
    expect(bounds!.depth).toBeCloseTo(1.6, 10);
  });

  it('falls back to (0, 0) and a 0.6 m square for missing position and footprint fields', () => {
    // Single empty placement → corner at (0,0) + fallback footprint 0.6×0.6
    const bounds = deriveBatteryZoneBounds([{}]);
    expect(bounds).not.toBeNull();
    expect(bounds!.x).toBeCloseTo(0, 10);
    expect(bounds!.y).toBeCloseTo(0, 10);
    expect(bounds!.width).toBeCloseTo(0.6, 10);
    expect(bounds!.depth).toBeCloseTo(0.6, 10);
  });
});

describe('hydrateH2ZonesFromProject', () => {
  it('returns defaults unchanged when project is null', () => {
    expect(hydrateH2ZonesFromProject(null, DEFAULTS)).toEqual(DEFAULTS);
  });

  it('stringifies roomDimensions from project', () => {
    const project = makeProject({
      roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
    });
    const h = hydrateH2ZonesFromProject(project, DEFAULTS);
    expect(h.roomLength).toBe('6');
    expect(h.roomWidth).toBe('4');
    expect(h.roomHeight).toBe('3');
  });

  it('derives batteryBounds from cabinetPlacements', () => {
    const project = makeProject({
      cabinetPlacements: [
        { position: { x: 1, y: 1 }, footprint: { x: 0.6, y: 0.6 } },
      ],
    });
    const h = hydrateH2ZonesFromProject(project, DEFAULTS);
    expect(h.batteryBounds).not.toBeNull();
    expect(h.batteryBounds!.x).toBeCloseTo(1, 10);
    expect(h.batteryBounds!.width).toBeCloseTo(0.6, 10);
  });

  it('reports lithium (LiFePO4) chemistry as non-H2-producing', () => {
    const project = makeProject({ chemistryPreference: 'LiFePO4' });
    const h = hydrateH2ZonesFromProject(project, DEFAULTS);
    expect(h.chemistryIsH2Producing).toBe(false);
  });

  it('reports VRLA chemistry as H2-producing', () => {
    const project = makeProject({ chemistryPreference: 'VRLA' });
    const h = hydrateH2ZonesFromProject(project, DEFAULTS);
    expect(h.chemistryIsH2Producing).toBe(true);
  });

  it('defaults to H2-producing when chemistryPreference is null', () => {
    const project = makeProject({ chemistryPreference: null });
    const h = hydrateH2ZonesFromProject(project, DEFAULTS);
    expect(h.chemistryIsH2Producing).toBe(true);
  });
});

// EBATT-245: buildH2ZonePatch now reduces the full result to an H2ZoneSummary,
// so the fixture must be a structurally complete H2VisualizationResult.
const FULL_H2_RESULT = {
  grid: {
    rows: 1,
    cols: 1,
    cellSize: 0.5,
    cells: [{ row: 0, col: 0, centerX: 0.25, centerY: 0.25, concentration: 0.2, zone: 'safe' }],
    maxConcentration: 0.2,
    minConcentration: 0.2,
  },
  zoneSummary: [{ zone: 'safe', cellCount: 1, areaPercent: 100 }],
  isCompliant: true,
  safeAreaPercent: 100,
  dangerAreaPercent: 0,
  recommendations: [],
};

describe('buildH2ZonePatch', () => {
  it('advances stage from 5 to 9', () => {
    const patch = buildH2ZonePatch({
      h2ZoneResult: FULL_H2_RESULT,
      priorStage: 5,
    });
    expect(patch.stage).toBe(9);
    expect(patch).not.toHaveProperty('stageStatuses');
    // EBATT-245: the persisted value is the summary, never the grid.
    expect(patch.h2ZoneResult).toMatchObject({
      isCompliant: true,
      maxConcentration: 0.2,
      zoneSummary: FULL_H2_RESULT.zoneSummary,
    });
    expect('grid' in (patch.h2ZoneResult as object)).toBe(false);
  });

  it('preserves higher prior stage', () => {
    const patch = buildH2ZonePatch({
      h2ZoneResult: FULL_H2_RESULT,
      priorStage: 10,
    });
    expect(patch.stage).toBe(10);
    expect(patch).not.toHaveProperty('stageStatuses');
  });
});
