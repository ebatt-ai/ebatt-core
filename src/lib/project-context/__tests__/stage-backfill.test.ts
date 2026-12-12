import { describe, it, expect } from 'vitest';
import {
  deriveStageStatuses,
  deriveEvidence,
  type EvidenceFacts,
} from '@/lib/project-context/stage-backfill';
import { computePhaseStatuses, type PhaseRollup } from '@/lib/project-workspace/aggregate';
import type { EngineerPhase } from '@/lib/project-workspace/phase-model';
import type {
  FieldProvenance,
  ProjectContext,
  WorkflowStage,
  StageStatus,
} from '@/lib/project-context/types';

/**
 * Minimal hydrated ProjectContext carrying the EXACT non-null default shapes
 * `hydrate()` produces for an empty row (roomDimensions {null,null,null},
 * loadProfile {steps:[]}, selectedBattery {batteryId:null,…}, empty arrays).
 * Overriding a single field lets each predicate be tested with the correct
 * hydrated shape (see hydrate.ts).
 */
function makeCtx(overrides: Partial<ProjectContext> = {}): ProjectContext {
  return {
    id: 'ctx-1',
    userId: 'user-a',
    name: 'Test Project',
    projectCode: null,
    createdAt: '2026-01-01T00:00:00Z',
    updatedAt: '2026-01-01T00:00:00Z',
    archivedAt: null,
    stage: 1,
    stageStatuses: {} as Record<WorkflowStage, StageStatus>,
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
      snapshot: null,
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

const NO_FACTS: EvidenceFacts = {
  filedDocTypes: [],
  rfqSent: false,
  packageComplete: false,
  layoutStale: false,
};

/** The #1136 IEEE-save shape (ZR-108): IEEE 485 result plus the calculator's context fields. */
const IEEE_SAVE: Partial<ProjectContext> = {
  application: 'telecom',
  systemVoltageV: 108,
  chemistryPreference: 'VRLA',
  ieee485Result: { requiredCellCapacity: 320 },
};

const DRAWING_SET = {
  floorDocId: 'f',
  elevationDocId: 'e',
  floor3dDocId: '3',
  generatedAt: '2026-09-30',
  inputsHash: 'h',
};

function provenance(source: FieldProvenance['source']): ProjectContext['requirementsProvenance'] {
  return { systemVoltageV: { source, at: '2026-09-30T00:00:00Z', value: 108 } };
}

function facts(overrides: Partial<EvidenceFacts>): EvidenceFacts {
  return { ...NO_FACTS, ...overrides };
}

function rollup(
  map: Partial<Record<WorkflowStage, StageStatus>>,
  phase: EngineerPhase,
): Omit<PhaseRollup, 'phase'> | undefined {
  const row = computePhaseStatuses(map as Record<WorkflowStage, StageStatus>).find(
    (r) => r.phase === phase,
  );
  return row && { status: row.status, completeCount: row.completeCount, totalCount: row.totalCount };
}

describe('deriveStageStatuses (EBATT-545 D5 evidence)', () => {
  it('should derive no stage for a name-only project', () => {
    expect(deriveStageStatuses(makeCtx(), NO_FACTS)).toEqual({});
  });

  it('should keep E1 absent after an IEEE 485 save with no requirements record (#1136)', () => {
    const derived = deriveStageStatuses(makeCtx(IEEE_SAVE), NO_FACTS);
    expect(derived).toEqual({ '3': 'touched', '4': 'complete' });
    expect(derived).not.toHaveProperty('1');
    expect(derived).not.toHaveProperty('2');
  });

  it('should treat user and spec provenance as a requirements record but not calculator provenance', () => {
    const calculator = deriveStageStatuses(
      makeCtx({ ...IEEE_SAVE, requirementsProvenance: provenance('calculator:ieee485') }),
      NO_FACTS,
    );
    expect(calculator).not.toHaveProperty('1');
    expect(calculator).not.toHaveProperty('2');

    for (const source of ['user', 'spec:doc-1'] as const) {
      const derived = deriveStageStatuses(
        makeCtx({ ...IEEE_SAVE, requirementsProvenance: provenance(source) }),
        NO_FACTS,
      );
      expect(derived).toEqual({ '1': 'touched', '2': 'complete', '3': 'touched', '4': 'complete' });
    }
  });

  it('should count a filed SPECIFICATION or CUSTOMER_REQUIREMENTS document as the E1 spec document only', () => {
    for (const docType of ['SPECIFICATION', 'CUSTOMER_REQUIREMENTS']) {
      expect(deriveStageStatuses(makeCtx(), facts({ filedDocTypes: [docType] }))).toEqual({
        '1': 'touched',
        '2': 'complete',
      });
    }
    expect(
      deriveStageStatuses(makeCtx(), facts({ filedDocTypes: ['IEEE485', 'FLOOR'] })),
    ).toEqual({});
  });

  it('should complete E1 with both a requirements record and a spec document', () => {
    const derived = deriveStageStatuses(
      makeCtx({ requirementsProvenance: provenance('user') }),
      facts({ filedDocTypes: ['SPECIFICATION'] }),
    );
    expect(derived).toEqual({ '1': 'complete', '2': 'complete' });
  });

  it('should complete E2 with IEEE 485 and H2 results and count a ventilation design as the H2 result', () => {
    expect(
      deriveStageStatuses(
        makeCtx({ ieee485Result: { requiredCellCapacity: 320 }, h2VentResult: { ach: 1 } }),
        NO_FACTS,
      ),
    ).toEqual({ '3': 'complete', '4': 'complete' });
    expect(
      deriveStageStatuses(makeCtx({ ventilationResult: { airflowM3h: 12 } }), NO_FACTS),
    ).toEqual({ '3': 'touched', '4': 'complete' });
  });

  it('should complete E3 from a catalogue or user battery selection', () => {
    const selection = makeCtx().selectedBattery;
    expect(
      deriveStageStatuses(makeCtx({ selectedBattery: { ...selection, batteryId: 'b-1' } }), NO_FACTS),
    ).toEqual({ '5': 'complete', '6': 'complete' });
    expect(
      deriveStageStatuses(
        makeCtx({ selectedBattery: { ...selection, userBatteryId: 'u-1' } }),
        NO_FACTS,
      ),
    ).toEqual({ '5': 'complete', '6': 'complete' });
  });

  it('should need both a saved layout and drawings to complete E4, and ignore room dimensions', () => {
    expect(deriveStageStatuses(makeCtx({ cabinetPlacements: [{}] }), NO_FACTS)).toEqual({
      '9': 'touched',
    });
    expect(deriveStageStatuses(makeCtx({ drawingSet: DRAWING_SET }), NO_FACTS)).toEqual({
      '9': 'touched',
    });
    expect(
      deriveStageStatuses(makeCtx({ cabinetPlacements: [{}], drawingSet: DRAWING_SET }), NO_FACTS),
    ).toEqual({ '9': 'complete' });
    // Wagga-VS-Test shape: room dimensions and an H2 zone, no layout, no drawings.
    expect(
      deriveStageStatuses(
        makeCtx({
          roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
          h2ZoneResult: { zoneRadiusM: 1 },
        }),
        NO_FACTS,
      ),
    ).toEqual({});
  });

  it('should mark E4 stale only when a saved layout exists and it is stale', () => {
    const stale = facts({ layoutStale: true });
    expect(deriveStageStatuses(makeCtx({ cabinetPlacements: [{}] }), stale)).toEqual({
      '9': 'stale',
    });
    expect(
      deriveStageStatuses(makeCtx({ cabinetPlacements: [{}], drawingSet: DRAWING_SET }), stale),
    ).toEqual({ '9': 'stale' });
    expect(deriveStageStatuses(makeCtx({ drawingSet: DRAWING_SET }), stale)).toEqual({
      '9': 'touched',
    });
    expect(deriveStageStatuses(makeCtx(), stale)).not.toHaveProperty('9');
  });

  it('should complete E5 from a sent RFQ and E6 from a complete design package', () => {
    expect(deriveStageStatuses(makeCtx(), facts({ rfqSent: true }))).toEqual({
      '7': 'complete',
      '8': 'complete',
    });
    expect(deriveStageStatuses(makeCtx(), facts({ packageComplete: true }))).toEqual({
      '10': 'complete',
    });
  });

  it('should complete E6 from a filed project package and not from another E6 doc type', () => {
    const pkg = facts({ filedDocTypes: ['PROJECT_PACKAGE'] });
    expect(deriveStageStatuses(makeCtx(), pkg)).toEqual({ '10': 'complete' });
    expect(deriveEvidence(makeCtx(), pkg).packageAssembled).toBe(true);
    const cert = facts({ filedDocTypes: ['CERT485'] });
    expect(deriveStageStatuses(makeCtx(), cert)).not.toHaveProperty('10');
    expect(deriveEvidence(makeCtx(), cert).packageAssembled).toBe(false);
  });

  it('should ignore the stored stage-status map entirely', () => {
    const allComplete = Object.fromEntries(
      Array.from({ length: 10 }, (_, i) => [String(i + 1), 'complete']),
    ) as Record<WorkflowStage, StageStatus>;
    expect(deriveStageStatuses(makeCtx({ stageStatuses: allComplete }), NO_FACTS)).toEqual({});
  });
});

describe('deriveEvidence', () => {
  it('should report no evidence for a name-only project', () => {
    expect(Object.values(deriveEvidence(makeCtx(), NO_FACTS)).some(Boolean)).toBe(false);
  });
});

describe('phase rail rollup of the derived map (computePhaseStatuses)', () => {
  it('should read E1 not-started and E2 in-progress after the #1136 IEEE save', () => {
    const map = deriveStageStatuses(makeCtx(IEEE_SAVE), NO_FACTS);
    expect(rollup(map, 'E1')).toEqual({ status: 'not-started', completeCount: 0, totalCount: 2 });
    expect(rollup(map, 'E2')).toEqual({ status: 'in-progress', completeCount: 1, totalCount: 2 });
  });

  it('should read E4 in-progress for a layout without drawings', () => {
    const map = deriveStageStatuses(makeCtx({ cabinetPlacements: [{}] }), NO_FACTS);
    expect(rollup(map, 'E4')).toEqual({ status: 'in-progress', completeCount: 0, totalCount: 1 });
  });

  it('should read every phase complete when every evidence item is held', () => {
    const selection = makeCtx().selectedBattery;
    const map = deriveStageStatuses(
      makeCtx({
        requirementsProvenance: provenance('user'),
        ieee485Result: { requiredCellCapacity: 320 },
        h2VentResult: { ach: 1 },
        selectedBattery: { ...selection, batteryId: 'b-1' },
        cabinetPlacements: [{}],
        drawingSet: DRAWING_SET,
      }),
      facts({ filedDocTypes: ['SPECIFICATION'], rfqSent: true, packageComplete: true }),
    );
    const rows = computePhaseStatuses(map as Record<WorkflowStage, StageStatus>);
    expect(rows.map((r) => r.status)).toEqual(Array(6).fill('complete'));
    for (const r of rows) expect(r.completeCount).toBe(r.totalCount);
  });

  it('should read E4 stale for a stale saved layout', () => {
    const map = deriveStageStatuses(
      makeCtx({ cabinetPlacements: [{}] }),
      facts({ layoutStale: true }),
    );
    expect(rollup(map, 'E4')).toEqual({ status: 'stale', completeCount: 0, totalCount: 1 });
  });
});
