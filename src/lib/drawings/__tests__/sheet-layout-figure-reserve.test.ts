// EBATT-780 Sprint 2: `placeViews` reserves a dimension figure seated outside its span (OD-3) so it stays inside
// the 5 mm view pad. The frozen `placeViewsPreEbatt780` is today's placement, a negative control; it uses the live
// helpers deliberately — both placements share them, so a later change to
// `fitToSheet`/`dimensionMarginsPt`/`dimensionOverhangMm` moves both.
import { describe, it, expect } from "vitest";
import { GUTTER_PT, placeViews, VIEW_FIT_RESERVE } from "../sheet-layout";
import { preP05DrawableRect } from "./fixtures/e808-title-block-revert";
import {
  dimensionMarginsPt,
  dimensionOverhangMm,
  layoutViewDimensions,
} from "../dimension-layout";
import { DIM_TICK_REACH_PT } from "../dimension-terminators";
import { fitToSheet } from "../scale";
import { projectRoomPlan } from "../project-room-plan";
import { sheetViolations } from "./fixtures/df1-paper-acceptance";
import type { DimLine, DrawingSheet, DrawingView } from "../sheet-model";

const DRAWABLE = preP05DrawableRect(false);

/** The §S2.2.6 reproduction view: a 6 × 6 m room with one enclosed unit 100 mm off the north wall. Its vertical
 *  `100` figure is seated past its far tick (OD-3), 9.5 pt above the extents' top. */
function gaPlan(): DrawingView {
  return projectRoomPlan({
    roomLengthM: 6,
    roomWidthM: 6,
    cabinets: [
      {
        rackId: "C1",
        role: "battery",
        xM: 2,
        yM: 0.1,
        widthM: 0.8,
        depthM: 0.6,
        enclosedFront: { facing: "+y", depthM: 0.6 },
      },
    ],
    ports: [],
  }).view;
}

function squareView(id: string, dimLines: DimLine[], size: number): DrawingView {
  return {
    id,
    extentsMm: { x: 0, y: 0, w: size, h: size },
    polylines: [],
    rects: [],
    hatches: [],
    dimLines,
    labels: [],
    symbols: [],
  };
}

function sheetOf(views: DrawingView[]): DrawingSheet {
  return {
    sheetNo: "S-01",
    title: "Test",
    scaleDenominator: 10,
    views,
    titleBlock: {
      projectName: "P",
      projectCode: null,
      drawingTitle: "T",
      docNumber: null,
      revisionLetter: "A",
      scaleNotation: "1:10 @ A3",
      sheetIndex: 1,
      sheetCount: 1,
      issueDate: "2026-11-20",
      drawnBy: null,
    },
    notes: [],
    revisions: [],
  };
}

/** Today's `placeViews`, copied verbatim from `src/lib/drawings/sheet-layout.ts:82-109` at `0ec8ecd66`. */
function placeViewsPreEbatt780(views: DrawingView[], drawable: { x: number; y: number; widthPt: number; heightPt: number }) {
  const n = views.length;
  const columnWidthPt = n > 0 ? (drawable.widthPt - GUTTER_PT * (n - 1)) / n : drawable.widthPt;
  let x = drawable.x;
  let anyOverflow = false;
  const denominators: number[] = [];
  for (const v of views) {
    const margin = dimensionMarginsPt(v.dimLines);
    const over = dimensionOverhangMm(v);
    const tickPt = v.dimLines.some((d) => d.axis === "vertical") ? DIM_TICK_REACH_PT : 0;
    const fit = fitToSheet(
      { widthMm: v.extentsMm.w + over.rightMm, heightMm: v.extentsMm.h + over.topMm },
      { widthPt: columnWidthPt - margin.leftPt, heightPt: drawable.heightPt - margin.bottomPt - tickPt },
      VIEW_FIT_RESERVE,
    );
    const pt = (mm: number): number => (mm * 72) / (25.4 * fit.scaleDenominator);
    const sheetX = x + margin.leftPt;
    v.viewport = {
      sheetX,
      sheetY: drawable.y + tickPt + pt(over.topMm),
      widthPt: pt(v.extentsMm.w),
      heightPt: pt(v.extentsMm.h),
    };
    v.scaleDenominator = fit.scaleDenominator;
    anyOverflow = anyOverflow || fit.overflow;
    denominators.push(fit.scaleDenominator);
    x = sheetX + fit.widthPt + GUTTER_PT;
  }
  return { anyOverflow, denominators };
}

function figureOf(view: DrawingView, text: string) {
  const d = layoutViewDimensions(view).find((p) => p.text === text);
  if (!d) throw new Error(`no "${text}" figure in view ${view.id}`);
  return d;
}

describe("placeViews figure reservation (EBATT-780)", () => {
  it("should place today's enclosed-room view with its 100 figure inside the view pad (negative control)", () => {
    const v = gaPlan();
    placeViewsPreEbatt780([v], DRAWABLE);
    const fig = figureOf(v, "100");
    expect(v.scaleDenominator).toBe(40);
    expect(v.viewport?.sheetY).toBeCloseTo(44.9946, 3);
    expect(fig.figureBox.y).toBeCloseTo(24.2538, 3);
    expect(fig.seat).toBe("far");
    // The 9.87 pt figure is one height taller, so on the unreserved placement it now also crosses the frame line.
    expect(sheetViolations(sheetOf([v]))).toEqual([
      'ga-plan: dim vertical t1 "100" figure outside the frame',
      'ga-plan: dim vertical t1 "100" figure inside the view pad',
    ]);
  });

  it("should reserve the seated figure below the padded drawable and clear the violation", () => {
    const v = gaPlan();
    placeViews([v], DRAWABLE);
    const fig = figureOf(v, "100");
    expect(v.scaleDenominator).toBe(40);
    expect(v.viewport?.sheetY).toBeCloseTo(63.2604, 3);
    expect(fig.figureBox.y).toBeCloseTo(42.5197, 3);
    expect(fig.figureBox.y).toBeCloseTo(DRAWABLE.y, 3);
    expect(fig.seat).toBe("far");
    expect(sheetViolations(sheetOf([v]))).toEqual([]);
  });

  it("should place a view whose figures already fit exactly as today", () => {
    const dimLines: DimLine[] = [
      { axis: "vertical", tier: 1, from: { x: 0, y: 0 }, to: { x: 0, y: 1000 }, valueMm: 1000 },
    ];
    const before = squareView("sq", dimLines, 1000);
    const after = squareView("sq", dimLines, 1000);
    placeViewsPreEbatt780([before], DRAWABLE);
    placeViews([after], DRAWABLE);
    expect(after.viewport).toEqual(before.viewport);
    expect(after.viewport?.sheetX).toBeCloseTo(76.7596, 3);
    expect(after.viewport?.sheetY).toBeCloseTo(44.9946, 3);
    expect(after.viewport?.widthPt).toBeCloseTo(283.4646, 3);
    expect(after.viewport?.heightPt).toBeCloseTo(283.4646, 3);
    expect(after.scaleDenominator).toBe(10);
  });

  it("should terminate at the pass bound for a view whose figures cannot fit", () => {
    const dimLines: DimLine[] = [
      { axis: "vertical", tier: 1, from: { x: 4700, y: 4700 }, to: { x: 4700, y: 4800 }, valueMm: 100 },
      { axis: "horizontal", tier: 1, from: { x: 4700, y: 4700 }, to: { x: 4800, y: 4700 }, valueMm: 100 },
    ];
    const v = squareView("big", dimLines, 4800);
    const result = placeViews([v], { ...preP05DrawableRect(false), widthPt: 40, heightPt: 60 });
    expect(result).toEqual({ denominators: [100], anyOverflow: true });
    expect(v.viewport).toBeDefined();
  });

  it("should place identical views identically", () => {
    const a = gaPlan();
    const b = structuredClone(a);
    const resultA = placeViews([a], DRAWABLE);
    const resultB = placeViews([b], DRAWABLE);
    expect(a.viewport).toEqual(b.viewport);
    expect(a.scaleDenominator).toBe(b.scaleDenominator);
    expect(resultA).toEqual(resultB);
  });
});
