import { describe, it, expect } from "vitest";
import {
  buildDimensionChains,
  DIM_TEXT_DIGIT_WIDTH_MM,
  type DimAxisSpec,
} from "../dimensioning";

const W = DIM_TEXT_DIGIT_WIDTH_MM;

function makeSpec(overrides: Partial<DimAxisSpec> = {}): DimAxisSpec {
  return {
    axis: "horizontal",
    baselineMm: 0,
    alongMm: 0,
    ticks: [],
    startTier: 1,
    ...overrides,
  };
}

const ticksAt = (...positions: number[]) =>
  positions.map((posMm) => ({ posMm }));

// Mirror of the module's collision predicate so engineered tick positions
// are asserted to actually collide/not-collide under the exported constant
// rather than relying on magic numbers (figure formula per EBATT-757).
const halfWidth = (lo: number, hi: number) =>
  (String(Math.round(hi) - Math.round(lo)).length * W) / 2;
const collides = (a: [number, number], b: [number, number]) =>
  (b[0] + b[1]) / 2 - (a[0] + a[1]) / 2 <
  halfWidth(a[0], a[1]) + halfWidth(b[0], b[1]);

describe("buildDimensionChains", () => {
  it("emits tier-1 feature dims plus one tier-2 overall, no promotion for evenly spaced ticks", () => {
    const out = buildDimensionChains([
      makeSpec({ ticks: ticksAt(0, 500, 1000) }),
    ]);
    expect(out).toEqual([
      { from: { x: 0, y: 0 }, to: { x: 500, y: 0 }, valueMm: 500, tier: 1, axis: "horizontal" },
      { from: { x: 500, y: 0 }, to: { x: 1000, y: 0 }, valueMm: 500, tier: 1, axis: "horizontal" },
      { from: { x: 0, y: 0 }, to: { x: 1000, y: 0 }, valueMm: 1000, tier: 2, axis: "horizontal" },
    ]);
  });

  it("should emit one tier-1 DimLine and no overall for a two-tick chain (EBATT-756 DL-2)", () => {
    const out = buildDimensionChains([makeSpec({ ticks: ticksAt(0, 600) })]);
    expect(out).toEqual([
      { from: { x: 0, y: 0 }, to: { x: 600, y: 0 }, valueMm: 600, tier: 1, axis: "horizontal" },
    ]);
  });

  it("promotes the shorter colliding span; on equal lengths the later (higher-lo) span promotes", () => {
    // Two equal tight spans whose texts overlap, then a wide span.
    const [t0, t1, t2, t3] = [0, (2 * W) / 3, (4 * W) / 3, 500];
    expect(collides([t0, t1], [t1, t2])).toBe(true); // precondition
    expect(collides([t1, t2], [t2, t3])).toBe(false); // wide span clear

    const out = buildDimensionChains([
      makeSpec({ ticks: ticksAt(t0, t1, t2, t3) }),
    ]);
    // tie -> later promotes; the promoted span is on tier 2, so the overall span goes to 3
    // (EBATT-751 Decision point 5)
    expect(out.map((d) => d.tier)).toEqual([1, 2, 1, 3]);
    expect(out[0].from.x).toBe(t0);
    expect(out[1].from.x).toBe(t1); // the promoted span is the later tight one
    expect(out[2].tier).toBe(1); // wide span untouched
    expect(out[3].valueMm).toBe(Math.round(t3 - t0)); // overall
  });

  it("is deterministic: same input twice yields identical arrays in pinned order", () => {
    const input = (): DimAxisSpec[] => [
      makeSpec({ ticks: ticksAt(0, 500, 1000) }),
      makeSpec({ axis: "vertical", alongMm: 250, ticks: ticksAt(0, 433.7) }),
    ];
    const a = buildDimensionChains(input());
    const b = buildDimensionChains(input());
    expect(a).toEqual(b);
    // D5 order: spec order, feature spans ascending by lo, overall last per spec; a one-span axis has no
    // overall (EBATT-756).
    expect(a.map((d) => [d.axis, d.tier])).toEqual([
      ["horizontal", 1], ["horizontal", 1], ["horizontal", 2],
      ["vertical", 1],
    ]);
  });

  it("rounds valueMm and maps vertical specs with alongMm as the fixed x", () => {
    const out = buildDimensionChains([
      makeSpec({ axis: "vertical", alongMm: 250, ticks: ticksAt(0, 433.7) }),
    ]);
    expect(out).toHaveLength(1); // one feature span, no overall (EBATT-756)
    for (const d of out) {
      expect(d.axis).toBe("vertical");
      expect(d.valueMm).toBe(434);
      expect(d.from.x).toBe(250);
      expect(d.to.x).toBe(250);
    }
    expect(out[0].from.y).toBe(0);
    expect(out[0].to.y).toBe(433.7); // geometry stays unrounded; only valueMm rounds
    expect(out[0].tier).toBe(1);
  });

  it("pins single-pass and tier-cap semantics: re-collisions at tier 2 are not re-checked; tier-3 spans never promote and emit no overall", () => {
    // (a) Strictly increasing tight spans: each prev promotes, leaving two
    // adjacent tier-2 spans that would still collide — single pass keeps both.
    const [u0, u1, u2, u3] = [0, W / 2, (7 * W) / 6, 2 * W];
    expect(collides([u0, u1], [u1, u2])).toBe(true); // precondition
    expect(collides([u1, u2], [u2, u3])).toBe(true); // precondition

    const singlePass = buildDimensionChains([
      makeSpec({ ticks: ticksAt(u0, u1, u2, u3) }),
    ]);
    // the promoted spans are on tier 2, so the overall span goes to 3 (EBATT-751 Decision point 5)
    expect(singlePass.map((d) => d.tier)).toEqual([2, 2, 1, 3]);
    // the two promoted spans would re-collide at tier 2 — pinned: no movement
    expect(collides([u0, u1], [u1, u2])).toBe(true);

    // (b) startTier 3: colliding spans stay at the cap, no overall emitted.
    const [v0, v1, v2] = [0, (2 * W) / 3, (4 * W) / 3];
    expect(collides([v0, v1], [v1, v2])).toBe(true); // precondition
    const capped = buildDimensionChains([
      makeSpec({ ticks: ticksAt(v0, v1, v2), startTier: 3 }),
    ]);
    expect(capped).toHaveLength(2); // no overall: startTier !== 1
    expect(capped.map((d) => d.tier)).toEqual([3, 3]);
  });

  it("should place the overall span on tier 2 without a promotion and on tier 3 after one", () => {
    const [t0, t1, t2, t3] = [0, (2 * W) / 3, (4 * W) / 3, 500];
    expect(collides([t0, t1], [t1, t2])).toBe(true); // precondition: the tight pair promotes

    const plain = buildDimensionChains([makeSpec({ ticks: ticksAt(0, 500, 1000) })]);
    const promoted = buildDimensionChains([makeSpec({ ticks: ticksAt(t0, t1, t2, t3) })]);
    expect(plain[plain.length - 1].tier).toBe(2);
    expect(promoted[promoted.length - 1].tier).toBe(3);
    // 3 = the module-private MAX_TIER: the overall span never exceeds it
    expect([...plain, ...promoted].every((d) => d.tier <= 3)).toBe(true);
  });

  it("should take the highest feature tier per axis: a promotion on one axis does not lift the other", () => {
    const [t0, t1, t2, t3] = [0, (2 * W) / 3, (4 * W) / 3, 500];
    const out = buildDimensionChains([
      makeSpec({ ticks: ticksAt(t0, t1, t2, t3) }),
      makeSpec({ axis: "vertical", alongMm: 250, ticks: ticksAt(0, 500, 1000) }),
    ]);
    const overall = (axis: DimAxisSpec["axis"]) => {
      const onAxis = out.filter((d) => d.axis === axis);
      return onAxis[onAxis.length - 1];
    };
    expect(overall("horizontal").tier).toBe(3);
    expect(overall("vertical").tier).toBe(2);
    expect(overall("vertical").valueMm).toBe(1000);
  });

  it("should decide the overall per axis: a two-tick axis gets none, a three-tick axis keeps it", () => {
    const out = buildDimensionChains([
      makeSpec({ ticks: ticksAt(0, 500, 1000) }),
      makeSpec({ axis: "vertical", alongMm: 250, ticks: ticksAt(0, 600) }),
    ]);
    expect(out.map((d) => [d.axis, d.tier])).toEqual([
      ["horizontal", 1], ["horizontal", 1], ["horizontal", 2],
      ["vertical", 1],
    ]);
  });

  it("should never emit two DimLines with the same axis, end points and value", () => {
    // The promotion tick lists from the tests above, re-declared here (they are local to those tests).
    const [t0, t1, t2, t3] = [0, (2 * W) / 3, (4 * W) / 3, 500];
    const [u0, u1, u2, u3] = [0, W / 2, (7 * W) / 6, 2 * W];
    const lists = [
      [0, 600], [0, 433.7], [0, 500, 1000], [t0, t1, t2, t3], [u0, u1, u2, u3], [100],
      [-5.551115123125783e-14, 0, 4000], [0, 0, 4000],
    ];
    for (const list of lists) {
      const out = buildDimensionChains([makeSpec({ ticks: ticksAt(...list) })]);
      const keys = out.map((d) => `${d.axis}:${d.from.x},${d.from.y}:${d.to.x},${d.to.y}:${d.valueMm}`);
      expect(new Set(keys).size).toBe(keys.length);
    }
  });

  it("emits nothing for specs with fewer than 2 ticks", () => {
    const out = buildDimensionChains([
      makeSpec({ ticks: ticksAt(100) }),
      makeSpec({ ticks: [] }),
    ]);
    expect(out).toEqual([]);
  });
});

describe("buildDimensionChains coincident ticks (#2360)", () => {
  /** One rack unit (EIA-310), mm. */
  const RU_MM = 44.45;

  it("should merge a float-noise tick into 0 and print one 4000 span with no overall", () => {
    const out = buildDimensionChains([
      makeSpec({ axis: "vertical", ticks: ticksAt(-5.551115123125783e-14, 0, 4000) }),
    ]);
    expect(out).toHaveLength(1);
    expect(out[0].tier).toBe(1);
    expect(out[0].valueMm).toBe(4000);
  });

  it("should merge an exact duplicate tick and print one 4000 span with no overall", () => {
    const out = buildDimensionChains([makeSpec({ axis: "vertical", ticks: ticksAt(0, 0, 4000) })]);
    expect(out).toHaveLength(1);
    expect(out[0].tier).toBe(1);
    expect(out[0].valueMm).toBe(4000);
  });

  it("should merge ticks that round to the same millimetre, keeping the first, and keep the overall", () => {
    const out = buildDimensionChains([makeSpec({ ticks: ticksAt(0, 0.4, 2000, 4000) })]);
    expect(out.map((d) => [d.valueMm, d.tier])).toEqual([[2000, 1], [2000, 1], [4000, 2]]);
    expect(out[0].from.x).toBe(0);
  });

  it("should keep every span of a rack-unit chain, with figures summing to the overall", () => {
    const out = buildDimensionChains([
      makeSpec({ axis: "vertical", ticks: ticksAt(...Array.from({ length: 6 }, (_, i) => i * RU_MM)) }),
    ]);
    const features = out.slice(0, -1);
    const overall = out[out.length - 1];
    expect(out).toHaveLength(6);
    expect(features.map((d) => d.valueMm)).toEqual([44, 45, 44, 45, 44]);
    expect(features.reduce((a, d) => a + d.valueMm, 0)).toBe(overall.valueMm);
    expect(overall.valueMm).toBe(222);
    expect(features.every((d) => d.valueMm !== 0)).toBe(true);
  });
});
