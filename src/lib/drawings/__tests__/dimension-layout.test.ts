import { describe, expect, it } from 'vitest';
import {
  DIM_BASE_GAP_PT,
  DIM_FIGURE_CHAR_PT,
  DIM_FIGURE_FONT_PT,
  DIM_FIGURE_GAP_PT,
  DIM_FIGURE_HEIGHT_PT,
  DIM_TIER_LINE_CLEAR_PT,
  DIM_TIER_PT,
  dimensionMarginsPt,
  dimensionOverhangMm,
  layoutViewDimensions,
  paperDimTerminators,
  tierOffsetPt,
  type PaperDim,
  type PtRect,
} from '../dimension-layout';
import { DIM_TICK_REACH_PT, PDF_DIM_DRAFTING } from '../dimension-terminators';
import { projectRoomPlan, type RoomPlanInputs } from '../project-room-plan';
import { makeViewTransform, MM_PER_POINT } from '../scale';
import {
  A3_HEIGHT_PT, FRAME_INSET_PT, GUTTER_PT, SCHEDULE_COLUMN_HEIGHT_PT, SCHEDULE_COLUMN_LEFT_PT,
  SCHEDULE_COLUMN_TOP_PT, SCHEDULE_COLUMN_WIDTH_PT, TITLE_BLOCK_HEIGHT_PT, TITLE_BLOCK_TOP_PT, VIEW_PAD_PT,
  drawableRect, placeViews,
} from '../sheet-layout';
import type { DimLine, DrawingSheet, DrawingView, Rect } from '../sheet-model';
import { ventTriangleMm } from '../vent-symbol';
import { overlaps, sheetViolations, sheetZonesPt, terminatorViolations, viewDimViolations } from './fixtures/df1-paper-acceptance';
import {
  dimensionMarginsPtPre806, placeViewsPre806, pre806Dims, pre806FigureBoxes,
} from './fixtures/e806-figure-size-revert';
import { LIVE_ROOM } from './fixtures/dl4-live-room';
import { projectCabinet } from '../project-cabinet';
import { projectEquipmentRack } from '../project-equipment-rack';
import { data as optimal } from '../../3d/fixtures/optimal';
import { revertP06View } from './fixtures/e807-rack-runs-revert';
import { SET4_RACK } from './fixtures/e807-set4-rack';

/** Probe room (spec §5 Sprint 2 test 8): 8 × 5 m, battery R1 at (3, 2), one vent on each wall. */
const PROBE_ROOM: RoomPlanInputs = {
  roomLengthM: 8,
  roomWidthM: 5,
  cabinets: [{ rackId: 'R1', role: 'battery', xM: 3, yM: 2, widthM: 0.6, depthM: 0.8 }],
  ports: [
    { id: 'V1', wall: 'south', offsetM: 4, type: 'outlet' },
    { id: 'V2', wall: 'west', offsetM: 2.5, type: 'inlet' },
    { id: 'V3', wall: 'north', offsetM: 2, type: 'inlet' },
    { id: 'V4', wall: 'east', offsetM: 2.5, type: 'outlet' },
  ],
};
/** Producer extents before Sprint 3's vent growth: the room outline (the hatch stays inside it). */
const ROOM_EXTENTS: Rect = { x: 0, y: 0, w: 8000, h: 5000 };
/** Extents grown by hand over the four vent triangles: west base x −75, south apex y −150,
 *  east apex x 8150, north base y 5075 (VENT_TRIANGLE_RADIUS_MM 150, base at r/2 behind the port). */
const GROWN_EXTENTS: Rect = { x: -75, y: -150, w: 8225, h: 5225 };

const SHEET_X = 100;
const SHEET_Y = 100;

/** A copy of `view` placed at 1:`denom` with a hand-made viewport sized to its extents. */
function placed(view: DrawingView, denom: number, sheetX = SHEET_X, sheetY = SHEET_Y): DrawingView {
  const k = MM_PER_POINT * denom;
  const { w, h } = view.extentsMm;
  return { ...view, scaleDenominator: denom, viewport: { sheetX, sheetY, widthPt: w / k, heightPt: h / k } };
}

function dim(axis: DimLine['axis'], tier: number, lo: number, hi: number, along = 0): DimLine {
  return axis === 'horizontal'
    ? { axis, tier, from: { x: lo, y: along }, to: { x: hi, y: along }, valueMm: hi - lo }
    : { axis, tier, from: { x: along, y: lo }, to: { x: along, y: hi }, valueMm: hi - lo };
}

function squareView(dimLines: DimLine[], extentsMm: Rect = { x: 0, y: 0, w: 1000, h: 1000 }): DrawingView {
  return { id: 'sq', extentsMm, polylines: [], rects: [], hatches: [], dimLines, labels: [], symbols: [] };
}

/** A tier-2 vertical chain (the pre-806 margin case). */
const verticalDims = (): DimLine => dim('vertical', 2, 0, 1000);

const TIERS = [1, 2, 3];
const SQUARE_DIMS = [
  ...TIERS.map((t) => dim('horizontal', t, 0, 1000)),
  ...TIERS.map((t) => dim('vertical', t, 0, 1000)),
];

function probeView(extentsMm: Rect): DrawingView {
  return { ...projectRoomPlan(PROBE_ROOM).view, extentsMm };
}

describe('layoutViewDimensions — tier offsets from the extents', () => {
  const view = placed(squareView(SQUARE_DIMS), 10);
  const out = layoutViewDimensions(view);
  const t = makeViewTransform(view);

  it('should run horizontal tier t at sheetY + heightPt + tierOffsetPt(t) with endpoints at t(from).x / t(to).x', () => {
    for (const tier of TIERS) {
      const d = out.find((p) => p.axis === 'horizontal' && p.tier === tier)!;
      const vp = view.viewport!;
      expect(d.a.y).toBeCloseTo(vp.sheetY + vp.heightPt + tierOffsetPt(tier), 9);
      expect(d.b.y).toBeCloseTo(d.a.y, 9);
      expect(d.a.x).toBeCloseTo(t({ x: 0, y: 0 }).x, 9);
      expect(d.b.x).toBeCloseTo(t({ x: 1000, y: 0 }).x, 9);
    }
  });

  it('should run vertical tier t at sheetX − tierOffsetPt(t)', () => {
    for (const tier of TIERS) {
      const d = out.find((p) => p.axis === 'vertical' && p.tier === tier)!;
      expect(d.a.x).toBeCloseTo(view.viewport!.sheetX - tierOffsetPt(tier), 9);
      expect(d.b.x).toBeCloseTo(d.a.x, 9);
    }
  });

  it('should stack from the extents bottom edge, not from the DimLine y (bbox ruling)', () => {
    const v = placed(squareView([dim('horizontal', 1, 0, 1000, 0)], { x: 0, y: -150, w: 1000, h: 1150 }), 10);
    const tv = makeViewTransform(v);
    const [d] = layoutViewDimensions(v);
    const k = MM_PER_POINT * 10;
    expect(d.a.y).toBeCloseTo(tv({ x: 0, y: -150 }).y + tierOffsetPt(1), 9);
    expect(d.a.y - (tv({ x: 0, y: 0 }).y + tierOffsetPt(1))).toBeCloseTo(150 / k, 9);
  });

  it('should put a horizontal figure above its line, centred, and a vertical figure turned -90° left of its line', () => {
    const h = out.find((p) => p.axis === 'horizontal' && p.tier === 1)!;
    expect(h.rotateDeg).toBe(0);
    expect(h.figureBox.y + h.figureBox.h).toBeCloseTo(h.a.y - DIM_FIGURE_GAP_PT, 9);
    expect(h.figureBox.x + h.figureBox.w / 2).toBeCloseTo((h.a.x + h.b.x) / 2, 9);
    const v = out.find((p) => p.axis === 'vertical' && p.tier === 1)!;
    expect(v.rotateDeg).toBe(-90);
    expect(v.figureBox.x + v.figureBox.w).toBeLessThan(v.a.x);
    expect(v.figureBox.y + v.figureBox.h / 2).toBeCloseTo((v.a.y + v.b.y) / 2, 9);
  });

  it('should throw for a view without a viewport', () => {
    expect(() => layoutViewDimensions(squareView(SQUARE_DIMS))).toThrow(/no viewport/);
  });

  it('should seat every figure of the 1000 mm square inside its span at 1:10 (EBATT-760 case 11)', () => {
    expect(out.map((d) => d.seat)).toEqual(out.map(() => 'inside'));
  });
});

describe('EBATT-806 — the derived figure font and tier (A1)', () => {
  it('should derive the 2.5 mm capital-height font (OD-6)', () => {
    expect(DIM_FIGURE_FONT_PT).toBeCloseTo(9.86993617441274, 9);
    expect(DIM_FIGURE_HEIGHT_PT).toBe(DIM_FIGURE_FONT_PT);
    expect(DIM_FIGURE_CHAR_PT).toBeCloseTo(0.6 * DIM_FIGURE_FONT_PT, 12);
    expect(Math.abs(DIM_FIGURE_FONT_PT * 0.718 * 25.4 / 72 - 2.5)).toBeLessThanOrEqual(0.01);
  });

  it('should space tiers by gap + figure + overshoot + clear (A1)', () => {
    expect(DIM_TIER_PT).toBeCloseTo(
      DIM_FIGURE_GAP_PT + DIM_FIGURE_HEIGHT_PT + PDF_DIM_DRAFTING.overshoot + DIM_TIER_LINE_CLEAR_PT, 12,
    );
    expect(PDF_DIM_DRAFTING.overshoot).toBeGreaterThan(DIM_TICK_REACH_PT);
    // The pre-806 5 pt figure gives exactly 10 pt with the same formula.
    expect(DIM_FIGURE_GAP_PT + 5 + PDF_DIM_DRAFTING.overshoot + DIM_TIER_LINE_CLEAR_PT).toBe(10);
    for (const tier of TIERS) expect(tierOffsetPt(tier)).toBeCloseTo(DIM_BASE_GAP_PT + DIM_TIER_PT * tier, 9);
    expect(tierOffsetPt(2)).toBeCloseTo(8 + 14.86993617441274 * 2, 9);
  });

  it("should clear the inner tier's extension overshoot by the named clearance", () => {
    const v = placed(squareView(SQUARE_DIMS), 10);
    const horizontal = layoutViewDimensions(v).filter((p) => p.axis === 'horizontal');
    for (const d of horizontal) {
      const inner = horizontal.find((p) => p.tier === d.tier - 1);
      if (!inner) continue;
      expect(d.figureBox.y - (inner.a.y + PDF_DIM_DRAFTING.overshoot))
        .toBeGreaterThanOrEqual(DIM_TIER_LINE_CLEAR_PT - 1e-9);
      const innerLine: PtRect = {
        x: Math.min(inner.a.x, inner.b.x), y: inner.a.y, w: Math.abs(inner.b.x - inner.a.x), h: 0,
      };
      expect(overlaps(d.figureBox, innerLine)).toBe(false);
    }
    expect(viewDimViolations(v)).toEqual([]);
    expect(terminatorViolations(v)).toEqual([]);
    // Negative control: a tier derived without the overshoot term (gap + figure + clear) leaves only the clear
    // gap between the figure and the inner line, inside the inner tier's 3 pt extension overshoot.
    const withoutOvershoot = DIM_FIGURE_GAP_PT + DIM_FIGURE_HEIGHT_PT + DIM_TIER_LINE_CLEAR_PT;
    expect(withoutOvershoot - DIM_FIGURE_GAP_PT - DIM_FIGURE_HEIGHT_PT).toBeLessThan(PDF_DIM_DRAFTING.overshoot);
  });

  it('should agree on the pre-806 figure boxes (the two exports)', () => {
    const v = placed(squareView(SQUARE_DIMS), 10);
    expect(pre806Dims(v).map((d) => d.figureBox)).toEqual(pre806FigureBoxes(v));
    expect(pre806Dims(v).filter((d) => d.seat !== 'inside')).toHaveLength(0);
  });
});

describe('EBATT-806 — a raised figure pushes the outer tiers (A2)', () => {
  /** The live cabinet E-01 front: a raised tier-1 "31" (OD-3) and an accepted sheet at 9.87 pt. */
  const cleanRaised = (): DrawingView => {
    const v = projectCabinet(optimal).front;
    placeViews([v], drawableRect());
    return v;
  };
  /** The pre-P06 set-4 42U chain (per-slot 44/45 figures): the negative control EBATT-807 test 10 keeps. */
  const preP06Raised = (): DrawingView => {
    const v = revertP06View(projectEquipmentRack(SET4_RACK), SET4_RACK);
    placeViews([v], drawableRect());
    return v;
  };
  const cornerX = (v: DrawingView): number => makeViewTransform(v)({ x: v.extentsMm.x, y: v.extentsMm.y }).x;

  it('should move the tier-2 line one figure height further out than its base offset', () => {
    const v = cleanRaised();
    expect(v.scaleDenominator).toBe(5);
    const vertical = layoutViewDimensions(v).filter((d) => d.axis === 'vertical');
    expect(vertical.some((d) => d.tier === 1 && d.seat === 'raised')).toBe(true);
    const tier1 = vertical.find((d) => d.tier === 1)!;
    const tier2 = vertical.find((d) => d.tier === 2)!;
    expect(cornerX(v) - tier1.a.x).toBeCloseTo(tierOffsetPt(1), 6);
    expect(cornerX(v) - tier2.a.x).toBeCloseTo(tierOffsetPt(2) + DIM_FIGURE_HEIGHT_PT, 6);
    expect(terminatorViolations(v)).toEqual([]);
    expect(viewDimViolations(v)).toEqual([]);
  });

  it('should apply the same shift to the pre-P06 short-span chain', () => {
    // EBATT-808 Sprint 4: the full view height fits the set-4 body at 1:10 (1:20 on the 566.85 pt height).
    const v = preP06Raised();
    expect(v.scaleDenominator).toBe(10);
    const vertical = layoutViewDimensions(v).filter((d) => d.axis === 'vertical');
    expect(vertical.some((d) => d.tier === 1 && d.seat === 'raised')).toBe(true);
    const tier2 = vertical.find((d) => d.tier === 2)!;
    expect(cornerX(v) - tier2.a.x).toBeCloseTo(tierOffsetPt(2) + DIM_FIGURE_HEIGHT_PT, 6);
  });

  it('should keep the tier-2 offset unshifted when no figure is raised', () => {
    const v = placed(squareView(SQUARE_DIMS), 10);
    const tier2 = layoutViewDimensions(v).find((d) => d.axis === 'vertical' && d.tier === 2)!;
    expect(cornerX(v) - tier2.a.x).toBeCloseTo(tierOffsetPt(2), 9);
  });

  it('should place the pre-806 margin on a placeViewsPre806 clone', () => {
    const v = squareView([verticalDims()]);
    placeViewsPre806([v], drawableRect());
    expect(v.viewport?.sheetX).toBeCloseTo(drawableRect().x + 34.5, 9);
  });
});

describe('layoutViewDimensions — OD-3 seats on the live project room (EBATT-760)', () => {
  // A hand placement at 1:25, the owner's S-01 scale. The composed sheet also comes out at 1:25 with the test input
  // since EBATT-BUGFIX-2366 (1:50 before it, plan amendment A4); these assertions use the hand placement.
  const view = placed(projectRoomPlan(LIVE_ROOM).view, 25);
  const dims = layoutViewDimensions(view);
  const isHundred = (d: PaperDim): boolean => d.axis === 'vertical' && d.text === '100';
  const hundred = dims.find(isHundred) as PaperDim;
  /** The box a centred "100" would have: the span's midpoint ± half the figure along y (case 9). */
  const centredBox = (d: PaperDim): PtRect => {
    const mid = (d.a.y + d.b.y) / 2;
    return { x: d.figureBox.x, y: mid - d.figureBox.h / 2, w: d.figureBox.w, h: d.figureBox.h };
  };

  it('should pin the fixture to the issued S-01 figures (case 10)', () => {
    const figures = (axis: DimLine['axis']): number[] => projectRoomPlan(LIVE_ROOM).view.dimLines
      .filter((d) => d.axis === axis).map((d) => d.valueMm).sort((p, q) => p - q);
    expect(figures('horizontal')).toEqual([600, 600, 914, 1300, 1586, 5000]);
    expect(figures('vertical')).toEqual([100, 814, 3086, 4000]);
  });

  it('should seat the vertical "100" far, wholly above its 100 mm tick, on the centred figure\'s tier offset (case 8)', () => {
    expect(dims.filter(isHundred)).toHaveLength(1);
    expect(hundred.seat).toBe('far');
    expect(hundred.figureBox.y + hundred.figureBox.h).toBeLessThanOrEqual(Math.min(hundred.a.y, hundred.b.y) - DIM_TICK_REACH_PT);
    expect(hundred.figureAt.x).toBe(hundred.a.x - DIM_FIGURE_GAP_PT);
  });

  it('should keep every other figure inside, at its span\'s midpoint (case 8)', () => {
    const others = dims.filter((d) => !isHundred(d));
    expect(others).toHaveLength(view.dimLines.length - 1);
    for (const d of others) {
      expect(d.seat, `${d.axis} "${d.text}"`).toBe('inside');
      if (d.axis === 'horizontal') expect(d.figureAt.x).toBe((d.a.x + d.b.x) / 2);
      else expect(d.figureAt.y).toBe((d.a.y + d.b.y) / 2);
    }
  });

  it('should overlap the tick at either end of the 100 mm span with a centred "100" (case 9, negative control)', () => {
    const box = centredBox(hundred);
    const tickBoxAt = (y: number): PtRect | undefined => paperDimTerminators(view).ticks
      .filter((s) => s.a.x > s.b.x && Math.abs((s.a.y + s.b.y) / 2 - y) < 1e-9)
      .map((s): PtRect => ({ x: Math.min(s.a.x, s.b.x), y: Math.min(s.a.y, s.b.y), w: Math.abs(s.b.x - s.a.x), h: Math.abs(s.b.y - s.a.y) }))
      .find((r) => Math.abs(r.x + r.w / 2 - hundred.a.x) < 1e-9);
    for (const end of [hundred.a.y, hundred.b.y]) {
      const tick = tickBoxAt(end);
      expect(tick, `tick at y ${end}`).toBeDefined();
      expect(overlaps(box, tick as PtRect)).toBe(true);
    }
  });
});

describe('dimensionMarginsPt / dimensionOverhangMm', () => {
  it('should give zero margins when there are no dimension lines', () => {
    expect(dimensionMarginsPt([])).toEqual({ leftPt: 0, bottomPt: 0 });
  });

  it('should give bottomPt 49.1098 for horizontal tiers up to 2 and leftPt 63.9797 for vertical tiers up to 3', () => {
    const lines = [dim('horizontal', 1, 0, 10), dim('horizontal', 2, 0, 10), ...TIERS.map((t) => dim('vertical', t, 0, 10))];
    const m = dimensionMarginsPt(lines);
    expect(m.bottomPt).toBeCloseTo(49.109808523238215, 9);
    expect(m.leftPt).toBeCloseTo(63.97974469765096, 9);
  });

  it('should keep the pre-806 margins on a forced pre-806 input (the moved literals are kept)', () => {
    const lines = [dim('horizontal', 1, 0, 10), dim('horizontal', 2, 0, 10), ...TIERS.map((t) => dim('vertical', t, 0, 10))];
    const m = dimensionMarginsPtPre806(lines);
    expect(m.bottomPt).toBeCloseTo(34.5, 9);
    expect(m.leftPt).toBeCloseTo(44.5, 9);
    expect(dimensionMarginsPtPre806([dim('vertical', 1, 0, 10), dim('vertical', 2, 0, 10)]).leftPt).toBeCloseTo(34.5, 9);
    expect(dimensionMarginsPtPre806([dim('vertical', 1, 0, 10)]).leftPt).toBeCloseTo(24.5, 9);
  });

  it('should report the 66 mm overhang of vertical dims ticking to 666 in a 600 mm-high view', () => {
    const v = squareView([dim('vertical', 1, 0, 666)], { x: 0, y: 0, w: 600, h: 600 });
    expect(dimensionOverhangMm(v)).toEqual({ topMm: 66, rightMm: 0 });
  });

  it('should report no overhang for the probe room plan, on its producer and its grown extents', () => {
    expect(dimensionOverhangMm(projectRoomPlan(PROBE_ROOM).view)).toEqual({ topMm: 0, rightMm: 0 });
    expect(dimensionOverhangMm(probeView(GROWN_EXTENTS))).toEqual({ topMm: 0, rightMm: 0 });
  });
});

describe('paper acceptance — probe room', () => {
  it('should hold every vent triangle vertex inside the hand-grown extents', () => {
    const { x, y, w, h } = GROWN_EXTENTS;
    const vents = probeView(GROWN_EXTENTS).symbols.filter((s) => s.kind === 'inlet' || s.kind === 'outlet');
    expect(vents).toHaveLength(4);
    for (const p of vents.flatMap((s) => ventTriangleMm(s))) {
      expect(p.x).toBeGreaterThanOrEqual(x);
      expect(p.x).toBeLessThanOrEqual(x + w);
      expect(p.y).toBeGreaterThanOrEqual(y);
      expect(p.y).toBeLessThanOrEqual(y + h);
    }
  });

  it.each([50, 20])('should report no dimension violation on the grown extents at 1:%i', (denom) => {
    expect(viewDimViolations(placed(probeView(GROWN_EXTENTS), denom))).toEqual([]);
  });

  // Negative control. At 1:50 (k = 17.64 mm/pt) the south outlet's apex is 150 / k = 8.5 pt below the wall,
  // short of the tier-1 figure box, so nothing touches there. At 1:10 (k = 3.528) the apex is 42.52 pt below
  // the wall and crosses the tier-1 line at tierOffsetPt(1) = 22.87 pt (the 3000→8000 span covers x = 4000);
  // the 1:20 apex (21.26 pt) no longer reaches the grown tier line.
  it('should name the south outlet triangle when the extents stop at the room outline (1:10)', () => {
    const violations = viewDimViolations(placed(probeView(ROOM_EXTENTS), 10));
    expect(violations.length).toBeGreaterThan(0);
    expect(violations.some((v) => v.includes('vent outlet triangle at (4000, 0)'))).toBe(true);
  });
});

describe('df1-paper-acceptance sheet zones', () => {
  const sheetOf = (views: DrawingView[], notes: string[] = []): DrawingSheet => ({
    sheetNo: 'S-01',
    title: 'Test',
    scaleDenominator: 10,
    views,
    titleBlock: {
      projectName: 'P', projectCode: null, drawingTitle: 'T', docNumber: null, revisionLetter: 'A',
      scaleNotation: '1:10 @ A3', sheetIndex: 1, sheetCount: 1, issueDate: '2026-11-20', drawnBy: null,
    },
    notes,
    revisions: [],
  });
  const dims = [dim('horizontal', 1, 0, 1000), dim('vertical', 1, 0, 1000)];
  const sheetY = FRAME_INSET_PT + VIEW_PAD_PT + 10;

  it('should give the title block at the column foot and the column on every sheet, rows or none', () => {
    const v = placed(squareView(dims), 10, FRAME_INSET_PT + 30, sheetY);
    const zones = sheetZonesPt(sheetOf([v]));
    expect(zones.titleBlock).toEqual({
      x: SCHEDULE_COLUMN_LEFT_PT, y: TITLE_BLOCK_TOP_PT, w: SCHEDULE_COLUMN_WIDTH_PT, h: TITLE_BLOCK_HEIGHT_PT,
    });
    expect(zones.column).toEqual({
      x: SCHEDULE_COLUMN_LEFT_PT, y: SCHEDULE_COLUMN_TOP_PT, w: SCHEDULE_COLUMN_WIDTH_PT, h: SCHEDULE_COLUMN_HEIGHT_PT,
    });
    expect(zones.titleBlock.y + zones.titleBlock.h).toBeCloseTo(A3_HEIGHT_PT - FRAME_INSET_PT, 9);
  });

  it('should report no violation for a view placed clear of the frame with its dimension margin', () => {
    // The tier-1 vertical figure box starts 34.24 pt left of sheetX (line offset 22.87 + gap 1.5 + height 9.87).
    expect(sheetViolations(sheetOf([placed(squareView(dims), 10, FRAME_INSET_PT + VIEW_PAD_PT + 40, sheetY)]))).toEqual([]);
  });

  it('should report a view pad violation for content inside the frame but within 5 mm of it', () => {
    // The figure box starts at FRAME_INSET_PT + 6.63: inside the frame, inside the pad.
    const v = placed(squareView(dims), 10, FRAME_INSET_PT + 36, FRAME_INSET_PT + 10);
    const violations = sheetViolations(sheetOf([v]));
    expect(violations).toContain('sq: dim vertical t1 "1000" figure inside the view pad');
    expect(violations.filter((m) => /outside the frame/.test(m))).toEqual([]);
  });

  it('should pad the zone VIEW_PAD_PT inside the frame and always end one gutter left of the column', () => {
    const v = placed(squareView(dims), 10, FRAME_INSET_PT + VIEW_PAD_PT + 30, sheetY);
    for (const padded of [sheetZonesPt(sheetOf([v], ['note'])).padded, sheetZonesPt(sheetOf([v])).padded]) {
      expect(padded.x).toBe(FRAME_INSET_PT + VIEW_PAD_PT);
      expect(padded.y).toBe(FRAME_INSET_PT + VIEW_PAD_PT);
      expect(padded.x + padded.w).toBeCloseTo(SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT, 9);
    }
  });

  it('should report a frame violation when the vertical dims of a view at the frame line fall outside it', () => {
    const violations = sheetViolations(sheetOf([placed(squareView(dims), 10, FRAME_INSET_PT, sheetY)]));
    expect(violations).toContain('sq: dim vertical t1 "1000" line outside the frame');
  });
});
