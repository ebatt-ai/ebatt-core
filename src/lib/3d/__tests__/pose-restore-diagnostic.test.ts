import { describe, it, expect } from "vitest";
import {
  DIFF_GRID_N,
  GIZMO_CORNER_SHARE,
  POSE_RESIDUAL_MARKER,
  POSE_RESTORE_MARKER,
  bottomRightShare,
  classifyArm,
  classifyResidual,
  formatPoseRestoreMarker,
  formatResidualMarker,
  type DiffGeometry,
  type PoseRestoreArm,
  type ResidualArm,
} from "../pose-restore-diagnostic";

const CELLS = DIFF_GRID_N * DIFF_GRID_N;

/** Every differing pixel in the last (bottom-right) cell. */
const cornerOnly = (count: number): number[] =>
  Array.from({ length: CELLS }, (_, i) => (i === CELLS - 1 ? count : 0));

const geometry = (count: number, grid: number[]): DiffGeometry => ({
  count,
  width: 800,
  height: 600,
  bbox: count === 0 ? [-1, -1, -1, -1] : [10, 20, 30, 40],
  grid,
});

describe("bottomRightShare", () => {
  it("should return 0, not NaN, when no pixels differ (T1)", () => {
    const share = bottomRightShare(geometry(0, new Array(CELLS).fill(0)));
    expect(share).toBe(0);
    expect(share).not.toBeNaN();
  });

  it("should return 1 when every differing pixel is in the last cell (T2)", () => {
    expect(bottomRightShare(geometry(500, cornerOnly(500)))).toBe(1);
  });
});

describe("classifyArm", () => {
  const THRESHOLD = 200;
  // T3–T8: the §7.2 rule as data. The rows tagged "precedence" carry inputs
  // satisfying MORE THAN ONE antecedent, so they pin the ordering, not just
  // the arms. d1 is held constant — the rule must never read it.
  const cases: Array<{
    name: string;
    input: Omit<Parameters<typeof classifyArm>[0], "d1" | "threshold">;
    expected: PoseRestoreArm;
  }> = [
    {
      name: "T3 VOID (precedence: every other input selects an actionable arm)",
      input: { d2: 1293, base: 900, neg: 12, brShare: 0.95 },
      expected: "VOID",
    },
    {
      name: "T4 N-noise-floor when the unchanged scene exceeds the threshold",
      input: { d2: 1293, base: 400, neg: 90_000, brShare: 0.1 },
      expected: "N-noise-floor",
    },
    {
      name: "T5 L-latency when the residual clears after one more settle",
      input: { d2: 12, base: 4, neg: 90_000, brShare: 0.1 },
      expected: "L-latency",
    },
    {
      name: "T6 G-localised when a persistent residual sits in the gizmo corner",
      input: { d2: 1200, base: 4, neg: 90_000, brShare: GIZMO_CORNER_SHARE },
      expected: "G-localised",
    },
    {
      name: "T7 R-roundtrip when a persistent residual is scene-wide",
      input: { d2: 1200, base: 4, neg: 90_000, brShare: GIZMO_CORNER_SHARE - 0.01 },
      expected: "R-roundtrip",
    },
    {
      name: "T8 N-noise-floor over L-latency and G-localised (precedence)",
      input: { d2: 12, base: 400, neg: 90_000, brShare: 0.95 },
      expected: "N-noise-floor",
    },
    {
      name: "T8 L-latency over G-localised (precedence)",
      input: { d2: 12, base: 4, neg: 90_000, brShare: 0.95 },
      expected: "L-latency",
    },
  ];

  it.each(cases)("should classify $name", ({ input, expected }) => {
    expect(classifyArm({ d1: 1293, threshold: THRESHOLD, ...input })).toBe(expected);
  });
});

describe("classifyResidual", () => {
  // T15–T19: the §4 rule as data — [name, dNoWalk, d12, neg, threshold, d1,
  // expected]. A prior reviewer finding was that every classifyArm row held `d1`
  // constant, so a rule wrongly branching on it would still pass: here T19c/d
  // differ ONLY in `d1` and expect the SAME arm, T19e/f ONLY in `threshold` and
  // expect DIFFERENT arms.
  const HEALTHY = 493_989; // the observed neg — a healthy negative control
  const cases: Array<[string, number, number, number, number, number, ResidualArm]> = [
    ["T15 VOID (precedence: all else selects an actionable arm)", 5_000, 5_000, 12, 200, 1294, "VOID"],
    ["T16 C-cycle: a stationary enter+exit reproduces it", 900, 10, HEALTHY, 200, 1294, "C-cycle"],
    ["T17 T-transient: two post-exit captures disagree", 10, 900, HEALTHY, 200, 1294, "T-transient"],
    ["T18 P-precision: static, needs displacement", 10, 10, HEALTHY, 200, 1294, "P-precision"],
    ["T19a C-cycle over T-transient and P-precision", 900, 900, HEALTHY, 200, 1294, "C-cycle"],
    ["T19b VOID over C-cycle at another threshold", 900, 900, 299, 300, 7, "VOID"],
    ["T19c P-precision with d1=0 (d1 recorded, never read)", 10, 10, HEALTHY, 200, 0, "P-precision"],
    ["T19d P-precision with a huge d1 (d1 recorded, never read)", 10, 10, HEALTHY, 200, 999_999, "P-precision"],
    ["T19e dNoWalk=250 is C-cycle at threshold 200", 250, 10, HEALTHY, 200, 1294, "C-cycle"],
    ["T19f the same dNoWalk=250 is P-precision at threshold 300", 250, 10, HEALTHY, 300, 1294, "P-precision"],
  ];

  it.each(cases)("should classify %s", (_name, dNoWalk, d12, neg, threshold, d1, expected) => {
    // A variable, not a literal: `d1` is NOT a parameter of classifyResidual and
    // a literal would trip TS's excess-property check — the rule cannot see it.
    const input = { dNoWalk, d12, neg, threshold, d1 };
    expect(classifyResidual(input)).toBe(expected);
  });
});

describe("formatResidualMarker", () => {
  it("should emit exactly one line whose numeric fields round-trip (T20)", () => {
    const line = formatResidualMarker({
      spec: "walkthrough",
      leg: "W6",
      arm: "P-precision",
      dNoWalk: 10,
      d12: 12,
      d1: 1294,
      neg: 493_989,
      bboxNoWalk: [453, 208, 537, 271],
    });

    expect(line.startsWith(POSE_RESIDUAL_MARKER)).toBe(true);
    expect(line.split("\n")).toHaveLength(1);

    const f = new Map(
      line
        .slice(POSE_RESIDUAL_MARKER.length)
        .trim()
        .split(" ")
        .map((pair) => {
          const eq = pair.indexOf("=");
          return [pair.slice(0, eq), pair.slice(eq + 1)] as const;
        }),
    );
    expect([f.get("spec"), f.get("leg"), f.get("arm")]).toEqual([
      "walkthrough",
      "W6",
      "P-precision",
    ]);
    expect(
      ["dNoWalk", "d12", "d1", "neg"].map((k) => Number(f.get(k))),
    ).toEqual([10, 12, 1294, 493_989]);
    expect(f.get("bboxNoWalk")?.split(",").map(Number)).toEqual([453, 208, 537, 271]);
  });
});

describe("formatPoseRestoreMarker", () => {
  it("should emit exactly one line whose numeric fields round-trip (T9)", () => {
    const g = geometry(1293, cornerOnly(1293));
    const line = formatPoseRestoreMarker({
      spec: "walkthrough",
      leg: "W6",
      arm: "R-roundtrip",
      d1: 1293,
      d2: 1200,
      base: 4,
      neg: 90_000,
      brShare: bottomRightShare(g),
      geometry: g,
    });

    expect(line.startsWith(POSE_RESTORE_MARKER)).toBe(true);
    expect(line.split("\n")).toHaveLength(1);

    const f = new Map(
      line
        .slice(POSE_RESTORE_MARKER.length)
        .trim()
        .split(" ")
        .map((pair) => {
          const eq = pair.indexOf("=");
          return [pair.slice(0, eq), pair.slice(eq + 1)] as const;
        }),
    );
    expect([f.get("spec"), f.get("leg"), f.get("arm")]).toEqual([
      "walkthrough",
      "W6",
      "R-roundtrip",
    ]);
    expect(
      ["d1", "d2", "base", "neg", "count", "w", "h"].map((k) => Number(f.get(k))),
    ).toEqual([1293, 1200, 4, 90_000, 1293, 800, 600]);
    expect(Number(f.get("brShare"))).toBeCloseTo(1, 6);
    expect(f.get("bbox")?.split(",").map(Number)).toEqual([10, 20, 30, 40]);
    expect(f.get("grid")?.split(",").map(Number)).toEqual(cornerOnly(1293));
  });
});
