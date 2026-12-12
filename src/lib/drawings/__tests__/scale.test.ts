import { describe, it, expect } from "vitest";
import { fitToSheet, makeViewTransform, MM_PER_POINT } from "../scale";
import type { DrawingView } from "../sheet-model";

const viewport = { widthPt: 700, heightPt: 500 };

function makeView(overrides: Partial<DrawingView> = {}): DrawingView {
  return {
    id: "front",
    extentsMm: { x: 100, y: 50, w: 800, h: 600 },
    viewport: { sheetX: 40, sheetY: 60, widthPt: 300, heightPt: 220 },
    scaleDenominator: 10,
    polylines: [],
    rects: [],
    hatches: [],
    dimLines: [],
    labels: [],
    symbols: [],
    ...overrides,
  };
}

describe("fitToSheet", () => {
  it("selects 1:5 (largest drawing fitting with >=10% margin) for a small extent", () => {
    const fit = fitToSheet({ widthMm: 600, heightMm: 400 }, viewport);
    expect(fit.scaleDenominator).toBe(5);
    expect(fit.overflow).toBe(false);
    expect(fit.widthPt).toBeCloseTo((600 * 72) / (25.4 * 5), 6);
    expect(fit.heightPt).toBeCloseTo((400 * 72) / (25.4 * 5), 6);
  });

  it("steps the denominator up until a large extent fits (1:40)", () => {
    const fit = fitToSheet({ widthMm: 8000, heightMm: 6000 }, viewport);
    expect(fit.scaleDenominator).toBe(40);
    expect(fit.overflow).toBe(false);
    expect(fit.widthPt).toBeLessThanOrEqual(viewport.widthPt * 0.9);
    expect(fit.heightPt).toBeLessThanOrEqual(viewport.heightPt * 0.9);
  });

  it("steps past 1:40 to 1:50 when the extent overflows at 1:40", () => {
    // 10000 mm is 708.7 pt at 1:40, against 630 pt usable; 567.0 pt at 1:50 (EBATT-BUGFIX-2370).
    const fit = fitToSheet({ widthMm: 10000, heightMm: 7000 }, viewport);
    expect(fit.scaleDenominator).toBe(50);
    expect(fit.overflow).toBe(false);
    expect(fit.widthPt).toBeLessThanOrEqual(viewport.widthPt * 0.9);
    expect(fit.heightPt).toBeLessThanOrEqual(viewport.heightPt * 0.9);
  });

  it("fits with the scale list it is given and clamps to that list's last entry", () => {
    // The pre-1:40 list the revert fixtures rely on (EBATT-BUGFIX-2370).
    expect(fitToSheet({ widthMm: 8000, heightMm: 6000 }, viewport, 0.1, [5, 10, 20, 25, 50, 100]).scaleDenominator).toBe(50);
    const clamped = fitToSheet({ widthMm: 30000, heightMm: 4000 }, viewport, 0.1, [5, 10, 20]);
    expect(clamped.scaleDenominator).toBe(20);
    expect(clamped.overflow).toBe(true);
  });

  it("clamps to 1:100 with overflow=true when nothing fits", () => {
    const fit = fitToSheet({ widthMm: 30000, heightMm: 4000 }, viewport);
    expect(fit.scaleDenominator).toBe(100);
    expect(fit.overflow).toBe(true);
    expect(fit.widthPt).toBeCloseTo((30000 * 72) / (25.4 * 100), 6);
  });
});

describe("makeViewTransform", () => {
  it("y-flips: model bbox top-left maps to (viewport.sheetX, viewport.sheetY); bbox-top points get smaller sheet-y than bbox-bottom points", () => {
    const view = makeView();
    const tx = makeViewTransform(view);
    const k = MM_PER_POINT * 10;

    // model bbox top-left corner (x, y + h) -> viewport origin
    const topLeft = tx({ x: 100, y: 650 });
    expect(topLeft.x).toBeCloseTo(40, 9);
    expect(topLeft.y).toBeCloseTo(60, 9);

    // x of the bbox-origin column maps to viewport.sheetX regardless of y
    const bottomLeft = tx({ x: 100, y: 50 });
    expect(bottomLeft.x).toBeCloseTo(40, 9);
    expect(bottomLeft.y).toBeCloseTo(60 + 600 / k, 9);

    // y-flip: model top has smaller sheet-y than model bottom
    expect(topLeft.y).toBeLessThan(bottomLeft.y);

    // interior point: linear in both axes
    const mid = tx({ x: 500, y: 350 });
    expect(mid.x).toBeCloseTo(40 + 400 / k, 9);
    expect(mid.y).toBeCloseTo(60 + 300 / k, 9);
  });

  it("throws when viewport or scaleDenominator is unset (run fitToSheet first)", () => {
    expect(() => makeViewTransform(makeView({ viewport: undefined }))).toThrow(
      /viewport/,
    );
    expect(() =>
      makeViewTransform(makeView({ scaleDenominator: undefined })),
    ).toThrow(/fitToSheet/);
  });
});
