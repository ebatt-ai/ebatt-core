// EBATT-780 Sprint 1: the pure rectangle-difference helper behind the GA plan's clearance hatches (spec §4.1,
// tests 1–9). All data is literal; the property cases use their own min/max arithmetic as the oracle.
import { describe, expect, it } from "vitest";
import { clipRect, intersectRect, RECT_EPSILON_MM, subtractAll, subtractRect } from "../rect-difference";
import type { Rect } from "../sheet-model";

const r = (x: number, y: number, w: number, h: number): Rect => ({ x, y, w, h });
const UNIT = r(0, 0, 100, 100);
const ROOM = r(0, 0, 4000, 4000);
const AREA_TOL_MM2 = 1e-6;

/** Overlap area by direct min/max arithmetic, independent of intersectRect. */
function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function liesInside(p: Rect, a: Rect): boolean {
  return p.x >= a.x && p.y >= a.y && p.x + p.w <= a.x + a.w && p.y + p.h <= a.y + a.h;
}

describe("intersectRect", () => {
  it("should return the overlap of two crossing rects", () => {
    expect(intersectRect(UNIT, r(50, 50, 100, 100))).toEqual(r(50, 50, 50, 50));
  });

  it("should return null for disjoint rects, rects sharing only an edge, and a 1e-9 mm overlap", () => {
    expect(intersectRect(UNIT, r(300, 300, 100, 100))).toBeNull();
    expect(intersectRect(UNIT, r(100, 0, 100, 100))).toBeNull();
    expect(intersectRect(UNIT, r(100 - 1e-9, 0, 100, 100))).toBeNull();
  });
});

describe("clipRect", () => {
  it("should return the same object for a rect inside the bounds, including one flush with an edge", () => {
    const inside = r(500, 500, 100, 100);
    const flush = r(0, 0, 100, 100);
    expect(clipRect(inside, ROOM)).toBe(inside);
    expect(clipRect(flush, ROOM)).toBe(flush);
  });

  it("should clip a rect crossing an edge to the part inside the bounds", () => {
    expect(clipRect(r(-510, 0, 610, 100), ROOM)).toEqual(r(0, 0, 100, 100));
  });

  it("should return null for a rect wholly outside or touching only the boundary", () => {
    expect(clipRect(r(-700, 0, 100, 100), ROOM)).toBeNull();
    expect(clipRect(r(-100, 0, 100, 100), ROOM)).toBeNull();
  });
});

describe("subtractRect", () => {
  it("should return [a] by identity when the hole does not overlap or only touches an edge", () => {
    const apart = subtractRect(UNIT, r(300, 300, 50, 50));
    expect(apart).toEqual([UNIT]);
    expect(apart[0]).toBe(UNIT);
    const touching = subtractRect(UNIT, r(100, 0, 50, 100));
    expect(touching).toEqual([UNIT]);
    expect(touching[0]).toBe(UNIT);
  });

  it("should return four pieces below, above, left, right for a centred hole", () => {
    expect(subtractRect(UNIT, r(40, 40, 20, 20))).toEqual([
      r(0, 0, 100, 40), r(0, 60, 100, 40), r(0, 40, 40, 20), r(60, 40, 40, 20),
    ]);
  });

  it("should return [] for a covering hole, two pieces for a corner hole and one for a full-height side hole", () => {
    expect(subtractRect(UNIT, r(-10, -10, 120, 120))).toEqual([]);
    expect(subtractRect(UNIT, r(50, 50, 100, 100))).toEqual([r(0, 0, 100, 50), r(0, 50, 50, 50)]);
    expect(subtractRect(UNIT, r(50, -10, 100, 120))).toEqual([r(0, 0, 50, 100)]);
  });

  it("should handle the set-4 worked cases: C2's west arm less C1 is empty, EQ1's front arm is untouched", () => {
    const c1 = r(2500, 100, 800, 600);
    expect(subtractRect(r(2690, 100, 610, 600), c1)).toEqual([]);
    const eq1Front = r(914, 1614, 600, 914);
    const kept = subtractRect(eq1Front, c1);
    expect(kept).toEqual([eq1Front]);
    expect(kept[0]).toBe(eq1Front);
  });

  it("should drop the sliver left when the hole's top edge is 1e-9 mm below a's top", () => {
    const pieces = subtractRect(UNIT, r(20, -10, 60, 110 - 1e-9));
    expect(pieces).toHaveLength(2);
    expect(pieces.map((p) => [p.x, p.y, p.w])).toEqual([[0, 0, 20], [80, 0, 20]]);
    for (const p of pieces) {
      expect(p.h).toBeCloseTo(100, 6);
      expect(p.w > RECT_EPSILON_MM && p.h > RECT_EPSILON_MM).toBe(true);
    }
  });
});

describe("subtractAll", () => {
  it("should apply the holes in order: a C1-style arm less two abutting footprints leaves nothing", () => {
    expect(subtractAll([r(3100, 0, 610, 800)], [r(3100, 0, 600, 800), r(3700, 0, 600, 800)])).toEqual([]);
  });

  it("should keep piece order and the untouched piece's identity", () => {
    const first = r(0, 0, 100, 100);
    const second = r(200, 0, 100, 100);
    const out = subtractAll([first, second], [r(250, -10, 100, 120)]);
    expect(out).toEqual([first, r(200, 0, 50, 100)]);
    expect(out[0]).toBe(first);
  });
});

/** 12 literal [a, hole] cases: no overlap, edge touch, centred, four corners, four full-span sides, full cover. */
const CASES: Array<[Rect, Rect]> = [
  [UNIT, r(200, 200, 50, 50)],
  [UNIT, r(100, 20, 50, 50)],
  [UNIT, r(40, 40, 20, 20)],
  [UNIT, r(-30, -30, 60, 60)],
  [UNIT, r(70, -30, 60, 60)],
  [UNIT, r(-30, 70, 60, 60)],
  [UNIT, r(70, 70, 60, 60)],
  [UNIT, r(-10, -10, 35, 120)],
  [UNIT, r(75, -10, 35, 120)],
  [UNIT, r(-10, -10, 120, 35)],
  [UNIT, r(-10, 75, 120, 35)],
  [UNIT, r(-10, -10, 120, 120)],
];

describe("subtractRect properties over 12 fixed cases", () => {
  it.each(CASES.map((c, i) => [i, ...c] as const))(
    "case %i: should leave disjoint pieces inside a, clear of the hole, whose area is area(a) less the overlap",
    (_i, a, hole) => {
      const pieces = subtractRect(a, hole);
      pieces.forEach((p, i) => {
        expect(liesInside(p, a)).toBe(true);
        expect(overlapArea(p, hole)).toBe(0);
        pieces.slice(i + 1).forEach((q) => expect(intersectRect(p, q)).toBeNull());
      });
      const sum = pieces.reduce((acc, p) => acc + p.w * p.h, 0);
      expect(Math.abs(sum - (a.w * a.h - overlapArea(a, hole)))).toBeLessThanOrEqual(AREA_TOL_MM2);
    },
  );
});

describe("no mutation", () => {
  it("should leave every input deep-equal to its clone after each call", () => {
    const a = r(0, 0, 100, 100);
    const hole = r(40, 40, 20, 20);
    const pieces = [r(0, 0, 100, 100), r(200, 0, 100, 100)];
    const holes = [r(40, 40, 20, 20), r(250, -10, 100, 120)];
    const crossing = r(-510, 0, 610, 100);
    const before = structuredClone({ a, hole, pieces, holes, crossing, room: ROOM });
    intersectRect(a, hole);
    clipRect(crossing, ROOM);
    subtractRect(a, hole);
    subtractAll(pieces, holes);
    expect({ a, hole, pieces, holes, crossing, room: ROOM }).toEqual(before);
  });
});
