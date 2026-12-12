// EBATT-751 (DF-1) Sprint 3: the paper-space acceptance check (df1-paper-acceptance.ts) on composed sheets.
// Every dimension line and figure stays inside the frame, clear of the title strip, the schedules column and
// every other primitive (spec §5 Sprint 3, test cases 5-8). EBATT-753: and inside the 5 mm view pad.
// EBATT-760 (DL-4, OD-3): the live project room's S-01 joins the accepted sheets, the acceptance check now sees a
// figure against its own ticks and every extension line, and the per-sheet count of seated figures is pinned.
// Literals are copied from sheet-composer.test.ts; a *.test.ts module is never imported.
import { describe, expect, it } from 'vitest';
import { data as optimal } from '../../3d/fixtures/optimal';
import { composeDrawingSet } from '../sheet-composer';
import type {
  ComposeDrawingSetInput, ElectricalInputs, EquipmentDrawingInputs, RackDrawingInputs, RoomPlanInputs,
} from '../sheet-composer';
import {
  drawableRect, GUTTER_PT, placeViews, SCHEDULE_COLUMN_HEIGHT_PT, SCHEDULE_COLUMN_LEFT_PT, scheduleColumnHeightPt,
} from '../sheet-layout';
import { BOM_TABLE_TITLE } from '../sheet-table';
import {
  rowHeightPt, SCHEDULE_CONTENT_WIDTH_PT, SCHEDULE_LINE_FACTOR, SCHEDULE_TABLE_GAP_PT, SCHEDULE_TITLE_FONT_PT,
  SCHEDULE_TITLE_GAP_PT, tableHeightPt,
} from '../schedule-pagination';
import type { DrawingSheet, DrawingView } from '../sheet-model';
import { revertDf1Set } from './fixtures/df1-layout-revert';
import { revertDf4Set } from './fixtures/df4-tick-reserve-revert';
import { revertDf5Set } from './fixtures/df5-view-pad-revert';
import { sheetViolations, terminatorViolations, viewDimViolations } from './fixtures/df1-paper-acceptance';
import { preP05DrawableRect, revertE808Set } from './fixtures/e808-title-block-revert';
import { LIVE_ROOM } from './fixtures/dl4-live-room';
import { PRJ_27569B_6X6_ROOM } from './fixtures/prj-27569b-6x6-room';
import { revertE780Set, revertE780View } from './fixtures/e780-hatch-clip-revert';
import { PRE806_GEOMETRY, placeViewsPre806, pre806Dims, revertE806Sheet } from './fixtures/e806-figure-size-revert';
import { SET4_RACK } from './fixtures/e807-set4-rack';
import { revertP06View } from './fixtures/e807-rack-runs-revert';
import { projectEquipmentRack } from '../project-equipment-rack';
import {
  dimensionMarginsPt, dimensionOverhangMm, layoutViewDimensions, paperDimTerminators, type PaperDim,
} from '../dimension-layout';
import { DIM_TICK_REACH_PT } from '../dimension-terminators';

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

/** The §8.A probe room: 8 × 5 m, R1 at (3, 2), a vent on each wall (south outlet, west inlet, ...). */
const PROBE_ROOM: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 5,
  cabinets: [{ rackId: 'R1', role: 'battery', xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: [
    { id: 'p-s', wall: 'south', offsetM: 4, type: 'outlet' },
    { id: 'p-w', wall: 'west', offsetM: 2.5, type: 'inlet' },
    { id: 'p-n', wall: 'north', offsetM: 2, type: 'inlet' },
    { id: 'p-e', wall: 'east', offsetM: 2.5, type: 'outlet' },
  ],
};

/** EBATT-808 Sprint 4 (A4/A5): the pumped row count is derived from the measured column, never a literal. One
 *  4-column schedule row is 9.6 pt and the table overhead (title + title gap + table gap) is 18.4 pt. */
const SAMPLE_ROW = { cells: ['C1', 'Battery', '600 × 800 mm', 'Battery'] };
const PUMP_ROW_PT = rowHeightPt(SAMPLE_ROW, 4, SCHEDULE_CONTENT_WIDTH_PT); // 9.6
const PUMP_OVERHEAD_PT = SCHEDULE_TITLE_FONT_PT * SCHEDULE_LINE_FACTOR
  + SCHEDULE_TITLE_GAP_PT + SCHEDULE_TABLE_GAP_PT; // 18.4
const PUMP_ROWS = Math.ceil((SCHEDULE_COLUMN_HEIGHT_PT - PUMP_OVERHEAD_PT) / PUMP_ROW_PT) + 2; // 45

/** The pumped room: 6 × 4 m, `PUMP_ROWS` battery cabinets at one centre placement. The spec's 60 × 40 m room is
 *  undrawable at the 1:100 `STANDARD_SCALES` maximum (1700.79 pt > the 869.51 pt drawable width, measured), so
 *  Sprint 4 uses this measured-clean room for the same pump (plan drift R2). */
const PUMP_ROOM: RoomPlanInputs = {
  roomLengthM: 6,
  roomWidthM: 4,
  cabinets: Array.from({ length: PUMP_ROWS }, (_, i) => ({
    rackId: `C${String(i + 1).padStart(2, '0')}`, role: 'battery' as const, xM: 3, yM: 2, widthM: 0.6, depthM: 0.8,
  })),
  ports: [],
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

/** Schedule rows the composer counts (bom, electrical, notes, revisions). */
const rows = (s: DrawingSheet): number =>
  (s.bom?.length ?? 0) + (s.electrical?.length ?? 0) + s.notes.length + s.revisions.length;

const sheetNamed = (sheets: DrawingSheet[], sheetNo: string): DrawingSheet => {
  const sheet = sheets.find((s) => s.sheetNo === sheetNo);
  if (!sheet) throw new Error(`no ${sheetNo}`);
  return sheet;
};

const cabinet = composeDrawingSet(baseInput);
const rack = composeDrawingSet({ ...baseInput, rack: rackFixture });
const equipment = composeDrawingSet({ ...baseInput, equipment: equipmentFixture });
const probe = composeDrawingSet({ ...baseInput, room: PROBE_ROOM });
const live = composeDrawingSet({ ...baseInput, room: LIVE_ROOM });
const sixBySix = composeDrawingSet({ ...baseInput, room: PRJ_27569B_6X6_ROOM });
/** EBATT-807: the PRD S4-5 set-4 42U rack whose four contiguous 1U modules are one occupied run. */
const set4 = composeDrawingSet({ ...baseInput, equipment: SET4_RACK });
const pumped = composeDrawingSet({ ...baseInput, revisions: [], room: PUMP_ROOM });

/** A drawable height between the view's 1:20 and 1:10 fit heights, so placeViews must choose 1:20 (EBATT-807 test 9).
 *  Mirrors placeViews' fit height: the overhang-inclusive extent at the scale, plus the bottom margin and the tick
 *  reach a vertical chain is dropped by; the midpoint is above the 1:20 need and below the 1:10 need. */
function heightFor120(v: DrawingView): number {
  const margin = dimensionMarginsPt(v.dimLines);
  const tick = v.dimLines.some((d) => d.axis === 'vertical') ? DIM_TICK_REACH_PT : 0;
  const need = (denominator: number): number =>
    ((v.extentsMm.h + dimensionOverhangMm(v).topMm) * 72) / (25.4 * denominator) + margin.bottomPt + tick;
  return (need(20) + need(10)) / 2;
}

const figureList = (v: DrawingView): Array<[number, number]> =>
  v.dimLines.filter((d) => d.axis === 'vertical').map((d) => [d.valueMm, d.tier]);
const collisionCount = (v: DrawingView): number =>
  terminatorViolations(v).length + viewDimViolations(v).length;

const accepted: [string, DrawingSheet][] = [
  ['cabinet S-01', sheetNamed(cabinet.floor, 'S-01')],
  ['cabinet E-01', sheetNamed(cabinet.elevation, 'E-01')],
  ['cabinet E-02', sheetNamed(cabinet.elevation, 'E-02')],
  ['rack E-01', sheetNamed(rack.elevation, 'E-01')],
  ['rack E-02', sheetNamed(rack.elevation, 'E-02')],
  ['equipment E-01', sheetNamed(equipment.elevation, 'E-01')],
  ['probe-room S-01', sheetNamed(probe.floor, 'S-01')],
  ['live-room S-01', sheetNamed(live.floor, 'S-01')],
];

/** The composed live-room S-01 ga-plan (1:20 since EBATT-808 Sprint 4; 1:25 since EBATT-BUGFIX-2366 before). */
const livePlan = (): DrawingView => {
  const plan = sheetNamed(live.floor, 'S-01').views.find((v) => v.id === 'ga-plan');
  if (!plan) throw new Error('no ga-plan view on live-room S-01');
  return plan;
};

/** EBATT-808 Sprint 4: forced heights are absolute now that the full view height moved every step. A 285 pt
 *  drawable holds the live ga-plan at 1:100 (measured) and the pre-806 placement at 1:50; placement depends only on
 *  the drawable's x, y and fit box, so this reproduces the pre-EBATT-BUGFIX-2366 short-drawable geometry. */
const SHORT_DRAWABLE_HEIGHT_PT = 285;
/** The 350 pt drawable the pre-EBATT-780 plan was forced to 1:50 with (measured; kept on revertE780View). */
const PRE_EBATT_780_SHORT_DRAWABLE_HEIGHT_PT = 350;
/** EBATT-808 Sprint 4: a 350 pt drawable lands the live plan at 1:50 (EBATT-780's figure reservation included), the
 *  pre-806 placement at 1:40 and the pre-EBATT-780 plan at 1:50 — all measured on the built tree. */
const REVERT_PAIR_DRAWABLE_HEIGHT_PT = 350;

/** The plan's paper dimensions with its one vertical "100" figure forced back to the centre of its span. */
const centred100 = (plan: DrawingView): PaperDim[] => {
  const centred = layoutViewDimensions(plan).map((d): PaperDim => {
    if (d.axis !== 'vertical' || d.text !== '100') return d;
    const mid = (d.a.y + d.b.y) / 2;
    return { ...d, figureBox: { ...d.figureBox, y: mid - d.figureBox.h / 2 } };
  });
  expect(centred.filter((d) => d.text === '100')).toHaveLength(1);
  return centred;
};

describe('sheetViolations on composed sheets (EBATT-751)', () => {
  it.each(accepted)('should find no violation on the %s sheet', (_name, sheet) => {
    expect(sheet.views.length).toBeGreaterThan(0);
    expect(sheetViolations(sheet)).toEqual([]);
  });

  it('should flag the probe-room S-01 under the pre-EBATT-751 extents and placement (negative control)', () => {
    const legacy = revertDf1Set(probe);
    expect(sheetViolations(sheetNamed(legacy.floor, 'S-01')).length).toBeGreaterThan(0);
  });

  it('should flag a tick outside the frame on cabinet E-01 without the EBATT-752 tick reservation (negative control)', () => {
    const legacy = revertDf4Set(cabinet);
    expect(sheetViolations(sheetNamed(legacy.elevation, 'E-01'))).toContainEqual(expect.stringMatching(/tick.*outside the frame/));
  });

  it('should flag the view pad on cabinet S-01, E-01 and E-02 under the pre-EBATT-753 placement (negative control)', () => {
    // S-01's tier-2 vertical figure box starts at FRAME_INSET_PT; E-01's and E-02's top ticks reach it.
    const prePad = revertDf5Set(cabinet);
    for (const sheet of [sheetNamed(prePad.floor, 'S-01'), sheetNamed(prePad.elevation, 'E-01'), sheetNamed(prePad.elevation, 'E-02')]) {
      expect(sheetViolations(sheet)).toContainEqual(expect.stringMatching(/inside the view pad/));
    }
  });

  it('should run every extension line outward from its feature on every accepted sheet (EBATT-752)', () => {
    // A producer whose extents edge lay beyond its measured feature would flip Math.sign(outer − featureAt).
    let checked = 0;
    for (const [name, sheet] of accepted) {
      for (const view of sheet.views) {
        for (const s of paperDimTerminators(view).extensionLines) {
          const at = `${name} ${view.id} (${s.a.x}, ${s.a.y}) -> (${s.b.x}, ${s.b.y})`;
          // Horizontal dimensions sit below the view (y down), vertical ones left of it.
          const outward = s.a.x === s.b.x ? s.b.y > s.a.y : s.a.y === s.b.y && s.b.x < s.a.x;
          expect(outward, at).toBe(true);
          checked += 1;
        }
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('should flag the live-room "100" forced back to its centred box against its ticks at 1:20 (EBATT-760 case 13)', () => {
    // EBATT-808 Sprint 4: the live plan composes at 1:20. EBATT-BUGFIX-2366: the 100 mm span is still short, so the
    // centred figure overlaps its two ticks but no extension line; the extension-line overlap is asserted at 1:50
    // below.
    const plan = livePlan();
    expect(plan.scaleDenominator).toBe(20);
    const v = terminatorViolations(plan, centred100(plan));
    expect(v).toContainEqual(expect.stringMatching(/tick.*"100" figure/));
  });

  it('should flag the live-room "100" against its ticks at 1:100 live and against ticks and extension lines at 1:50 pre-806 (EBATT-760 case 13)', () => {
    // EBATT-806 A3: the live short drawable now lands one step out (1:100); the pre-806 placement keeps 1:50 and
    // the extension-line overlap this case has always asserted.
    const live100 = structuredClone(livePlan());
    placeViews([live100], { ...drawableRect(), heightPt: SHORT_DRAWABLE_HEIGHT_PT });
    expect(live100.scaleDenominator).toBe(100);
    expect(terminatorViolations(live100, centred100(live100))).toContainEqual(expect.stringMatching(/tick.*"100" figure/));
    const plan50 = structuredClone(livePlan());
    placeViewsPre806([plan50], { ...drawableRect(), heightPt: SHORT_DRAWABLE_HEIGHT_PT });
    expect(plan50.scaleDenominator).toBe(50);
    const v = terminatorViolations(plan50, centred100(plan50));
    expect(v).toContainEqual(expect.stringMatching(/tick.*"100" figure/));
    expect(v).toContainEqual(expect.stringMatching(/^ext\[\d+\] overlaps dim vertical t\d "100" figure$/));
  });

  it('should land the live plan at 1:50 and its pre-806 placement at 1:40 in a 350 pt drawable (EBATT-806 A3)', () => {
    // EBATT-808 Sprint 4 measured: at 350 pt the live plan is 1:50 and the pre-806 placement 1:40. One step: the
    // tier-2 margin grew from 34.5 to 49.1098 pt (EBATT-806 A1).
    const plan = structuredClone(livePlan());
    placeViews([plan], { ...drawableRect(), heightPt: REVERT_PAIR_DRAWABLE_HEIGHT_PT });
    expect(plan.scaleDenominator).toBe(50);
    const pre = structuredClone(livePlan());
    placeViewsPre806([pre], { ...drawableRect(), heightPt: REVERT_PAIR_DRAWABLE_HEIGHT_PT });
    expect(pre.scaleDenominator).toBe(40);
    const legacy = structuredClone(revertE780View(livePlan(), LIVE_ROOM));
    placeViews([legacy], { ...drawableRect(), heightPt: REVERT_PAIR_DRAWABLE_HEIGHT_PT });
    expect(legacy.scaleDenominator).toBe(50);
  });

  it('should keep the pre-EBATT-780 plan at 1:50 in a 350 pt drawable (the pre-EBATT-780 pin)', () => {
    const legacy = structuredClone(revertE780View(livePlan(), LIVE_ROOM));
    placeViews([legacy], { ...drawableRect(), heightPt: PRE_EBATT_780_SHORT_DRAWABLE_HEIGHT_PT });
    expect(legacy.scaleDenominator).toBe(50);
  });

  it('should find no violation on the pre-EBATT-780 live-room, 6 × 6 m and 8 × 4 m S-01 (revertE780Set)', () => {
    // EBATT-806 A5: a reverted sheet is placed pre-806, so it is judged with the pre-806 figure geometry.
    for (const [set, r] of [[live, LIVE_ROOM], [sixBySix, PRJ_27569B_6X6_ROOM], [cabinet, room]] as const) {
      expect(sheetViolations(sheetNamed(revertE780Set(set, r).floor, 'S-01'), PRE806_GEOMETRY)).toEqual([]);
    }
  });

  it('should find no violation on the 6 × 6 m and 8 × 4 m S-01 placed at 1:40 (EBATT-BUGFIX-2370)', () => {
    for (const sheet of [sheetNamed(sixBySix.floor, 'S-01'), sheetNamed(cabinet.floor, 'S-01')]) {
      expect(sheet.views.find((v) => v.id === 'ga-plan')?.scaleDenominator).toBe(40);
      expect(sheetViolations(sheet)).toEqual([]);
    }
  });

  it('should seat outside the span exactly the pinned number of figures per accepted sheet (EBATT-760 A2)', () => {
    // OD-3 moves more than the live-room "100": cabinet E-01/E-02's "5" and rack E-01/E-02's short "10", "75" and
    // "100" figures do not fit between their ticks either, and go past their far tick. EBATT-806: the bigger figure
    // seats more of them outside at the live constants; the pre-806 counts are kept on the reverted copies.
    const seated = Object.fromEntries(accepted.map(([name, sheet]) => [
      name, sheet.views.flatMap((v) => layoutViewDimensions(v)).filter((d) => d.seat !== 'inside').length,
    ]));
    expect(seated).toEqual({
      'cabinet S-01': 0, 'cabinet E-01': 5, 'cabinet E-02': 3, 'rack E-01': 10, 'rack E-02': 7,
      'equipment E-01': 1, 'probe-room S-01': 0, 'live-room S-01': 1,
    });
    const preSeated = Object.fromEntries(accepted.map(([name, sheet]) => [
      name, revertE806Sheet(sheet).views.flatMap((v) => pre806Dims(v)).filter((d) => d.seat !== 'inside').length,
    ]));
    expect(preSeated).toEqual({
      'cabinet S-01': 0, 'cabinet E-01': 1, 'cabinet E-02': 1, 'rack E-01': 10, 'rack E-02': 7,
      'equipment E-01': 0, 'probe-room S-01': 0, 'live-room S-01': 1,
    });
  });

  it('should stack every tier-2 line further from the geometry than every tier-1 line on its axis', () => {
    for (const [, sheet] of accepted) {
      for (const view of sheet.views) {
        expect(viewDimViolations(view).filter((v) => v.includes('not further out than'))).toEqual([]);
      }
    }
  });
});

describe('schedules-column exclusion (EBATT-751)', () => {
  it('should place a sheet with views and no schedule rows in the always-column rect', () => {
    const bare = composeDrawingSet({ ...baseInput, revisions: [] });
    const e02 = sheetNamed(bare.elevation, 'E-02');
    expect(rows(e02)).toBe(0);
    const copy = structuredClone(e02.views[0]);
    placeViews([copy], drawableRect());
    expect(e02.views[0].viewport).toEqual(copy.viewport);
  });

  it('should keep the wide verified rack E-01 at [20, 5] live and [10, 10] in the pre-P05 full-width rect (§7)', () => {
    // A verified 1400 × 1000 mm two-tier rack has no review note: E-01 has no rows. The column is reserved on every
    // sheet, so its front view loses one step (1:10 pre-P05 full width → 1:20 live). EBATT-808 Sprint 4: the full
    // height gives the side view one step back (1:10 → 1:5), so the live pair is [20, 5] (measured). The spec
    // raises the front's loss; it does not narrow the column, so the pre-P05 [10, 10] is kept as the control.
    const wideRack: RackDrawingInputs = {
      frameName: 'RK-2T', frameWidthMm: 1400, frameHeightMm: 1000, frameDepthMm: 500, tierCount: 2,
      tierSpacingMm: 400, tierDeckElevationsMm: [100, 500], tierDepthPositions: [1, 1], perTierBatteryCounts: [4, 4],
      unitsAlongLength: 4, batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 }, rackCount: 1,
      seismicRating: null, frameWeightKg: null, floorLoadingKgM2: null, reviewStatus: 'verified',
    };
    const wide = composeDrawingSet({ ...baseInput, revisions: [], rack: wideRack });
    const e01 = sheetNamed(wide.elevation, 'E-01');
    expect(rows(e01)).toBe(0);
    const live = structuredClone(e01.views);
    expect(placeViews(live, drawableRect()).denominators).toEqual([20, 5]);
    const preP05 = structuredClone(e01.views);
    expect(placeViews(preP05, preP05DrawableRect(false)).denominators).toEqual([10, 10]);
    expect(e01.views.map((v) => v.viewport)).toEqual(live.map((v) => v.viewport));
  });

  it('should keep every view on a sheet with rows left of the schedules column by one gutter', () => {
    for (const set of [cabinet, rack, equipment, probe]) {
      for (const sheet of [...set.floor, ...set.elevation, ...set.floor3d]) {
        if (sheet.views.length === 0 || rows(sheet) === 0) continue;
        for (const v of sheet.views) {
          if (!v.viewport) throw new Error(`${sheet.sheetNo} ${v.id} not placed`);
          expect(v.viewport.sheetX + v.viewport.widthPt).toBeLessThanOrEqual(SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT);
        }
      }
    }
  });
});

// EBATT-807 (PRD S4-5, OD-5): one vertical span per run of contiguous occupied RU, not per slot boundary. The
// PRD's defect is the set-4 42U rack at 1:20: four contiguous 1U modules produced four 44/45 figures that could
// not seat in their 6.30 pt spans and piled up. At main's 5 pt figures / 10 pt tiers (P07 owns those constants).
describe('equipment-rack runs on composed sheets (EBATT-807)', () => {
  it('test 7: the sheet-acceptance wall fixture dimensions its RU 12 + RU 11 pair as one 88 mm span', () => {
    expect(figureList(projectEquipmentRack(equipmentFixture))).toEqual([[445, 1], [88, 1], [50, 1], [583, 2]]);
    expect(sheetViolations(sheetNamed(equipment.elevation, 'E-01'))).toEqual([]);
  });

  it('test 8: the set-4 42U rack composes one E-01 at 1:10 and is clean at the composed scale', () => {
    // EBATT-808 Sprint 4: the full view height fits the 2016.9 mm body at 1:10 (was 1:20 on the 566.85 pt height).
    const elevation = set4.elevation;
    expect(elevation.map((s) => s.sheetNo)).toEqual(['E-01']);
    const view = sheetNamed(elevation, 'E-01').views.find((v) => v.id === 'equipment-front');
    if (!view) throw new Error('no set-4 equipment-front view');
    expect(view.scaleDenominator).toBe(10);
    expect(figureList(view)).toEqual([[100, 1], [1689, 1], [178, 1], [50, 1], [2017, 2]]);
    expect(sheetViolations(sheetNamed(elevation, 'E-01'))).toEqual([]);
  });

  it('test 9: forced to 1:20, no figure meets a figure, a tick or an extension line', () => {
    const source = sheetNamed(set4.elevation, 'E-01').views.find((v) => v.id === 'equipment-front');
    if (!source) throw new Error('no set-4 equipment-front view');
    const clone = structuredClone(source);
    placeViews([clone], { ...drawableRect(), heightPt: heightFor120(clone) });
    expect(clone.scaleDenominator).toBe(20);
    expect(terminatorViolations(clone)).toEqual([]);
    expect(viewDimViolations(clone)).toEqual([]);
  });

  it('test 10: the same forced 1:20 view with its pre-EBATT-807 chain collides (negative control)', () => {
    const source = sheetNamed(set4.elevation, 'E-01').views.find((v) => v.id === 'equipment-front');
    if (!source) throw new Error('no set-4 equipment-front view');
    const reverted = revertP06View(structuredClone(source), SET4_RACK);
    placeViews([reverted], { ...drawableRect(), heightPt: heightFor120(reverted) });
    expect(reverted.scaleDenominator).toBe(20);
    expect(figureList(reverted).map(([value]) => value)).toContain(44);
    expect(collisionCount(reverted)).toBeGreaterThan(0);
  });

  it('test 11: no new collision on any E-01/E-02, and none at all on the equipment-front views', () => {
    const cases: Array<[string, DrawingView, typeof equipmentFixture | null]> = [];
    for (const [name, sheet] of accepted) {
      for (const v of sheet.views) {
        if (!/^E-0[12]$/.test(sheet.sheetNo)) continue;
        cases.push([`${name} ${v.id}`, v, v.id === 'equipment-front' ? equipmentFixture : null]);
      }
    }
    const set4Front = sheetNamed(set4.elevation, 'E-01').views.find((v) => v.id === 'equipment-front');
    if (!set4Front) throw new Error('no set-4 equipment-front view');
    cases.push(['set-4 E-01 equipment-front', set4Front, SET4_RACK]);
    let checked = 0;
    for (const [name, view, e] of cases) {
      const live = structuredClone(view);
      placeViews([live], { ...drawableRect(), heightPt: heightFor120(live) });
      expect(live.scaleDenominator, name).toBe(20);
      const before = e ? revertP06View(structuredClone(view), e) : structuredClone(view);
      placeViews([before], { ...drawableRect(), heightPt: heightFor120(before) });
      expect(collisionCount(live), name).toBeLessThanOrEqual(collisionCount(before));
      if (view.id === 'equipment-front') expect(collisionCount(live), name).toBe(0);
      checked += 1;
    }
    expect(checked).toBeGreaterThan(0);
  });
});

// EBATT-808 Sprint 3, A5: the block is measured content-high, so the rack fixture and the distribution SLD continue
// their schedules on a second page while the six ordinary fixtures still fit one. A test (below) measures the block
// height and each fixture's S-02 usage; the planner's 421.6 / 522.4 pt were a model until it ran.
const ordinarySets = (): Array<[string, ReturnType<typeof composeDrawingSet>]> => [
  ['cabinet', cabinet], ['equipment', equipment], ['probe-room', probe], ['live-room', live],
  ['6x6', sixBySix], ['set4', set4],
];

/** The modelled height (pt) of one sheet's schedules, as assembleDocument paginates them. */
function scheduleUsagePt(sheet: DrawingSheet): number {
  return tableHeightPt(sheet.bomTitle ?? BOM_TABLE_TITLE, sheet.bom ?? [], SCHEDULE_CONTENT_WIDTH_PT)
    + tableHeightPt('Electrical', sheet.electrical ?? [], SCHEDULE_CONTENT_WIDTH_PT)
    + tableHeightPt('Notes', sheet.notes.map((n) => ({ cells: [n] })), SCHEDULE_CONTENT_WIDTH_PT)
    + tableHeightPt('Revisions', sheet.revisions.map((r) => ({ cells: [r.letter, r.date, r.description, r.by] })), SCHEDULE_CONTENT_WIDTH_PT);
}

/** The schedules draft of a set, merged back to its pre-P05 single page: one full S-02. */
function schedulesUsage(set: ReturnType<typeof composeDrawingSet>): number {
  const sheet = revertE808Set(set).floor.find((s) => s.title === 'Schedules & Notes');
  if (!sheet) throw new Error('no Schedules & Notes sheet');
  return scheduleUsagePt(sheet);
}

describe('measured schedules column (EBATT-808 Sprint 3, A5)', () => {
  it('adds no continuation sheet to any ordinary fixture, in any group', () => {
    for (const [name, set] of ordinarySets()) {
      for (const group of [set.floor, set.elevation, set.floor3d]) {
        expect(group.some((s) => s.title.endsWith('(continued)')), name).toBe(false);
      }
    }
  });

  it("fits every ordinary fixture's S-02 inside the measured column", () => {
    // Measured usages on the built block are quoted in the handoff; the ordinary fixtures measure 421.6 pt against
    // the 428.2 pt column. The rack's 540.8 pt is the only fixture that flows onto a continuation page (A5).
    for (const [name, set] of ordinarySets()) {
      const usage = schedulesUsage(set);
      expect(usage, `${name} S-02 usage ${usage.toFixed(1)} pt`).toBeLessThanOrEqual(scheduleColumnHeightPt() + 1e-9);
    }
  });

  it('partitions the pumped 45-row equipment schedule across S-01 and its continuation (EBATT-808 Sprint 4)', () => {
    // A4/A5: PUMP_ROWS is derived from the measured column (45), so the content is the column's overflow, not a
    // chosen number. Measured: page 1 carries the header plus 41 data rows (421.6 pt), page 2 the header plus 4.
    expect(PUMP_ROWS).toBe(45);
    expect(pumped.floor.map((s) => s.sheetNo)).toEqual(['S-01', 'S-02', 'S-03']);
    expect(pumped.floor.map((s) => s.title)).toEqual([
      'Battery Room Layout Plan', 'Battery Room Layout Plan (continued)', 'Schedules & Notes',
    ]);
    expect(pumped.floor.map((s) => s.titleBlock.sheetCount)).toEqual([3, 3, 3]);
    expect(pumped.floor.map((s) => s.titleBlock.sheetIndex)).toEqual([1, 2, 3]);
    expect(pumped.floor[1].views).toEqual([]);
    // Each equipment page's first bom row is the repeated header; the rest are the tags in order.
    expect(pumped.floor[1].bom?.length).toBe(5);
    const tags = pumped.floor.slice(0, 2).flatMap((s) => (s.bom ?? []).slice(1).map((r) => r.cells[0]));
    expect(tags).toEqual(Array.from({ length: PUMP_ROWS }, (_, i) => `C${i + 1}`));
    for (const sheet of pumped.floor) expect(sheetViolations(sheet)).toEqual([]);
  });

  it('continues only the rack fixture: FLOOR S-01/S-02/S-03 with the measured titles', () => {
    expect(rack.floor.map((s) => s.sheetNo)).toEqual(['S-01', 'S-02', 'S-03']);
    expect(rack.floor.map((s) => s.title)).toEqual([
      'Battery Room Layout Plan', 'Schedules & Notes', 'Schedules & Notes (continued)',
    ]);
    expect(rack.floor.map((s) => s.titleBlock.sheetCount)).toEqual([3, 3, 3]);
    expect(rack.floor.map((s) => s.titleBlock.sheetIndex)).toEqual([1, 2, 3]);
    expect(rack.floor[2].views).toEqual([]);
    // The merged rack schedule is the measured usage over the column (it flowed onto the continuation page) and it
    // still fits the pre-P05 single-page column, which revertE808Set asserts by throwing if it did not.
    expect(schedulesUsage(rack)).toBeGreaterThan(scheduleColumnHeightPt());
  });
});
