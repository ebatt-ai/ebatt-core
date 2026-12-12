/**
 * EBATT-208 Sprint 1 — Unit tests for buildProjectContextAwarePrompt.
 *
 * Asserts preamble shape per workflow stage, null-field skipping,
 * truncation under the ~3200-char budget, and invalid-stage fallback.
 * EBATT-542 Sprint 2: the PROJECT RECORD block renders held values at every
 * stage and is never trimmed; only stage lines are popped for the budget.
 */
import { describe, it, expect } from 'vitest';
import { buildProjectContextAwarePrompt } from '@/lib/ai/system-prompts';
import { buildProjectRecord, renderProjectRecord, RECORD_FIELDS } from '@/lib/ai/project-record';
import type {
  ProjectContext,
  WorkflowStage,
} from '@/lib/project-context/types';

function makeProject(overrides: Partial<ProjectContext>): ProjectContext {
  return {
    id: 'pc-test',
    userId: 'user-test',
    name: '',
    projectCode: 'PRJ-FIXTURE',
    createdAt: '2026-04-18T00:00:00Z',
    updatedAt: '2026-04-18T00:00:00Z',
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
    },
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

describe('buildProjectContextAwarePrompt', () => {
  it('returns empty string when project is null', () => {
    expect(buildProjectContextAwarePrompt(null)).toBe('');
  });

  it('stage 1: preamble renders held systemVoltageV and application as record lines', () => {
    const project = makeProject({
      stage: 1,
      name: 'Alpha Site',
      application: 'substation',
      systemVoltageV: 125,
    });
    const out = buildProjectContextAwarePrompt(project);
    expect(out).toContain('ACTIVE PROJECT CONTEXT');
    expect(out).toContain('stage=1');
    expect(out).toContain('- System voltage: 125 V DC');
    expect(out).toContain('- Application: substation');
    expect(out).toContain('- name: Alpha Site');
    expect(out).not.toContain('- application:');
    expect(out).not.toContain('- systemVoltageV:');
  });

  it('stage 4: preamble renders the saved IEEE 485 result as a record line', () => {
    const project = makeProject({
      stage: 4,
      name: 'Beta',
      application: 'telecom',
      systemVoltageV: 48,
      ieee485Result: { requiredAh: 500, cells: 24 },
    });
    const out = buildProjectContextAwarePrompt(project);
    expect(out).toContain('- IEEE 485 result (saved): 500 Ah required per string');
    expect(out).not.toContain('- ieee485Result:');
  });

  it('stage 3: the saved DC system renders as a record line, never a raw field', () => {
    const project = makeProject({
      stage: 3,
      dcSystemResult: {
        cheapest: {
          system: { vendorDescription: 'Eltek Flatpack2 48V' },
          genericSystemId: '48V.100A.400Ah',
          publisherName: 'eBatt.ai',
          dataVintage: '2019-2020',
          reviewStatus: 'unreviewed',
          estimatedLandedCost: 12345,
          landedCostCurrency: 'USD',
        },
      },
    });
    const out = buildProjectContextAwarePrompt(project);
    expect(out.split('\n').some((l) => l.startsWith('- DC system (saved): cheapest '))).toBe(true);
    expect(out).not.toContain('- dcSystemResult:');
    expect(RECORD_FIELDS.has('dcSystemResult')).toBe(true);
  });

  it('stage 9: cabinetPlacements array renders as [N items]', () => {
    const project = makeProject({
      stage: 9,
      name: 'Gamma',
      application: 'data_center',
      cabinetPlacements: [{ x: 0 }, { x: 1 }, { x: 2 }],
      selectedBattery: {
        batteryId: 'bat-1',
        userBatteryId: null,
        quantity: 24,
        seriesGroups: null,
        parallelGroups: null,
      },
      roomDimensions: { lengthM: 6, widthM: 4, heightM: 3 },
    });
    const out = buildProjectContextAwarePrompt(project);
    expect(out).toContain('- cabinetPlacements: [3 items]');
  });

  it('returns empty string when all stage fields are null (fresh draft)', () => {
    const project = makeProject({ stage: 1, name: '', application: null });
    // Override name to explicitly null-ish (empty-string name still renders;
    // for "fresh draft" with name not yet set we simulate by leaving everything null)
    project.name = '';
    // Since name is '' (string, not null), it WILL render. To test truly empty,
    // force a stage whose fields are all nullable and all null.
    const truly = makeProject({
      stage: 4,
      name: '', // string, still populated
    });
    // stage-4 fields: name, application, systemVoltageV, loadProfile,
    // backupTimeMinutes, temperatureRangeC, chemistryPreference, ieee485Result
    // Only name ('') populated — should still render at least that line.
    // So test proper "no populated fields" by using a stage where every field is null.
    // Easier: mock stage 6 where selectedBattery defaults has nulls but name is ''.
    // Simpler approach: verify that when ALL stage fields are nullish/empty, preamble
    // falls through. Use a project where name is null (not possible per types) or
    // use the helper's behaviour: if `v == null` the line is skipped. Empty-string
    // name is not null, so it renders.
    // Redefine assertion: a project with every field strictly null produces header-only
    // which we then discard. Build one by bypassing the type:
    const empty = {
      ...makeProject({ stage: 4 }),
      name: null as unknown as string,
      application: null,
      systemVoltageV: null,
      loadProfile: null as unknown as ProjectContext['loadProfile'],
      backupTimeMinutes: null,
      temperatureRangeC: null,
      chemistryPreference: null,
      ieee485Result: null,
    } as ProjectContext;
    expect(buildProjectContextAwarePrompt(empty)).toBe('');
    // Silence unused
    void project;
    void truly;
  });

  it('truncates to <= ~3200 chars when ieee485Result is a 40KB object', () => {
    const huge = { payload: 'x'.repeat(40_000) };
    const project = makeProject({
      stage: 4,
      name: 'Truncation',
      application: 'ups',
      systemVoltageV: 125,
      loadProfile: { presetId: 'std', steps: [] },
      backupTimeMinutes: 240,
      temperatureRangeC: { min: 0, max: 40 },
      chemistryPreference: 'VRLA',
      ieee485Result: huge,
    });
    const out = buildProjectContextAwarePrompt(project);
    // EBATT-542: a result with no requiredAh/requiredCellCapacity is skipped by both
    // the record and the stage list (RECORD_FIELDS), so the preamble stays well under budget.
    expect(out.length).toBeLessThanOrEqual(3500);
    expect(out).toContain('ACTIVE PROJECT CONTEXT');
  });

  it('invalid stage falls back to stage-1 field set and still renders the record', () => {
    const project = makeProject({
      // @ts-expect-error — simulating bad data (stage out of union range)
      stage: 99,
      name: 'Bad stage',
      application: 'other',
      systemVoltageV: 48,
    });
    const out = buildProjectContextAwarePrompt(project);
    expect(out).toContain('stage=1');
    expect(out).toContain('- name: Bad stage');
    expect(out).toContain('- System voltage: 48 V DC');
    expect(out).toContain('- Application: other');
    expect(out).not.toContain('- systemVoltageV:');
  });

  it('stage 9: ZR-108 carries every held record line plus the stage-only lines', () => {
    const project = zr108(9);
    const record = renderProjectRecord(buildProjectRecord(project));
    const lines = buildProjectContextAwarePrompt(project).split('\n');
    expect(lines[0]).toBe('ACTIVE PROJECT CONTEXT (id=pc-test, stage=9):');
    expect(lines[1]).toContain('PROJECT RECORD (saved on this project');
    expect(lines.slice(2, 2 + record.length)).toEqual(record);
    const out = lines.join('\n');
    for (const s of [
      '- System voltage: 108 V DC', '- Backup time: 480 min', '- Site temperature range: 15–30 °C',
      ...ZR108_STEPS.map((x) => `${x.durationMinutes} min at ${x.loadKw} kW (${x.label})`),
      '- Sizing temperature basis: 15 °C', '- Design margin: 1.15', '- Aging factor: 1.25',
      '320 Ah required per string', 'hydrogen 0.0118 m³/h', '9 in series × 2 parallel strings = 18 units',
      '6 × 8 × 3 m', '- name: ZR-108', '- cabinetPlacements: [2 items]',
    ]) expect(out).toContain(s);
  });

  it('stage 6: 40 load steps and a large riskAssessment keep every record line', () => {
    const project = zr108(6, { loadProfile: { presetId: null, steps: steps(40, 's') }, riskAssessment: { notes: 'r'.repeat(600) } });
    const out = buildProjectContextAwarePrompt(project);
    const lines = out.split('\n');
    for (const line of renderProjectRecord(buildProjectRecord(project))) expect(lines).toContain(line);
    expect(out).toContain('+16 more steps on the project');
    expect(lines.filter((l) => l.startsWith('- riskAssessment:')).length).toBeLessThanOrEqual(1);
    expect(out.length).toBeLessThanOrEqual(3200);
  });

  it('pops stage lines, never record lines, when record plus stage lines exceed the budget', () => {
    const risk = { riskAssessment: { notes: 'r'.repeat(600) }, escalationStatus: 'requested' as const };
    const project = zr108(6, { loadProfile: { presetId: null, steps: steps(24, 'L'.repeat(70)) }, ...risk });
    const record = renderProjectRecord(buildProjectRecord(project));
    const pinnedLength = buildProjectContextAwarePrompt({ ...project, name: null as unknown as string,
      riskAssessment: null, escalationStatus: null }).length;
    expect(pinnedLength).toBeLessThan(3200); // record alone fits
    // record + the riskAssessment stage line (summary capped at 240 chars + '…') does not
    expect(pinnedLength + '\n- riskAssessment: '.length + 241).toBeGreaterThan(3200);
    const out = buildProjectContextAwarePrompt(project);
    expect(out.length).toBeLessThanOrEqual(3200);
    for (const line of record) expect(out.split('\n')).toContain(line);
    expect(out).toContain('- name: ZR-108');
    expect(out).not.toMatch(/- riskAssessment:|- escalationStatus:/);
  });
});

function steps(n: number, label: string): ProjectContext['loadProfile']['steps'] {
  return Array.from({ length: n }, (_, i) => ({ durationMinutes: i + 1, loadKw: 2, label: `${label}${i}` }));
}

const ZR108_STEPS = [
  { durationMinutes: 1, loadKw: 7.9, label: 'Standing + breaker trip' },
  { durationMinutes: 478, loadKw: 2.5, label: 'Standing load' },
  { durationMinutes: 1, loadKw: 13.3, label: 'Standing + breaker close' },
];

/** A small ZR-108 (108 VDC substation) fixture; the §8.A probe seeds the same values. */
function zr108(stage: WorkflowStage, overrides: Partial<ProjectContext> = {}): ProjectContext {
  return makeProject({
    stage, name: 'ZR-108', application: 'substation', systemVoltageV: 108, backupTimeMinutes: 480,
    temperatureRangeC: { min: 15, max: 30 }, chemistryPreference: 'VRLA', redundancy: '2N', standards: ['IEEE-485'],
    loadProfile: { presetId: null, steps: ZR108_STEPS },
    sizingInputs: { agingFactor: 1.25, endOfDischargeVpc: 1.85, designMarginFactor: 1.15, designLifeYears: null, sizingTemperatureC: 15 },
    ieee485Result: { requiredCellCapacity: 320, cellsInSeries: 54, designMargin: 1.15 },
    h2VentResult: { hydrogenProduction: 0.0118, ventilationFlow: 2.95, airChangesPerHour: 0.0205 },
    selectedBattery: { batteryId: '5420003', userBatteryId: null, quantity: 18, seriesGroups: 9, parallelGroups: 2 },
    roomDimensions: { lengthM: 6, widthM: 8, heightM: 3 },
    cabinetPlacements: [{ x: 0 }, { x: 1 }] as unknown as ProjectContext['cabinetPlacements'],
    ...overrides,
  });
}
