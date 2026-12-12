import { describe, it, expect } from 'vitest';
import { composeDrawingSet, hashDrawingInputs } from '../sheet-composer';
import type { ComposeDrawingSetInput, RackDrawingInputs } from '../sheet-composer';
import type { ElectricalInputs, RoomPlanInputs } from '../sheet-composer';
import type { EquipmentDrawingInputs } from '../sheet-composer';
import { equipmentSheetNotes } from '../project-equipment-rack';
import type { DrawingSheet, DrawingView, Label } from '../sheet-model';
import { revertDf1Set } from './fixtures/df1-layout-revert';
import { revertDf2Sheets } from './fixtures/df2-label-revert';
import { revertDf3Sheets } from './fixtures/df3-symbol-revert';
import { FRAME_INSET_PT_FROZEN, revertDf4Set } from './fixtures/df4-tick-reserve-revert';
import { prePadDrawableRect, revertDf5Set } from './fixtures/df5-view-pad-revert';
import { revertDl5Set } from './fixtures/dl5-vent-label-revert';
import { revertDl7Set } from './fixtures/dl7-floor3d-revert';
import { revertDl8Set } from './fixtures/dl8-schedule-revert';
import { LIVE_ROOM } from './fixtures/dl4-live-room';
import { revertBf2370Set } from './fixtures/bf2370-scale-list-revert';
import { revertBf2373Set } from './fixtures/bf2373-plan-mirror-revert';
import { revertE780Set } from './fixtures/e780-hatch-clip-revert';
import { revertE806Set } from './fixtures/e806-figure-size-revert';
import { revertE808Set } from './fixtures/e808-title-block-revert';
import { revertE800Set, revertE800View } from './fixtures/e800-door-revert';
import { PRJ_27569B_6X6_ROOM } from './fixtures/prj-27569b-6x6-room';
import { TWO_STRING_TWO_BUS } from '@/lib/distribution/fixtures/two-string-two-bus';
import { data as optimal } from '../../3d/fixtures/optimal';
import { requestSchema } from '@/app/api/v1/projects/[id]/drawings/_shared';
import { drawableRect, FRAME_INSET_PT, VIEW_PAD_PT } from '../sheet-layout';
import { dimensionMarginsPt } from '../dimension-layout';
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

const electrical: ElectricalInputs = {
  systemVoltageV: 48,
  cellsInSeries: 24,
  designMargin: 1.1,
  agingFactor: 1.25,
  temperatureCorrection: 1.0,
  model: 'ST-1255',
  manufacturer: 'Acme',
  chemistry: 'VRLA',
  blockVoltageV: 12,
  cellCount: 6,
  capacityAh: 55,
  weightKg: 17.5,
  seriesGroups: 4,
  parallelGroups: 1,
  quantity: 4,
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

const allSheets = (s: { floor: DrawingSheet[]; elevation: DrawingSheet[]; floor3d: DrawingSheet[] }) => [
  ...s.floor,
  ...s.elevation,
  ...s.floor3d,
];

describe('composeDrawingSet', () => {
  const set = composeDrawingSet(baseInput);

  it('returns the FLOOR and ELEVATION_2D groups, and no FLOOR3D sheet without a snapshot', () => {
    expect(set.floor.length).toBeGreaterThanOrEqual(2);
    expect(set.elevation.length).toBeGreaterThanOrEqual(1);
    expect(set.floor3d).toEqual([]);
  });

  it('sets viewport AND scaleDenominator on every placed view (renderer precondition)', () => {
    for (const sheet of allSheets(set)) {
      for (const view of sheet.views) {
        expect(view.viewport).toBeDefined();
        expect(view.scaleDenominator).toBeTypeOf('number');
        expect(view.viewport!.widthPt).toBeGreaterThan(0);
        expect(view.viewport!.heightPt).toBeGreaterThan(0);
      }
    }
  });

  it('carries BOM and electrical schedule rows on the FLOOR schedules sheet', () => {
    const schedules = set.floor[1];
    expect(schedules.bom?.length).toBeGreaterThan(0);
    expect(schedules.electrical?.length).toBeGreaterThan(0);
  });

  it('composes exactly one 3D-01 sheet embedding the snapshot, with no P08 note, when a data URL is present', () => {
    const dataUrl = 'data:image/png;base64,iVBORw0KGgo=';
    const withImage = composeDrawingSet({ ...baseInput, snapshotImageDataUrl: dataUrl });
    expect(withImage.floor3d).toHaveLength(1);
    const sheet = withImage.floor3d[0];
    expect(sheet.sheetNo).toBe('3D-01');
    expect(sheet.image?.dataUrl).toBe(dataUrl);
    expect(sheet.notes.some((n) => n.includes('P08'))).toBe(false);
  });

  it('composes no FLOOR3D sheet when the data URL is undefined, null or empty (EBATT-758)', () => {
    for (const snapshotImageDataUrl of [undefined, null, '']) {
      expect(composeDrawingSet({ ...baseInput, snapshotImageDataUrl }).floor3d).toEqual([]);
    }
  });

  it('is deterministic — identical input (incl. the snapshot data URL) yields deep-equal floor3d', () => {
    const input: ComposeDrawingSetInput = {
      ...baseInput,
      snapshotImageDataUrl: 'data:image/png;base64,iVBORw0KGgo=',
    };
    const a = composeDrawingSet(input);
    const b = composeDrawingSet(input);
    expect(a.floor3d).toEqual(b.floor3d);
  });
});

describe('hashDrawingInputs', () => {
  it('is stable across two calls with identical input', async () => {
    const a = await hashDrawingInputs(baseInput);
    const b = await hashDrawingInputs(baseInput);
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it('is invariant to issueDate', async () => {
    const a = await hashDrawingInputs(baseInput);
    const b = await hashDrawingInputs({ ...baseInput, issueDate: '2099-01-01' });
    expect(a).toBe(b);
  });

  it('changes when a cabinet placement moves', async () => {
    const a = await hashDrawingInputs(baseInput);
    const moved: ComposeDrawingSetInput = {
      ...baseInput,
      room: { ...room, cabinets: [{ ...room.cabinets[0], xM: 99 }, ...room.cabinets.slice(1)] },
    };
    const b = await hashDrawingInputs(moved);
    expect(a).not.toBe(b);
  });
});

// --- EBATT-302 Sprint 4: rack branch + route contract -----------------------

// The J1 fixture values shared across this spec's tests and the Sprint-6 probe.
const rackFixture: RackDrawingInputs = {
  frameName: 'RK-3T',
  frameWidthMm: 1900,
  frameHeightMm: 1600,
  frameDepthMm: 600,
  tierCount: 3,
  tierSpacingMm: 350,
  tierDeckElevationsMm: [100, 450, 800],
  tierDepthPositions: [1, 1, 1],
  perTierBatteryCounts: [8, 8, 4],
  unitsAlongLength: 8,
  batteryMm: { widthMm: 210, heightMm: 175, depthMm: 260 },
  rackCount: 2,
  seismicRating: 'UBC Zone 4',
  frameWeightKg: 85,
  floorLoadingKgM2: 640,
  reviewStatus: 'unreviewed',
};

const rackInput: ComposeDrawingSetInput = { ...baseInput, rack: rackFixture };

const REVIEW_NOTE_UNREVIEWED =
  'Rack catalog data review status: unreviewed — verify against manufacturer datasheet before construction.';
const hasReviewNote = (notes: string[]): boolean =>
  notes.some((n) => n.startsWith('Rack catalog data review status:'));

// Pre-change pins captured from the CLEAN tree (tip 390af542) via a scratch
// script BEFORE the Sprint-4 diff (plan Phase 1) — valid independent of any
// byte-identity argument about the diff itself.
// EBATT-312 Sprint-1 re-pin: the additive `layer` tags on projectRoomPlan
// entities change the canonicalized bytes. Verified via scratch script:
// stripping ONLY `layer` keys from the composed set restores the previous
// pin 6749a54b… exactly — the tags are the sole delta, geometry unchanged.
// EBATT-749 (DF-2) re-pin: the vent labels move off their symbols and the DOOR
// label moves into the swing. T3b reverts ONLY those label points and anchors
// (revertDf2Sheets) and recovers 3c419fbb… exactly.
// EBATT-750 (DF-3) re-pin: every vent symbol gains inwardNormal, its wall's unit normal pointing
// into the room. T3c strips ONLY that key (revertDf3Sheets) and recovers 765b6d27… exactly.
// EBATT-751 (DF-1) re-pin: the GA plan bbox grows to hold every vent triangle; every view is placed with
// its own dimension margin (left/bottom) and overhang (top/right), inside the single 10 mm frame, above
// the 190 pt title strip and, on a sheet with schedule rows, left of the schedules column. T3d reverts
// ONLY those extents and that placement (revertDf1Set) and recovers 7895c125… exactly.
// EBATT-752 (DF-4) re-pin: every view with a vertical dimension is placed DIM_TICK_REACH_PT (2.475 pt) lower so
// its top 45° tick stays inside the frame; T3e reverts ONLY that sheetY (revertDf4Set) and recovers fef06056…
// exactly.
// EBATT-753 re-pin: drawableRect keeps every view VIEW_PAD_PT (5 mm) inside the frame line and above the title
// strip; T3f re-places in the frozen pre-change rect (revertDf5Set) and recovers 56ca4843… exactly.
// EBATT-758 (DL-7) re-pin: without a snapshot the composer emits no 3D-01 sheet; T3g puts back ONLY that sheet
// (revertDl7Set) and recovers 977f2448… exactly. T3b–T3f apply revertDl7Set first (innermost).
// EBATT-759 (DL-8) re-pin: every S-02 BOM row covers the header's five columns (spans on the payload and
// floor-loading rows, A1) and S-01 carries bomTitle; T3h reverts ONLY those (revertDl8Set) and recovers 07497eef…
// exactly. T3b–T3g apply revertDl8Set innermost.
// EBATT-761 (DL-5) re-pin: V2's label slides north clear of INV1 and gains a VENT leader; T3i reverts ONLY those
// (revertDl5Set) and recovers c3702e65… exactly. T3b–T3h apply revertDl5Set innermost.
// EBATT-BUGFIX-2370 re-pin: 1:40 joins STANDARD_SCALES and the 8 × 4 m S-01 moves from 1:50 to 1:40. T3j re-places
// with the pre-1:40 list (revertBf2370Set) and recovers 672630… exactly. T3g–T3i apply revertBf2370Set innermost.
// T3e and T3f re-place from scratch through revertDf5Set, which now fits with the frozen pre-1:40 list.
// EBATT-BUGFIX-2373 re-pin: cabinets, tags, CLEARANCE hatches and y ticks are mirrored north-up. T3k rebuilds S-01's
// ga-plan with the frozen unmirrored projectRoomPlan and re-places it (revertBf2373Set) and recovers 0383adcf…
// exactly. T3b–T3j apply revertBf2373Set innermost.
const PRE_EBATT_749_COMPOSE_SHA256 =
  '3c419fbb831e73ac3ef8b8d6fb95bb0b755389a882a13416a11378c759a8eba2';
const PRE_EBATT_750_COMPOSE_SHA256 =
  '765b6d27e6380e3e53423965e517a3531bad81db1edf6081d4b2e751595e9ded';
const PRE_EBATT_751_COMPOSE_SHA256 =
  '7895c125bfe0390d0c7e6f00bfafb2e2bf607004df2d2597b0b28327ecb05f19';
const PRE_EBATT_752_COMPOSE_SHA256 =
  'fef0605604d313878063a93565e57f61de60e430cae71cb7917cea92f0b0661d';
const PRE_EBATT_753_COMPOSE_SHA256 =
  '56ca4843d0c9fbf6e787a1fa22cde003abbc5b0261667c799c2f215403e5912d';
const PRE_EBATT_758_COMPOSE_SHA256 =
  '977f2448b67415c038ef5a3025ec37478f8a454a17b464dc080aa83f8f7268d6';
const PRE_EBATT_759_COMPOSE_SHA256 =
  '07497eeffda39068a9780343c111ca06b338ecffc60adfa36df36da182839bf0';
const PRE_EBATT_761_COMPOSE_SHA256 =
  'c3702e65b78feb936ea972de11989573b3b7c73da18bafab5cdc92c3a001a3f1';
const PRE_EBATT_BUGFIX_2370_COMPOSE_SHA256 =
  '672630942d9d48785e9105d35dafbd85e85c9dd0787cc98c865557dbfcdd5c32';
const PRE_EBATT_BUGFIX_2373_COMPOSE_SHA256 =
  '0383adcf212e8e7f22511423dce5809b666bbd3daab6ed27710ff1c93b45e7e8';
const PRE_EBATT_780_COMPOSE_SHA256 =
  'd04385116c1f19c77460ce61353ec2e584d7c7fa28c15d9df3d6ccd47c706f57';
// EBATT-800 re-pin: the invented 900 mm corner door and its DOOR label leave every ga-plan. T3m rebuilds them
// (revertE800Set) and recovers the old forward pin 047fab68… exactly; T3l applies revertE800Set innermost.
const PRE_EBATT_800_COMPOSE_SHA256 =
  '047fab68ee9f462e6bd2e349fcf337793d9bd12dac53eb9e82ca2723a55e7b21';
// EBATT-806 re-pin: the 9.87 pt figure and the 14.8699 pt tier move every viewport and scaleNotation. The old
// current literal is kept as PRE_EBATT_806_COMPOSE_SHA256 and recovered by revertE806Set (T3a).
const PRE_CHANGE_COMPOSE_SHA256 =
  '85c0a2ff7a87ef58194c6ca560a5d413891c0be338bae711b5ff4e681419f730';
const PRE_EBATT_806_COMPOSE_SHA256 =
  'b4c5c5acebda3ca200b74475d33766ecfe04cc3b98438210dfb4fbdb4e7ce31a';
const PRE_CHANGE_INPUTS_HASH =
  'b2c93e78bc01a883c6307c738b4d29aaab069accffc8b7111d15d949858f2fba';
// EBATT-808 Sprint 3 re-pin: the title block leaves the full-width strip for the column's foot, the schedules are
// bounded above it and each draft paginates at the measured column. The 8 x 4 m cabinet composition does NOT move
// (measured: no continuation, 421.6 pt of schedules against a 428.2 pt column), so its current literal stays and is
// also the pre-EBATT-808 value that revertE808Set recovers.
const PRE_EBATT_808_COMPOSE_SHA256 =
  '85c0a2ff7a87ef58194c6ca560a5d413891c0be338bae711b5ff4e681419f730';

/** Local copy of the composer's module-private canonicalize (recursive
 *  key-sort) — deliberately NOT exported from sheet-composer (out of scope). */
function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(value as Record<string, unknown>).sort()) {
      out[key] = canonicalize((value as Record<string, unknown>)[key]);
    }
    return out;
  }
  return value;
}

/** S-01's GA plan view. */
function gaPlan(sheet: DrawingSheet): DrawingView {
  const view = sheet.views.find((v) => v.id === 'ga-plan');
  if (!view) throw new Error(`${sheet.sheetNo} has no ga-plan view`);
  return view;
}

/** The label with `text` in `view` (undefined when absent, so the assertion names it). */
const labelOf = (view: DrawingView, text: string): Label | undefined => view.labels.find((l) => l.text === text);

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

describe('composeDrawingSet — rack branch (EBATT-302 Sprint 4)', () => {
  it('T1: rack input yields rack titles, open-rack views, review note, and R1/R2 BOM rows', () => {
    const set = composeDrawingSet(rackInput);
    expect(set.elevation[0].title).toBe('Rack Elevations — Front & Side');
    expect(set.elevation[1].title).toBe('Rack Plan — Top');
    const front = set.elevation[0].views[0];
    expect(front.polylines.length).toBeGreaterThanOrEqual(3); // 3 tier decks
    expect(front.rects.length).toBeGreaterThanOrEqual(22); // 2 posts + 20 batteries
    expect(set.elevation[0].notes).toContain(REVIEW_NOTE_UNREVIEWED);
    const schedules = set.floor[1];
    const firstCells = (schedules.bom ?? []).map((r) => r.cells[0]);
    expect(firstCells).toContain('R1');
    expect(firstCells).toContain('R2');
    // EBATT-808 Sprint 3: the rack's schedule continues, so the review note (last in the draft's notes) lands on the
    // last FLOOR sheet.
    const lastFloor = set.floor[set.floor.length - 1];
    expect(lastFloor.title).toBe('Schedules & Notes (continued)');
    expect(lastFloor.notes[lastFloor.notes.length - 1]).toBe(REVIEW_NOTE_UNREVIEWED);
  });

  it('T2: verified review status emits no review note on E-01 or S-02', () => {
    const set = composeDrawingSet({
      ...baseInput,
      rack: { ...rackFixture, reviewStatus: 'verified' },
    });
    expect(hasReviewNote(set.elevation[0].notes)).toBe(false);
    expect(hasReviewNote(set.floor[1].notes)).toBe(false);
  });

  it('T3: cabinet input (no rack) composes to the pinned post-EBATT-780 output', async () => {
    const set = composeDrawingSet(baseInput);
    // Readable pins first, so a future mismatch is diagnosable — not just an
    // opaque hash inequality.
    expect(set.elevation[0].title).toBe('Cabinet Elevations — Front & Side');
    expect(set.elevation[1].title).toBe('Cabinet Plan — Top');
    expect(set.elevation[0].notes).toEqual([]);
    const plan = gaPlan(set.floor[0]);
    expect(labelOf(plan, 'V1 (inlet, 2000mm)')).toMatchObject({ at: { x: 2000, y: 3538 }, anchor: 'middle' });
    // EBATT-BUGFIX-2373: INV1 is drawn north-up at y 2400–3000, clear of V2's placeVentLabel point, so V2 keeps it
    // and has no leader. The EBATT-761 slide-and-leader case runs on the reflected room in vent-label-clear.test.ts
    // and project-room-plan.test.ts (fixtures/bf2373-south-wall-rooms.ts).
    expect(labelOf(plan, 'V2 (outlet, 1500mm)')).toMatchObject({ at: { x: 7750, y: 1420 }, anchor: 'end' });
    expect(plan.polylines.filter((p) => p.layer === 'VENT')).toEqual([]);
    // EBATT-800 (OD-2): the project has no doors, so no DOOR label and no ROOM-layer polyline is drawn.
    expect(labelOf(plan, 'DOOR')).toBeUndefined();
    expect(plan.polylines.filter((p) => p.layer === 'ROOM')).toEqual([]);
    expect(plan.symbols.filter((s) => s.kind !== 'datum').map((s) => [s.kind, s.inwardNormal]))
      .toEqual([['inlet', { x: 0, y: -1 }], ['outlet', { x: -1, y: 0 }]]);
    // EBATT-751: the north inlet's base reaches y = 4075 and the east outlet's apex x = 8150. At 1:25 the plan is
    // 924 pt wide, more than the 820.4 pt left beside the schedules column after the EBATT-806 tier-2 margin
    // (49.1098 pt), so width and the column hold it off 1:25 (EBATT-BUGFIX-2366). At 1:40 it is 577.6 × 288.8 pt
    // and fits (EBATT-BUGFIX-2370).
    expect(plan.extentsMm).toEqual({ x: 0, y: 0, w: 8150, h: 4075 });
    // EBATT-780: each of the three open-rule units hatches four arms, none clipped by a wall or a footprint.
    expect(plan.hatches).toHaveLength(12);
    expect(set.floor[0].titleBlock.scaleNotation).toBe('1:40 @ A3');
    expect(plan.scaleDenominator).toBe(40);
    // EBATT-753: the 5 mm view pad keeps E-01 and E-02 at 1:5.
    expect(set.elevation[0].titleBlock.scaleNotation).toBe('1:5 @ A3');
    expect(set.elevation[1].titleBlock.scaleNotation).toBe('1:5 @ A3');
    // EBATT-759 (DL-8): S-01's table is the equipment schedule; S-02 keeps the default title (key present, undefined).
    expect(set.floor[0].bomTitle).toBe('Equipment schedule');
    expect(set.floor[1].bomTitle).toBeUndefined();
    // EBATT-753: every view sits VIEW_PAD_PT inside the frame line.
    expect(plan.viewport?.sheetX).toBeCloseTo(FRAME_INSET_PT + VIEW_PAD_PT + dimensionMarginsPt(plan.dimLines).leftPt, 6);
    // EBATT-752: both views have vertical dimensions, so each drops by the 2.475 pt tick reach.
    expect(plan.viewport?.sheetY).toBeCloseTo(FRAME_INSET_PT + VIEW_PAD_PT + DIM_TICK_REACH_PT, 6);
    // E-01 front ticks to 666 mm over a 600 mm extents top: the 66 mm overhang at 1:5 sits below the pad.
    expect(set.elevation[0].views[0].viewport?.sheetY)
      .toBeCloseTo(FRAME_INSET_PT + VIEW_PAD_PT + DIM_TICK_REACH_PT + (66 * 72) / (25.4 * 5), 6);
    const sha = await sha256Hex(JSON.stringify(canonicalize(set)));
    expect(sha).toBe(PRE_CHANGE_COMPOSE_SHA256);
  });

  it('T3a: the pre-806 revert recovers the old current compose bytes (EBATT-806)', async () => {
    const sha = await sha256Hex(JSON.stringify(canonicalize(revertE806Set(composeDrawingSet(baseInput)))));
    expect(sha).toBe(PRE_EBATT_806_COMPOSE_SHA256);
  });

  it('T3a-808: the pre-P05 revert recovers the pre-EBATT-808 compose bytes (EBATT-808)', async () => {
    // The cabinet composition does not move (measured unchanged), so this pin is the same literal T3 asserts.
    expect(PRE_EBATT_808_COMPOSE_SHA256).toBe(PRE_CHANGE_COMPOSE_SHA256);
    const sha = await sha256Hex(JSON.stringify(canonicalize(revertE808Set(composeDrawingSet(baseInput)))));
    expect(sha).toBe(PRE_EBATT_808_COMPOSE_SHA256);
  });

  it('T3b: reverting EBATT-751, the EBATT-750 symbol normals and the EBATT-749 label points recovers the pre-EBATT-749 bytes', async () => {
    const legacy = revertDf1Set(revertDl7Set(revertDl8Set(revertDl5Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room))), baseInput));
    const floor = revertDf2Sheets(revertDf3Sheets(legacy.floor));
    const sha = await sha256Hex(JSON.stringify(canonicalize({ ...legacy, floor })));
    expect(sha).toBe(PRE_EBATT_749_COMPOSE_SHA256);
  });

  it('T3c: reverting EBATT-751 and stripping only the EBATT-750 inwardNormal keys recovers the pre-EBATT-750 bytes', async () => {
    const legacy = revertDf1Set(revertDl7Set(revertDl8Set(revertDl5Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room))), baseInput));
    const sha = await sha256Hex(JSON.stringify(canonicalize({ ...legacy, floor: revertDf3Sheets(legacy.floor) })));
    expect(sha).toBe(PRE_EBATT_750_COMPOSE_SHA256);
  });

  it('T3d: reverting only the EBATT-751 extents and placement recovers the pre-EBATT-751 bytes', async () => {
    const sha = await sha256Hex(JSON.stringify(canonicalize(revertDf1Set(revertDl7Set(revertDl8Set(revertDl5Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room))), baseInput)))));
    expect(sha).toBe(PRE_EBATT_751_COMPOSE_SHA256);
  });

  it("T3e: reverting EBATT-753's pad, then only the EBATT-752 tick reservation, recovers the pre-EBATT-752 bytes", async () => {
    // revertDf4View rebuilds sheetY from the frozen frame inset, so it needs the pre-pad drawable: df5 first.
    expect(prePadDrawableRect(true).y).toBe(FRAME_INSET_PT_FROZEN);
    expect(prePadDrawableRect(false).y).toBe(FRAME_INSET_PT_FROZEN);
    expect(drawableRect().y).toBe(FRAME_INSET_PT + VIEW_PAD_PT);
    const sha = await sha256Hex(JSON.stringify(canonicalize(revertDf4Set(revertDf5Set(revertDl7Set(revertDl8Set(revertDl5Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room))), baseInput))))));
    expect(sha).toBe(PRE_EBATT_752_COMPOSE_SHA256);
  });

  it('T3f: reverting only the EBATT-753 view pad recovers the pre-EBATT-753 bytes', async () => {
    const sha = await sha256Hex(JSON.stringify(canonicalize(revertDf5Set(revertDl7Set(revertDl8Set(revertDl5Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room))), baseInput)))));
    expect(sha).toBe(PRE_EBATT_753_COMPOSE_SHA256);
  });

  it('T3g: reverting only the EBATT-758 FLOOR3D drop recovers the pre-EBATT-758 bytes', async () => {
    const sha = await sha256Hex(JSON.stringify(canonicalize(revertDl7Set(revertDl8Set(revertDl5Set(revertBf2370Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room)))), baseInput))));
    expect(sha).toBe(PRE_EBATT_758_COMPOSE_SHA256);
  });

  it('T3h: reverting only the EBATT-759 schedule spans and S-01 bomTitle recovers the pre-EBATT-759 bytes', async () => {
    const sha = await sha256Hex(JSON.stringify(canonicalize(revertDl8Set(revertDl5Set(revertBf2370Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room)))))));
    expect(sha).toBe(PRE_EBATT_759_COMPOSE_SHA256);
  });

  it('T3i: reverting only the EBATT-761 vent label points and VENT leaders recovers the pre-EBATT-761 bytes', async () => {
    const sha = await sha256Hex(JSON.stringify(canonicalize(revertDl5Set(revertBf2370Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room))))));
    expect(sha).toBe(PRE_EBATT_761_COMPOSE_SHA256);
  });

  it('T3j: re-placing with the pre-1:40 scale list recovers the pre-EBATT-BUGFIX-2370 bytes', async () => {
    const legacy = revertBf2370Set(revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room));
    expect(legacy.floor[0].titleBlock.scaleNotation).toBe('1:50 @ A3');
    const sha = await sha256Hex(JSON.stringify(canonicalize(legacy)));
    expect(sha).toBe(PRE_EBATT_BUGFIX_2370_COMPOSE_SHA256);
  });
  it('T3k: rebuilding S-01 with the unmirrored GA plan recovers the pre-EBATT-BUGFIX-2373 bytes', async () => {
    const legacy = revertBf2373Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room);
    // Readable pin first: the unmirrored plan draws R1 straight from input yM (1 m off the plan origin).
    expect(gaPlan(legacy.floor[0]).rects.find((r) => r.layer === 'EQUIPMENT')).toMatchObject({ y: 1000 });
    const sha = await sha256Hex(JSON.stringify(canonicalize(legacy)));
    expect(sha).toBe(PRE_EBATT_BUGFIX_2373_COMPOSE_SHA256);
  });

  it('T3l: restoring the unclipped CLEARANCE hatches recovers the pre-EBATT-780 bytes', async () => {
    // EBATT-800 (OD-2): revertE800Set innermost restores the invented door that the pre-780 pin contains.
    const legacy = revertE780Set(revertE800Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room), baseInput.room);
    // Readable pin first: one unclipped hatch per unit before EBATT-780.
    expect(gaPlan(legacy.floor[0]).hatches).toHaveLength(3);
    // Readable pin: the invented door and its label are back.
    expect(labelOf(gaPlan(legacy.floor[0]), 'DOOR')).toMatchObject({ at: { x: 450, y: 225 }, anchor: 'middle' });
    const sha = await sha256Hex(JSON.stringify(canonicalize(legacy)));
    expect(sha).toBe(PRE_EBATT_780_COMPOSE_SHA256);
  });

  it('T3m: restoring the invented door recovers the pre-EBATT-800 bytes', async () => {
    const live = gaPlan(composeDrawingSet(baseInput).floor[0]);
    // Readable pin first: the invented 900 mm corner door is back, its 6-point dashed polyline and (450, 225) label.
    const restored = revertE800View(live, baseInput.room);
    expect(labelOf(restored, 'DOOR')).toMatchObject({ at: { x: 450, y: 225 }, anchor: 'middle' });
    expect(restored.polylines.filter((p) => p.layer === 'ROOM')).toHaveLength(1);
    expect(restored.polylines.find((p) => p.layer === 'ROOM')?.points).toHaveLength(6);
    const legacy = revertE800Set(revertE806Set(composeDrawingSet(baseInput)), baseInput.room);
    const sha = await sha256Hex(JSON.stringify(canonicalize(legacy)));
    expect(sha).toBe(PRE_EBATT_800_COMPOSE_SHA256);
  });

  it('should compose the live-room S-01 at 1:20 and keep E-01/E-02 at 1:5 (EBATT-808 Sprint 4)', () => {
    // EBATT-808 Sprint 4: the full view height (756.85 pt between the frame pads) fits 5150 × 4150 mm at 1:20
    // (729.9 × 588.2 pt); 1:10 would need 1176.4 pt high. On the old 566.85 pt height it was 1:25 (EBATT-BUGFIX-2366).
    // The 8 × 4 m room is 924 pt wide at 1:25 and composes at 1:40 (T3, EBATT-BUGFIX-2370).
    const set = composeDrawingSet({ ...baseInput, room: LIVE_ROOM });
    expect(set.floor[0].titleBlock.scaleNotation).toBe('1:20 @ A3');
    expect(gaPlan(set.floor[0]).scaleDenominator).toBe(20);
    expect(set.elevation[0].titleBlock.scaleNotation).toBe('1:5 @ A3');
    expect(set.elevation[1].titleBlock.scaleNotation).toBe('1:5 @ A3');
  });

  it('should compose the 6 × 6 m PRJ-27569B S-01 at 1:40 and keep E-01/E-02 at 1:5 (EBATT-BUGFIX-2370)', () => {
    // EBATT-780: the hatches are clipped to the room, so the extents are the room and the vent triangles: 6150 × 6150
    // mm (x and y from −150, the vent apexes), 435.8 × 435.8 pt at 1:40; at 1:25 it would be 697.3 pt high, over the
    // 529.9 pt fit box. Before EBATT-780 (reverted below) the rear maintenance hatch overhung the north wall (y to 6510)
    // and the east one the east wall, so the extents were 6260 × 6660 mm, 443.6 × 472.0 pt at 1:40.
    const set = composeDrawingSet({ ...baseInput, room: PRJ_27569B_6X6_ROOM });
    const plan = gaPlan(set.floor[0]);
    expect(set.floor[0].titleBlock.scaleNotation).toBe('1:40 @ A3');
    expect(plan.scaleDenominator).toBe(40);
    expect(plan.extentsMm).toEqual({ x: -150, y: -150, w: 6150, h: 6150 });
    expect(plan.viewport?.widthPt).toBeCloseTo(435.8, 1);
    expect(plan.viewport?.heightPt).toBeCloseTo(435.8, 1);
    const legacy = gaPlan(revertE780Set(set, PRJ_27569B_6X6_ROOM).floor[0]);
    expect(legacy.scaleDenominator).toBe(40);
    expect(legacy.extentsMm).toEqual({ x: -150, y: -150, w: 6260, h: 6660 });
    expect(legacy.viewport?.widthPt).toBeCloseTo(443.6, 1);
    expect(legacy.viewport?.heightPt).toBeCloseTo(472.0, 1);
    expect(set.elevation[0].titleBlock.scaleNotation).toBe('1:5 @ A3');
    expect(set.elevation[1].titleBlock.scaleNotation).toBe('1:5 @ A3');
    expect(composeDrawingSet({ ...baseInput, room: LIVE_ROOM }).floor[0].titleBlock.scaleNotation).toBe('1:20 @ A3');
  });

  it('should compose a 9 × 8 m S-01 at 1:40 with a 12 × 10 m guard at 1:50 (EBATT-808 Sprint 4)', () => {
    // EBATT-808 Sprint 4: 9150 × 8150 mm (EBATT-780: the hatches are clipped to the room; 8660 high before it, 8510
    // before EBATT-BUGFIX-2373) is 518.7 × 462.0 pt at 1:50 and 648.4 × 577.6 pt at 1:40, which the full 756.85 pt
    // view height now fits — one step in from 1:50 (EBATT-BUGFIX-2370). The 12 × 10 m room is the live 1:50 guard:
    // 12150 × 10150 mm is 861.0 × 719.3 pt at 1:40, over the full height, and 688.8 × 575.4 pt at 1:50 (measured).
    const nineByEight: RoomPlanInputs = {
      roomLengthM: 9,
      roomWidthM: 8,
      cabinets: [{ rackId: 'C1', role: 'battery', xM: 2.5, yM: 0.1, widthM: 0.6, depthM: 0.5 }],
      ports: LIVE_ROOM.ports,
    };
    const set = composeDrawingSet({ ...baseInput, room: nineByEight });
    expect(set.floor[0].titleBlock.scaleNotation).toBe('1:40 @ A3');
    expect(gaPlan(set.floor[0]).scaleDenominator).toBe(40);
    const twelveByTen: RoomPlanInputs = {
      roomLengthM: 12,
      roomWidthM: 10,
      cabinets: [{ rackId: 'C1', role: 'battery', xM: 6, yM: 5, widthM: 0.6, depthM: 0.5 }],
      ports: LIVE_ROOM.ports,
    };
    const guard = composeDrawingSet({ ...baseInput, room: twelveByTen });
    expect(guard.floor[0].titleBlock.scaleNotation).toBe('1:50 @ A3');
    expect(gaPlan(guard.floor[0]).scaleDenominator).toBe(50);
  });
});

describe('hashDrawingInputs — rack hash invariant (EBATT-302 §4.6)', () => {
  it('T4: cabinet hash matches the pre-change pin and is invariant to an undefined rack key', async () => {
    const base = await hashDrawingInputs(baseInput);
    expect(base).toBe(PRE_CHANGE_INPUTS_HASH);
    expect(await hashDrawingInputs({ ...baseInput, rack: undefined })).toBe(base);
    const withRack = await hashDrawingInputs(rackInput);
    expect(withRack).not.toBe(base);
    expect(await hashDrawingInputs(rackInput)).toBe(withRack);
  });
});

// --- EBATT-599 Sprint 2: equipment branch -----------------------------------
// Case 6 (byte identity) is T3/T4 above, unedited.

/** The project-equipment-rack.test.ts WALL literal (wall-12u-600, 2 slots). */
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

const equipmentInput: ComposeDrawingSetInput = { ...baseInput, equipment: equipmentFixture };

describe('composeDrawingSet — equipment branch (EBATT-599 Sprint 2)', () => {
  it('case 7: equipment yields one E-01 equipment front elevation, placed, with the equipment notes', () => {
    const { elevation } = composeDrawingSet(equipmentInput);
    expect(elevation).toHaveLength(1);
    const [sheet] = elevation;
    expect(sheet.sheetNo).toBe('E-01');
    expect(sheet.title).toBe('Equipment Rack — Front Elevation');
    expect(sheet.titleBlock.sheetCount).toBe(1);
    expect(sheet.views.map((v) => v.id)).toEqual(['equipment-front']);
    expect(sheet.views[0].viewport).toBeDefined();
    expect(sheet.views[0].scaleDenominator).toBeTypeOf('number');
    expect(sheet.notes).toEqual(equipmentSheetNotes(equipmentFixture));
    // EBATT-756: the one-span horizontal chain [0, 600] carries no repeated overall.
    const horizontal = sheet.views[0].dimLines.filter((d) => d.axis === 'horizontal');
    expect(horizontal).toHaveLength(1);
    expect(horizontal[0].tier).toBe(1);
  });

  it('case 8: equipment changes ELEVATION_2D only — floor and floor3d are unchanged', () => {
    const withEquipment = composeDrawingSet(equipmentInput);
    const without = composeDrawingSet(baseInput);
    expect(withEquipment.floor).toEqual(without.floor);
    expect(withEquipment.floor3d).toEqual(without.floor3d);
  });

  it('case 9: equipment takes precedence over rack', () => {
    const { elevation } = composeDrawingSet({ ...rackInput, equipment: equipmentFixture });
    expect(elevation.map((s) => s.title)).toEqual(['Equipment Rack — Front Elevation']);
    expect(elevation.some((s) => s.title === 'Rack Elevations — Front & Side')).toBe(false);
  });

  it('case 10: equipment changes the inputs hash; an undefined equipment key does not', async () => {
    expect(await hashDrawingInputs(equipmentInput)).not.toBe(await hashDrawingInputs(baseInput));
    expect(await hashDrawingInputs({ ...baseInput, equipment: undefined })).toBe(PRE_CHANGE_INPUTS_HASH);
  });

  it('case 11: a JSON wire round trip composes deep-equal to the in-memory input', () => {
    const wire = JSON.parse(JSON.stringify(equipmentInput)) as ComposeDrawingSetInput;
    expect(composeDrawingSet(wire)).toEqual(composeDrawingSet(equipmentInput));
  });
});

describe('requestSchema — rack field (EBATT-302 Sprint 4)', () => {
  const validBody = { systemData: optimal, room, electrical, issueDate: '2026-06-13' };

  it('T5: accepts a cabinet body without rack (regression)', () => {
    expect(requestSchema.safeParse(validBody).success).toBe(true);
  });

  it('T5: accepts a body with a valid rack payload', () => {
    expect(requestSchema.safeParse({ ...validBody, rack: rackFixture }).success).toBe(true);
  });

  it('T5: rejects rack: null (omit-never-null contract)', () => {
    expect(requestSchema.safeParse({ ...validBody, rack: null }).success).toBe(false);
  });

  it('T5: rejects a malformed rack (tierCount: 0)', () => {
    expect(
      requestSchema.safeParse({ ...validBody, rack: { ...rackFixture, tierCount: 0 } }).success,
    ).toBe(false);
  });
});

// --- EBATT-719 Sprint 5: the battery caveat on S-02 and the cabinet/rack E-01 --
// The existing pins (PRE_CHANGE_*, T1-T5, the equipment cases) are unedited:
// an input without the key must compose and hash exactly as before (D37).

const BATTERY_CAVEAT_UNREVIEWED =
  'Battery data review status: unreviewed - verify against the manufacturer datasheet';
const BATTERY_CAVEAT_FLAGGED =
  'Battery data review status: flagged - verify against the manufacturer datasheet';

describe('composeDrawingSet — battery review status (EBATT-719 Sprint 5)', () => {
  it('case 7: an unreviewed battery puts the caveat last on S-02 and alone on the cabinet E-01', () => {
    const set = composeDrawingSet({ ...baseInput, batteryReviewStatus: 'unreviewed' });
    expect(set.floor[1].notes.at(-1)).toBe(BATTERY_CAVEAT_UNREVIEWED);
    expect(set.elevation[0].notes).toEqual([BATTERY_CAVEAT_UNREVIEWED]);
    expect(set.elevation[1].notes.some((n) => n.includes('Battery data review status'))).toBe(false);
  });

  it('case 8: a rack input prints the rack note then the battery caveat on E-01 and S-02', () => {
    const set = composeDrawingSet({ ...rackInput, batteryReviewStatus: 'flagged' });
    expect(set.elevation[0].notes).toEqual([REVIEW_NOTE_UNREVIEWED, BATTERY_CAVEAT_FLAGGED]);
    const lastFloor = set.floor[set.floor.length - 1];
    expect(lastFloor.notes.slice(-2)).toEqual([REVIEW_NOTE_UNREVIEWED, BATTERY_CAVEAT_FLAGGED]);
  });

  it('case 9: the equipment E-01 keeps its own notes while S-02 carries the caveat', () => {
    const set = composeDrawingSet({ ...equipmentInput, batteryReviewStatus: 'unreviewed' });
    expect(set.elevation[0].notes).toEqual(equipmentSheetNotes(equipmentFixture));
    expect(set.floor[1].notes.at(-1)).toBe(BATTERY_CAVEAT_UNREVIEWED);
  });

  it('case 10: a verified battery prints no caveat anywhere', () => {
    for (const input of [
      { ...baseInput, batteryReviewStatus: 'verified' as const },
      { ...rackInput, batteryReviewStatus: 'verified' as const },
    ]) {
      const notes = allSheets(composeDrawingSet(input)).flatMap((s) => s.notes);
      expect(notes.some((n) => n.includes('Battery data review status'))).toBe(false);
    }
  });
});

describe('hashDrawingInputs — battery review status key (EBATT-719 Sprint 5)', () => {
  it('case 11: the key rotates the hash only when present; undefined keeps the pre-change pin', async () => {
    const unreviewed = await hashDrawingInputs({ ...baseInput, batteryReviewStatus: 'unreviewed' });
    const verified = await hashDrawingInputs({ ...baseInput, batteryReviewStatus: 'verified' });
    expect(unreviewed).not.toBe(PRE_CHANGE_INPUTS_HASH);
    expect(unreviewed).not.toBe(verified);
    expect(await hashDrawingInputs({ ...baseInput, batteryReviewStatus: undefined })).toBe(
      PRE_CHANGE_INPUTS_HASH,
    );
  });
});

describe('composeDrawingSet — no "P08" note in any branch (EBATT-758)', () => {
  it('case 4: the cabinet, rack, equipment and distribution sets carry neither P08 nor the not-captured note', () => {
    const inputs: ComposeDrawingSetInput[] = [
      baseInput,
      rackInput,
      equipmentInput,
      { ...baseInput, distribution: TWO_STRING_TWO_BUS },
    ];
    for (const input of inputs) {
      const json = JSON.stringify(composeDrawingSet(input));
      expect(json).not.toContain('P08');
      expect(json).not.toContain('Snapshot not captured');
    }
  });
});
