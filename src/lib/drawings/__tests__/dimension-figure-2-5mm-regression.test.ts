// EBATT-806 A3: the measured regression scale table. Every composed sheet of the cabinet, rack, equipment, live-room,
// 6 × 6 m, set-4 room and set-4 42U-rack sets is composed at 9.87 pt figures and re-placed with the frozen pre-806
// geometry (revertE806Set). A view may lose one STANDARD_SCALES step against its pre-806 value (OD-6 accepts it and
// the one-step cases name it in their own test); two or more steps is the spec's blocking path (§7 item 2), and no
// sheet may carry a paper-space violation (A5).
// EBATT-808 Sprint 4: the full view height gains one step on the live-room plan (1:25 → 1:20) and the set-4 42U rack's
// E-01 (1:20 → 1:10); 6 × 6 m stays 40 and every other fixture is unchanged (measured).
// The denominators are measured, not predicted: each value was read from the run on the merged tree and pinned here.
// A *.test.ts module is never imported; the inputs are copied from sheet-acceptance.test.ts.
import { describe, expect, it } from 'vitest';
import { data as optimal } from '../../3d/fixtures/optimal';
import { STANDARD_SCALES } from '../scale';
import { composeDrawingSet } from '../sheet-composer';
import type {
  ComposeDrawingSetInput, ElectricalInputs, EquipmentDrawingInputs, RackDrawingInputs, RoomPlanInputs,
} from '../sheet-composer';
import type { DrawingSheet } from '../sheet-model';
import { sheetViolations } from './fixtures/df1-paper-acceptance';
import { revertE806Set } from './fixtures/e806-figure-size-revert';
import { revertE808Set } from './fixtures/e808-title-block-revert';
import { LIVE_ROOM } from './fixtures/dl4-live-room';
import { PRJ_27569B_6X6_ROOM } from './fixtures/prj-27569b-6x6-room';
import { PRJ_27569B_SET4_ROOM } from './fixtures/prj-27569b-set4-room';
import { SET4_RACK } from './fixtures/e807-set4-rack';

const room: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 4,
  cabinets: [
    { rackId: 'R2', role: 'battery', xM: 3, yM: 1, widthM: 0.6, depthM: 0.4 },
    { rackId: 'R1', role: 'battery', xM: 1, yM: 1, widthM: 0.6, depthM: 0.4 },
    { rackId: 'INV1', role: 'charger', xM: 5, yM: 1, widthM: 0.8, depthM: 0.6 },
  ],
  ports: [
    { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
    { id: 'p-e', wall: 'east', offsetM: 1.5, type: 'outlet', heightM: 2.4 },
  ],
};
const electrical: ElectricalInputs = {
  systemVoltageV: 48, cellsInSeries: 24, designMargin: 1.1, agingFactor: 1.25, temperatureCorrection: 1.0,
  model: 'ST-1255', manufacturer: 'Acme', chemistry: 'VRLA', blockVoltageV: 12, cellCount: 6, capacityAh: 55,
  weightKg: 17.5, seriesGroups: 4, parallelGroups: 1, quantity: 4,
};
const baseInput: ComposeDrawingSetInput = {
  systemData: optimal,
  room,
  electrical,
  issueDate: '2026-06-13',
  projectName: 'Optimal',
  projectCode: 'EB-001',
  revisions: [{ letter: 'A', date: '2026-06-13', description: 'Issued for review', by: 'EB' }],
};
const rackFixture: RackDrawingInputs = {
  frameName: 'RK-3T', frameWidthMm: 1900, frameHeightMm: 1600, frameDepthMm: 600, tierCount: 3,
  tierSpacingMm: 350, tierDeckElevationsMm: [100, 450, 800], tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4], unitsAlongLength: 8, batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2, seismicRating: 'UBC Zone 4', frameWeightKg: 85, floorLoadingKgM2: 640, reviewStatus: 'unreviewed',
};
const equipmentFixture: EquipmentDrawingInputs = {
  profileName: 'wall-12u-600', widthMm: 600, heightMm: 583.4, plinthMm: 1300, wallMounted: true,
  usableRu: 12, freeRu: 10, reviewStatus: 'unreviewed',
  slots: [
    { startRu: 12, ruHeight: 1, componentType: 'dc_distribution', label: '1U MCB distribution',
      modelNumber: 'D00001.022', reviewStatus: 'unreviewed' },
    { startRu: 11, ruHeight: 1, componentType: 'subrack', label: 'Flatpack S shelf',
      modelNumber: 'C10032.010', moduleSlots: 6, modulesFitted: 5, reviewStatus: 'unreviewed' },
  ],
};

type Denominators = Readonly<Record<string, number>>;
interface Case { readonly input: ComposeDrawingSetInput; readonly now: Denominators; readonly before: Denominators }

/** One row per view of every regression-set sheet: measured live vs measured pre-806 (no view moved a step). */
const CASES: Readonly<Record<string, Case>> = {
  cabinet: {
    input: baseInput,
    now: { 'S-01/ga-plan': 40, 'E-01/front': 5, 'E-01/side': 5, 'E-02/top': 5 },
    before: { 'S-01/ga-plan': 40, 'E-01/front': 5, 'E-01/side': 5, 'E-02/top': 5 },
  },
  rack: {
    input: { ...baseInput, rack: rackFixture },
    now: { 'S-01/ga-plan': 40, 'E-01/front': 20, 'E-01/side': 10, 'E-02/top': 10 },
    before: { 'S-01/ga-plan': 40, 'E-01/front': 20, 'E-01/side': 10, 'E-02/top': 10 },
  },
  equipment: {
    input: { ...baseInput, equipment: equipmentFixture },
    now: { 'S-01/ga-plan': 40, 'E-01/equipment-front': 10 },
    before: { 'S-01/ga-plan': 40, 'E-01/equipment-front': 10 },
  },
  'live-room': {
    input: { ...baseInput, room: LIVE_ROOM },
    now: { 'S-01/ga-plan': 20, 'E-01/front': 5, 'E-01/side': 5, 'E-02/top': 5 },
    before: { 'S-01/ga-plan': 25, 'E-01/front': 5, 'E-01/side': 5, 'E-02/top': 5 },
  },
  '6x6': {
    input: { ...baseInput, room: PRJ_27569B_6X6_ROOM },
    now: { 'S-01/ga-plan': 40, 'E-01/front': 5, 'E-01/side': 5, 'E-02/top': 5 },
    before: { 'S-01/ga-plan': 40, 'E-01/front': 5, 'E-01/side': 5, 'E-02/top': 5 },
  },
  'set4-room': {
    input: { ...baseInput, room: PRJ_27569B_SET4_ROOM },
    now: { 'S-01/ga-plan': 40, 'E-01/front': 5, 'E-01/side': 5, 'E-02/top': 5 },
    before: { 'S-01/ga-plan': 40, 'E-01/front': 5, 'E-01/side': 5, 'E-02/top': 5 },
  },
  // EBATT-807's 42U set-4 rack — the sheet P06 added; it must stay clean. EBATT-808 Sprint 4: 1:10 (was 1:20).
  'set4-rack': {
    input: { ...baseInput, equipment: SET4_RACK },
    now: { 'S-01/ga-plan': 40, 'E-01/equipment-front': 10 },
    before: { 'S-01/ga-plan': 40, 'E-01/equipment-front': 20 },
  },
};

/** Index in STANDARD_SCALES; a step is an index difference, never a ratio (20 → 40 and 25 → 50 are two steps). */
const steps = (denominator: number): number => (STANDARD_SCALES as readonly number[]).indexOf(denominator);

const sheetsOf = (set: { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] }): DrawingSheet[] =>
  [...set.floor, ...set.elevation, ...set.floor3d];

describe('EBATT-806 A3 — measured regression scale table', () => {
  it.each(Object.entries(CASES))('%s: every sheet is clean and no view loses two scale steps', (name, testCase) => {
    const now = composeDrawingSet(testCase.input);
    const before = revertE806Set(revertE808Set(now));
    const beforeDen: Record<string, number | undefined> = {};
    for (const sheet of sheetsOf(before)) {
      for (const view of sheet.views) beforeDen[`${sheet.sheetNo}/${view.id}`] = view.scaleDenominator;
    }
    const seen: string[] = [];
    for (const sheet of sheetsOf(now)) {
      expect(sheetViolations(sheet), `${name} ${sheet.sheetNo}`).toEqual([]);
      for (const view of sheet.views) {
        const key = `${sheet.sheetNo}/${view.id}` as const;
        const at = `${name} ${key}`;
        const denominator = view.scaleDenominator;
        if (denominator === undefined) throw new Error(`${at} is not placed`);
        expect(denominator, at).toBe(testCase.now[key]);
        const prior = testCase.before[key];
        if (prior === undefined) throw new Error(`${at} has no pinned pre-806 value`);
        expect(beforeDen[key], `${at} measured pre-806`).toBe(prior);
        expect(steps(denominator) - steps(prior), `${at} steps`).toBeLessThanOrEqual(1);
        seen.push(key);
      }
    }
    // Pin the table's own keys: a new view or sheet must be recorded, not silently skipped.
    expect(seen.sort()).toEqual(Object.keys(testCase.now).sort());
  });
});
