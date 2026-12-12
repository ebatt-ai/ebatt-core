import { describe, it, expect } from 'vitest';
import {
  hydrateRoomLayoutFromProject,
  buildRoomLayoutPatch,
  type RoomLayoutHydration,
} from '@/lib/project-context/calculator-hydrate';
import type {
  ProjectContext,
  WorkflowStage,
  StageStatus,
} from '@/lib/project-context/types';

const DEFAULTS: RoomLayoutHydration = {
  roomLength: '10',
  roomWidth: '6',
  roomHeight: '3',
  cabinetCount: null,
  batteryId: null,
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

describe('hydrateRoomLayoutFromProject', () => {
  it('returns defaults unchanged when project is null', () => {
    expect(hydrateRoomLayoutFromProject(null, DEFAULTS)).toEqual(DEFAULTS);
  });

  it('stringifies roomDimensions from project', () => {
    const project = makeProject({
      roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
    });
    const h = hydrateRoomLayoutFromProject(project, DEFAULTS);
    expect(h.roomLength).toBe('6');
    expect(h.roomWidth).toBe('4');
    expect(h.roomHeight).toBe('3');
  });

  it('pulls cabinetCount hint from ieee485Result.cellCount', () => {
    const project = makeProject({
      ieee485Result: { cellCount: 24 } as unknown,
    });
    const h = hydrateRoomLayoutFromProject(project, DEFAULTS);
    expect(h.cabinetCount).toBe(24);
  });

  it('maps selectedBattery.batteryId straight through', () => {
    const project = makeProject({
      selectedBattery: {
        batteryId: 'b-123',
        userBatteryId: null,
        quantity: null,
        seriesGroups: null,
        parallelGroups: null,
      },
    });
    const h = hydrateRoomLayoutFromProject(project, DEFAULTS);
    expect(h.batteryId).toBe('b-123');
  });
});

describe('buildRoomLayoutPatch', () => {
  const dims = { lengthM: 5, widthM: 3, heightM: 2.5 };

  it('advances stage from 7 to 9', () => {
    const patch = buildRoomLayoutPatch({
      roomDimensions: dims,
      cabinetPlacements: [],
      clearanceValidation: null,
      priorStage: 7,
    });
    expect(patch.stage).toBe(9);
  });

  it('preserves higher prior stage (11 would stay 11)', () => {
    // Note: WorkflowStage is typed 1..10, but priorStage is number — helper
    // accepts any number and uses Math.max; the cast happens on the way out.
    const patch = buildRoomLayoutPatch({
      roomDimensions: dims,
      cabinetPlacements: [],
      clearanceValidation: null,
      priorStage: 11,
    });
    expect(patch.stage).toBe(11);
  });

  it('should send no stageStatuses (D5)', () => {
    const patch = buildRoomLayoutPatch({
      roomDimensions: dims,
      cabinetPlacements: [],
      clearanceValidation: null,
      priorStage: 9,
    });
    expect(patch.stage).toBe(9);
    expect(patch).not.toHaveProperty('stageStatuses');
  });

  it('passes roomDimensions, cabinetPlacements, clearanceValidation through', () => {
    const placements = [{ x: 0, y: 0, z: 0, rackId: 'r-1' }];
    const clearance = { violations: [], isValid: true };
    const patch = buildRoomLayoutPatch({
      roomDimensions: dims,
      cabinetPlacements: placements,
      clearanceValidation: clearance,
      priorStage: 7,
    });
    expect(patch.roomDimensions).toEqual(dims);
    expect(patch.cabinetPlacements).toBe(placements);
    expect(patch.clearanceValidation).toBe(clearance);
  });
});
