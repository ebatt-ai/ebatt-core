import { describe, it, expect } from "vitest";
import {
  A3_HEIGHT_PT,
  A3_WIDTH_PT,
  FRAME_INSET_PT,
  GUTTER_PT,
  SCHEDULE_COLUMN_HEIGHT_PT,
  SCHEDULE_COLUMN_INSET_PT,
  SCHEDULE_COLUMN_LEFT_PT,
  SCHEDULE_COLUMN_TOP_PT,
  SCHEDULE_COLUMN_WIDTH_PT,
  TITLE_BLOCK_CONTENT_HEIGHT_PT,
  TITLE_BLOCK_HEIGHT_PT,
  TITLE_BLOCK_TOP_PT,
  VIEW_FIT_RESERVE,
  VIEW_PAD_PT,
  drawableRect,
  placeViews,
} from "../sheet-layout";
import { dimensionMarginsPt, paperDimTerminators } from "../dimension-layout";
import { DIM_TICK_REACH_PT } from "../dimension-terminators";
import { fitToSheet } from "../scale";
import type { DimLine, DrawingView } from "../sheet-model";
import { placeViewsPre806 } from "./fixtures/e806-figure-size-revert";

const DRAWABLE = drawableRect();

const squareView = (id: string, dimLines: DimLine[] = [], size = 1000): DrawingView => ({
  id,
  extentsMm: { x: 0, y: 0, w: size, h: size },
  polylines: [],
  rects: [],
  hatches: [],
  dimLines,
  labels: [],
  symbols: [],
});

/** A vertical dimension line at x = 0 from `lo` to `hi` (model mm) on `tier`. */
const vertical = (tier: number, lo: number, hi: number): DimLine =>
  ({ axis: "vertical", tier, from: { x: 0, y: lo }, to: { x: 0, y: hi }, valueMm: hi - lo });
/** A horizontal dimension line at y = 0 from `lo` to `hi` (model mm) on `tier`. */
const horizontal = (tier: number, lo: number, hi: number): DimLine =>
  ({ axis: "horizontal", tier, from: { x: lo, y: 0 }, to: { x: hi, y: 0 }, valueMm: hi - lo });
/** Left margin (pt) of a view whose highest vertical tier is 2: 8 + 2 × 14.869936 + 1.5 + 9.869936
 *  (EBATT-806 A1; the pre-806 value was 34.5, kept on the placeViewsPre806 case below). */
const TIER_2_MARGIN_PT = 49.109808523238215;

describe("sheet-layout", () => {
  it("should inset the frame 10 mm and the drawable a further 5 mm", () => {
    expect(FRAME_INSET_PT).toBeCloseTo(28.3465, 3);
    expect(DRAWABLE.x).toBe(FRAME_INSET_PT + VIEW_PAD_PT);
    expect(DRAWABLE.y).toBe(FRAME_INSET_PT + VIEW_PAD_PT);
  });

  it("should pad views 5 mm, the same float value as the gutter", () => {
    expect(VIEW_PAD_PT).toBeCloseTo(14.1732, 3);
    expect(VIEW_PAD_PT).toBe(GUTTER_PT);
  });

  it("should derive the schedules column left edge from the constants", () => {
    expect(A3_WIDTH_PT).toBeCloseTo(1190.55, 1);
    expect(A3_HEIGHT_PT).toBeCloseTo(841.89, 1);
    expect(SCHEDULE_COLUMN_LEFT_PT).toBe(
      A3_WIDTH_PT - FRAME_INSET_PT - SCHEDULE_COLUMN_INSET_PT - SCHEDULE_COLUMN_WIDTH_PT,
    );
    expect(SCHEDULE_COLUMN_LEFT_PT).toBeCloseTo(926.2, 1);
  });

  it("should place views in the column-limited rect with the full view height (A1, EBATT-808 Sprint 4)", () => {
    // EBATT-808 Sprint 4: the always-column rect and the full height between the frame pads, the old strip gone.
    // 869.5118 × 756.8504 pt.
    expect(DRAWABLE.x).toBeCloseTo(42.5197, 4);
    expect(DRAWABLE.y).toBeCloseTo(42.5197, 4);
    expect(DRAWABLE.widthPt).toBeCloseTo(869.5118, 4);
    expect(DRAWABLE.heightPt).toBeCloseTo(756.8504, 4);
    expect(DRAWABLE.x).toBe(FRAME_INSET_PT + VIEW_PAD_PT);
    expect(DRAWABLE.y).toBe(FRAME_INSET_PT + VIEW_PAD_PT);
    // Beside the column the one-gutter clearance is the pad, not doubled (EBATT-753).
    expect(DRAWABLE.x + DRAWABLE.widthPt).toBeCloseTo(SCHEDULE_COLUMN_LEFT_PT - GUTTER_PT, 9);
    // The bottom is the frame's bottom pad: A3 − FRAME − PAD (A1).
    const bottomPad = A3_HEIGHT_PT - FRAME_INSET_PT - VIEW_PAD_PT;
    expect(DRAWABLE.y + DRAWABLE.heightPt).toBeCloseTo(bottomPad, 9);
  });

  it("should reserve the measured title block below the schedules column on every sheet", () => {
    // The constant is the worst composed content (the SLD continuation's two-line title, 348.2 pt) plus 2.8 pt;
    // a one-line title measures 337.2 pt, so the block is 14 pt taller than an ordinary sheet needs (EBATT-808
    // review 2026-11-24, finding 1). The column still holds an ordinary fixture's 421.6 pt schedules page.
    expect(TITLE_BLOCK_CONTENT_HEIGHT_PT).toBe(348.2);
    expect(TITLE_BLOCK_HEIGHT_PT).toBe(351);
    expect(SCHEDULE_COLUMN_TOP_PT).toBeCloseTo(34.3465, 4);
    expect(TITLE_BLOCK_TOP_PT).toBeCloseTo(462.5433, 4);
    expect(SCHEDULE_COLUMN_HEIGHT_PT).toBeCloseTo(428.1969, 4);
    // The block's foot sits on the frame line and the column fills the space above it.
    expect(TITLE_BLOCK_TOP_PT - SCHEDULE_COLUMN_TOP_PT).toBeCloseTo(SCHEDULE_COLUMN_HEIGHT_PT, 9);
    expect(SCHEDULE_COLUMN_TOP_PT + SCHEDULE_COLUMN_HEIGHT_PT + TITLE_BLOCK_HEIGHT_PT)
      .toBeCloseTo(A3_HEIGHT_PT - FRAME_INSET_PT, 9);
    expect(TITLE_BLOCK_HEIGHT_PT - TITLE_BLOCK_CONTENT_HEIGHT_PT).toBeLessThanOrEqual(8);
  });

  it("should pack two views left to right one gutter apart at one scale", () => {
    const [v1, v2] = [squareView("a"), squareView("b")];
    const result = placeViews([v1, v2], DRAWABLE);

    // Column (1105.51 − 14.17) / 2 = 545.67 pt, all of it usable (VIEW_FIT_RESERVE = 0) but < 566.9 pt
    // (1000 mm at 1:5), so both views fit at 1:10 = 283.5 pt.
    expect(result).toEqual({ anyOverflow: false, denominators: [10, 10] });
    expect(v1.viewport).toBeDefined();
    expect(v2.viewport).toBeDefined();
    if (!v1.viewport || !v2.viewport) return;
    expect(v1.viewport.sheetX).toBe(DRAWABLE.x);
    expect(v1.viewport.sheetY).toBe(DRAWABLE.y);
    expect(v1.viewport.widthPt).toBeCloseTo(283.46, 2);
    expect(v2.viewport.sheetX).toBeCloseTo(v1.viewport.sheetX + v1.viewport.widthPt + GUTTER_PT, 9);
    expect(v1.scaleDenominator).toBe(10);
    // The distribution hash serialises the viewport uncanonicalised, so its key order is load-bearing.
    expect(Object.keys(v1.viewport)).toEqual(["sheetX", "sheetY", "widthPt", "heightPt"]);
  });

  it("should place a view right of its tier-2 vertical dimension margin", () => {
    const v = squareView("a", [vertical(1, 0, 500), vertical(2, 0, 1000)]);
    placeViews([v], DRAWABLE);
    expect(v.viewport?.sheetX).toBeCloseTo(DRAWABLE.x + TIER_2_MARGIN_PT, 9);
  });

  it("should keep the pre-806 34.5 pt tier-2 margin on a placeViewsPre806 placement", () => {
    const v = squareView("a", [vertical(1, 0, 500), vertical(2, 0, 1000)]);
    placeViewsPre806([v], DRAWABLE);
    expect(v.viewport?.sheetX).toBeCloseTo(DRAWABLE.x + 34.5, 9);
  });

  it("should reserve no margin for a view with no dimension lines", () => {
    const v = squareView("a");
    placeViews([v], DRAWABLE);
    expect(v.viewport?.sheetX).toBe(DRAWABLE.x);
    expect(v.viewport?.sheetY).toBe(DRAWABLE.y);
  });

  it("should place a view below its 66 mm top overhang at 1:5 and the top tick's reach", () => {
    // The optimal cabinet's front view ticks to 666 mm over its 600 mm extents. EBATT-752: its top 45° tick
    // reaches DIM_TICK_REACH_PT (2.475 pt) above the chain's end, so the view drops by that much too.
    const v = squareView("front", [vertical(1, 0, 666)], 600);
    const result = placeViews([v], DRAWABLE);
    expect(result.denominators).toEqual([5]);
    expect(v.viewport?.sheetY).toBeCloseTo(DRAWABLE.y + DIM_TICK_REACH_PT + (66 * 72) / (25.4 * 5), 9);
    expect(v.viewport?.sheetY).toBeCloseTo(DRAWABLE.y + 39.89, 2);
  });

  it("should reserve no tick reach for a view with only horizontal dimensions", () => {
    const v = squareView("h", [horizontal(1, 0, 1000)]);
    placeViews([v], DRAWABLE);
    expect(v.viewport?.sheetY).toBe(DRAWABLE.y);
  });

  it("should fit a view with vertical dimensions to the drawable height less its tick reach, with no blanket reserve", () => {
    const v = squareView("front", [vertical(1, 0, 666)], 600);
    placeViews([v], DRAWABLE);
    // One view: the column is the whole drawable width; no horizontal dimension, so no bottom margin.
    const fit = fitToSheet(
      { widthMm: 600, heightMm: 666 },
      {
        widthPt: DRAWABLE.widthPt - dimensionMarginsPt(v.dimLines).leftPt,
        heightPt: DRAWABLE.heightPt - DIM_TICK_REACH_PT,
      },
      VIEW_FIT_RESERVE,
    );
    expect(VIEW_FIT_RESERVE).toBe(0);
    expect(v.scaleDenominator).toBe(fit.scaleDenominator);
  });

  it("should fit a 4800 mm square at 1:20 with the full view height (EBATT-808 Sprint 4)", () => {
    // 4800 mm is 680.31 pt at 1:20 and 1360.63 pt at 1:10, against the 756.85 pt full drawable height (A1); at
    // this height the 10 % default reserve also fits 1:20 (0.9 × 756.85 = 681.17 pt), unlike the old 566.85 pt.
    const box = { widthPt: DRAWABLE.widthPt, heightPt: DRAWABLE.heightPt };
    expect(fitToSheet({ widthMm: 4800, heightMm: 4800 }, box).scaleDenominator).toBe(20); // main's default reserve
    const result = placeViews([squareView("big", [], 4800)], DRAWABLE);
    expect(result).toEqual({ anyOverflow: false, denominators: [20] });
  });

  it("should place a 5500 mm square at 1:25, too tall for 1:20 (EBATT-808 Sprint 4)", () => {
    // 623.62 pt at 1:25 and 779.53 pt at 1:20, against the 756.85 pt full drawable height. No vertical dimensions,
    // so no tick reach.
    const result = placeViews([squareView("mid", [], 5500)], DRAWABLE);
    expect(result).toEqual({ anyOverflow: false, denominators: [25] });
  });

  it("should drop fitToSheet's 10 % reserve on a square between the default and the full height (A6)", () => {
    // EBATT-808 A6: at the full 756.8504 pt height the 4800 mm square fits 1:20 with and without the reserve, so
    // it no longer discriminates; 5200 mm is 737.0079 pt at 1:20, between 0.9 × 756.8504 = 681.1654 and 756.8504.
    // Measured on the built tree (HEAD 350bd8979): the default 0.1 reserve rejects 1:20 and returns 1:25;
    // placeViews (VIEW_FIT_RESERVE = 0) fits it and returns [20].
    const box = { widthPt: DRAWABLE.widthPt, heightPt: DRAWABLE.heightPt };
    expect(fitToSheet({ widthMm: 5200, heightMm: 5200 }, box).scaleDenominator).toBe(25);
    const result = placeViews([squareView("reserve", [], 5200)], DRAWABLE);
    expect(result).toEqual({ anyOverflow: false, denominators: [20] });
  });

  it("should keep a vertical-chain view's top tick inside the padded drawable at zero fit slack (EBATT-752, EBATT-BUGFIX-2366)", () => {
    // The largest whole-mm square that fits at 1:25 in the drawable height less the tick reach (4977 mm, ≈ 0.05 pt
    // slack): the tick reach is the only clearance left above the view.
    const size = Math.floor(((DRAWABLE.heightPt - DIM_TICK_REACH_PT) * 25.4 * 25) / 72);
    const v = squareView("tight", [vertical(1, 0, size)], size);
    placeViews([v], DRAWABLE);
    expect(v.scaleDenominator).toBe(25);
    if (!v.viewport) throw new Error("view not placed");
    const tickYs = paperDimTerminators(v).ticks.flatMap((t) => [t.a.y, t.b.y]);
    expect(tickYs.length).toBeGreaterThan(0);
    expect(Math.min(...tickYs)).toBeGreaterThanOrEqual(DRAWABLE.y - 1e-9);
    expect(v.viewport.sheetY + v.viewport.heightPt).toBeLessThanOrEqual(DRAWABLE.y + DRAWABLE.heightPt + 1e-9);
  });

  it("should keep a full gutter between a packed view and the next view's left margin", () => {
    const front = squareView("front", [vertical(2, 0, 666)], 600);
    const side = squareView("side", [vertical(2, 0, 666)], 400);
    placeViews([front, side], DRAWABLE);
    if (!front.viewport || !side.viewport) throw new Error("views not placed");
    expect(side.viewport.sheetX - TIER_2_MARGIN_PT)
      .toBeGreaterThanOrEqual(front.viewport.sheetX + front.viewport.widthPt + GUTTER_PT - 1e-9);
  });
});
