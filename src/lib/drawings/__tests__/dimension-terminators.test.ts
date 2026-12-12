// EBATT-752 Sprint 1: the shared terminator function (spec §5 cases 1-7). Every expected count is derived from
// buildDimensionChains output or the drafting constants, not from a hand count alone. Sprint 2 adds
// paperDimTerminators on a hand-placed view (spec §5 Sprint 2 cases 9-10).
import { describe, it, expect } from 'vitest';
import {
  DIM_TICK_REACH_PT,
  DXF_DIM_DRAFTING,
  PDF_DIM_DRAFTING,
  dimensionTerminators,
  placeDimsMm,
  type PlacedDim,
  type Segment,
} from '../dimension-terminators';
import { buildDimensionChains } from '../dimensioning';
import { layoutViewDimensions, paperDimTerminators } from '../dimension-layout';
import { makeViewTransform, MM_PER_POINT } from '../scale';
import type { DimLine, DrawingView, Rect } from '../sheet-model';

const TIER_MM = 300;
const EPS = 1e-9;

function chain(axis: DimLine['axis'], ticks: number[]): DimLine[] {
  return buildDimensionChains([
    { axis, baselineMm: 0, alongMm: 0, ticks: ticks.map((posMm) => ({ posMm })), startTier: 1 },
  ]);
}

function placed(dimLines: DimLine[], extentsMm: Rect = { x: 0, y: 0, w: 8000, h: 4000 }): PlacedDim[] {
  return placeDimsMm({ extentsMm, dimLines }, TIER_MM);
}

/** (axis, point, tier) keys the module promises one tick for, derived from the chain output. */
function tickKeys(dims: PlacedDim[]): Set<string> {
  const keys = new Set<string>();
  for (const d of dims) {
    for (const end of [d.a, d.b]) keys.add(`${d.axis}:${d.axis === 'horizontal' ? end.x : end.y}:${d.tier}`);
  }
  return keys;
}

const length = (s: Segment): number => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
const mid = (s: Segment): { x: number; y: number } => ({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });

describe('dimensionTerminators — probe room counts (case 1)', () => {
  it('should give 5 extension lines and 7 ticks for x ticks 0/1000/3000/5000/8000 (3n + 2 = 17 LINEs)', () => {
    const lines = chain('horizontal', [0, 1000, 3000, 5000, 8000]);
    const dims = placed(lines);
    const t = dimensionTerminators(dims, DXF_DIM_DRAFTING, true);
    const n = new Set(lines.flatMap((d) => [d.from.x, d.to.x])).size;
    expect(n).toBe(5);
    expect(t.extensionLines).toHaveLength(n);
    expect(t.ticks).toHaveLength(tickKeys(dims).size);
    expect(t.ticks).toHaveLength(7);
    expect(dims.length + t.extensionLines.length + t.ticks.length).toBe(3 * n + 2);
  });

  it('should give 11 LINEs for y ticks 0/1000/4000', () => {
    const dims = placed(chain('vertical', [0, 1000, 4000]));
    const t = dimensionTerminators(dims, DXF_DIM_DRAFTING, true);
    expect(t.extensionLines).toHaveLength(3);
    expect(t.ticks).toHaveLength(5);
    expect(dims.length + t.extensionLines.length + t.ticks.length).toBe(3 * 3 + 2);
  });
});

describe('dimensionTerminators — one-span axis (EBATT-756 case 9)', () => {
  it('should give 1 dimension line, 2 extension lines and 2 ticks for a one-span axis (EBATT-756)', () => {
    const dims = placed(chain('horizontal', [0, 4000]));
    const t = dimensionTerminators(dims, DXF_DIM_DRAFTING, true);
    expect(dims).toHaveLength(1);
    expect(t.extensionLines).toHaveLength(2);
    expect(t.ticks).toHaveLength(2);
    expect(dims.length + t.extensionLines.length + t.ticks.length).toBe(5);
  });
});

describe('dimensionTerminators — promotion (case 2)', () => {
  it('should emit one tick per (point, tier) when a span is promoted, 12 LINEs not 11', () => {
    const lines = chain('horizontal', [0, 10, 20]);
    // Derived from the chain: [10, 20] promoted to tier 2, overall span at tier 3.
    expect(lines.map((d) => [d.from.x, d.to.x, d.tier])).toEqual([[0, 10, 1], [10, 20, 2], [0, 20, 3]]);
    const dims = placed(lines);
    const t = dimensionTerminators(dims, DXF_DIM_DRAFTING, true);
    expect(t.extensionLines).toHaveLength(3);
    expect(tickKeys(dims)).toEqual(new Set([
      'horizontal:0:1', 'horizontal:10:1', 'horizontal:10:2', 'horizontal:20:2', 'horizontal:0:3', 'horizontal:20:3',
    ]));
    expect(t.ticks).toHaveLength(tickKeys(dims).size);
    expect(dims.length + t.extensionLines.length + t.ticks.length).toBe(12);
  });
});

describe('dimensionTerminators — geometry', () => {
  const dims = placed(chain('horizontal', [0, 1000, 3000, 5000, 8000]));
  const t = dimensionTerminators(dims, DXF_DIM_DRAFTING, true);

  it('should run the x = 0 extension line from gap off the feature to overshoot past the outermost line (case 3)', () => {
    const outer = Math.min(...dims.map((d) => d.a.y));
    expect(outer).toBe(-2 * TIER_MM);
    expect(t.extensionLines[0]).toEqual({
      a: { x: 0, y: -DXF_DIM_DRAFTING.gap },
      b: { x: 0, y: outer - DXF_DIM_DRAFTING.overshoot },
    });
    expect(t.extensionLines[0].b.y).toBe(-675);
  });

  it('should draw every tick at 45° with length tick, centred on its intersection (case 4)', () => {
    const centres = new Set(dims.flatMap((d) => [d.a, d.b]).map((p) => `${p.x},${p.y}`));
    for (const s of t.ticks) {
      expect(Math.abs(length(s) - DXF_DIM_DRAFTING.tick)).toBeLessThan(EPS);
      expect(Math.abs(Math.abs(s.b.x - s.a.x) - Math.abs(s.b.y - s.a.y))).toBeLessThan(EPS);
      const m = mid(s);
      expect(centres.has(`${Math.round(m.x * 1e6) / 1e6},${Math.round(m.y * 1e6) / 1e6}`)).toBe(true);
    }
  });

  it('should keep one hand per axis: y up and y down flip only the y relation (case 4)', () => {
    const v = placed(chain('vertical', [0, 1000, 4000]));
    const both = [...dims, ...v];
    const up = dimensionTerminators(both, DXF_DIM_DRAFTING, true).ticks;
    const down = dimensionTerminators(both, PDF_DIM_DRAFTING, false).ticks;
    const hCount = tickKeys(dims).size;
    up.forEach((s, i) => {
      if (i < hCount) expect(s.a.x < s.b.x && s.a.y < s.b.y).toBe(true);
      else expect(s.a.x > s.b.x && s.a.y < s.b.y).toBe(true);
    });
    down.forEach((s, i) => {
      if (i < hCount) expect(s.a.x < s.b.x && s.a.y > s.b.y).toBe(true);
      else expect(s.a.x > s.b.x && s.a.y > s.b.y).toBe(true);
    });
  });

  it('should emit each (axis, point, tier) tick once and one extension line per (axis, point) (case 5)', () => {
    const v = placed(chain('vertical', [0, 1000, 4000]));
    const both = dimensionTerminators([...dims, ...v], DXF_DIM_DRAFTING, true);
    const tickIds = both.ticks.map((s) => `${mid(s).x},${mid(s).y}`);
    expect(new Set(tickIds).size).toBe(tickIds.length);
    const extIds = both.extensionLines.map((s) => (s.a.x === s.b.x ? `h:${s.a.x}` : `v:${s.a.y}`));
    expect(new Set(extIds).size).toBe(extIds.length);
    expect(extIds).toHaveLength(5 + 3);
  });
});

describe('placeDimsMm — stacks tiers from the extents (case 6)', () => {
  it('should put horizontal tiers 1 and 2 at −450 and −750 when extentsMm.y = −150', () => {
    const dims = placed(chain('horizontal', [0, 1000, 8000]), { x: 0, y: -150, w: 8000, h: 4000 });
    expect(dims.filter((d) => d.tier === 1).every((d) => d.a.y === -450 && d.b.y === -450)).toBe(true);
    expect(dims.filter((d) => d.tier === 2).every((d) => d.a.y === -750 && d.b.y === -750)).toBe(true);
    expect(dims.every((d) => d.featureAt === 0)).toBe(true);
  });

  it('should put vertical tiers 1 and 2 at −375 and −675 when extentsMm.x = −75', () => {
    const dims = placed(chain('vertical', [0, 1000, 4000]), { x: -75, y: 0, w: 8000, h: 4000 });
    expect(dims.filter((d) => d.tier === 1).every((d) => d.a.x === -375 && d.b.x === -375)).toBe(true);
    expect(dims.filter((d) => d.tier === 2).every((d) => d.a.x === -675 && d.b.x === -675)).toBe(true);
  });
});

describe('dimensionTerminators — determinism (case 7)', () => {
  it('should return deep-equal results on two calls and nothing for no dimensions', () => {
    const dims = placed(chain('horizontal', [0, 1000, 3000, 5000, 8000]));
    expect(dimensionTerminators(dims, DXF_DIM_DRAFTING, true)).toEqual(dimensionTerminators(dims, DXF_DIM_DRAFTING, true));
    expect(dimensionTerminators([], DXF_DIM_DRAFTING, true)).toEqual({ extensionLines: [], ticks: [] });
  });

  it('should expose the PDF tick reach as tick / (2√2) ≈ 2.4749 pt', () => {
    expect(DIM_TICK_REACH_PT).toBeCloseTo(7 / (2 * Math.SQRT2), 12);
    expect(DIM_TICK_REACH_PT).toBeCloseTo(2.4749, 4);
  });
});

/** A 1000 × 1000 mm view hand-placed at 1:10 with one horizontal and one vertical tier-1 dimension, 0 → 1000. */
function handPlacedView(placedView = true): DrawingView {
  const k = MM_PER_POINT * 10;
  const view: DrawingView = {
    id: 'hand', extentsMm: { x: 0, y: 0, w: 1000, h: 1000 },
    polylines: [], rects: [], hatches: [], labels: [], symbols: [],
    dimLines: [
      { axis: 'horizontal', tier: 1, from: { x: 0, y: 0 }, to: { x: 1000, y: 0 }, valueMm: 1000 },
      { axis: 'vertical', tier: 1, from: { x: 0, y: 0 }, to: { x: 0, y: 1000 }, valueMm: 1000 },
    ],
  };
  return placedView
    ? { ...view, scaleDenominator: 10, viewport: { sheetX: 100, sheetY: 100, widthPt: 1000 / k, heightPt: 1000 / k } }
    : view;
}

describe('paperDimTerminators — a placed view in sheet pt (cases 9-10)', () => {
  it('should start each extension line 4 pt off its feature and end it 3 pt past the outermost PaperDim line', () => {
    const view = handPlacedView();
    const t = makeViewTransform(view);
    const [h, v] = layoutViewDimensions(view);
    const { extensionLines, ticks } = paperDimTerminators(view);
    expect(extensionLines).toHaveLength(4);
    expect(ticks).toHaveLength(4);
    const hd = view.dimLines[0];
    const vd = view.dimLines[1];
    // Horizontal dimension below the view (y down): from t(from).y + gap down to its line + overshoot.
    expect(extensionLines[0]).toEqual({
      a: { x: t(hd.from).x, y: t(hd.from).y + PDF_DIM_DRAFTING.gap }, b: { x: t(hd.from).x, y: h.a.y + PDF_DIM_DRAFTING.overshoot },
    });
    expect(extensionLines[1]).toEqual({
      a: { x: t(hd.to).x, y: t(hd.from).y + PDF_DIM_DRAFTING.gap }, b: { x: t(hd.to).x, y: h.a.y + PDF_DIM_DRAFTING.overshoot },
    });
    // Vertical dimension left of the view: from t(from).x − gap left to its line − overshoot.
    expect(extensionLines[2]).toEqual({
      a: { x: t(vd.from).x - PDF_DIM_DRAFTING.gap, y: t(vd.from).y }, b: { x: v.a.x - PDF_DIM_DRAFTING.overshoot, y: t(vd.from).y },
    });
    expect(extensionLines[3]).toEqual({
      a: { x: t(vd.from).x - PDF_DIM_DRAFTING.gap, y: t(vd.to).y }, b: { x: v.a.x - PDF_DIM_DRAFTING.overshoot, y: t(vd.to).y },
    });
  });

  it('should centre each tick on a PaperDim end point with the y-down hand', () => {
    const view = handPlacedView();
    const [h, v] = layoutViewDimensions(view);
    const { ticks } = paperDimTerminators(view);
    [h.a, h.b, v.a, v.b].forEach((end, i) => {
      expect(mid(ticks[i]).x).toBeCloseTo(end.x, 9);
      expect(mid(ticks[i]).y).toBeCloseTo(end.y, 9);
      expect(length(ticks[i])).toBeCloseTo(PDF_DIM_DRAFTING.tick, 9);
    });
    for (const s of ticks.slice(0, 2)) expect(s.a.x < s.b.x && s.a.y > s.b.y).toBe(true);
    for (const s of ticks.slice(2)) expect(s.a.x > s.b.x && s.a.y > s.b.y).toBe(true);
  });

  it('should throw for a view without a viewport', () => {
    expect(() => paperDimTerminators(handPlacedView(false))).toThrow(/makeViewTransform/);
  });
});
