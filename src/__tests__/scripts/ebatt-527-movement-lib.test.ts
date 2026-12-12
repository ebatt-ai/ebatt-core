/**
 * EBATT-527 Sprint 4 — movement library (`scripts/audit/EBATT-527-movement-lib.ts`), spec cases 1–6.
 * Pure: no engine, no git, no capture.
 */
import { describe, it, expect } from "vitest";
import {
  buildRequestGrid, compareOutcomes, identicalRanking, rangeTally, summarise,
  NO_RANGE, NO_RECOMMENDATION, type Outcome, type RankedLike, type StageResultLike,
} from "../../../scripts/audit/EBATT-527-movement-lib";

const o = (key: string, top1: number | null, top5: number[] = top1 === null ? [] : [top1], range = "A",
  composites: number[] = top5.map(() => 1)): Outcome => ({
  key, top1, top1Range: top1 === null ? NO_RECOMMENDATION : range, top5, top5Ranges: top5.map(() => range),
  top5Composites: composites,
});
const ranked = (id: number, range: string | null, composite: number): RankedLike => ({
  battery: { id, product_range: range, model_name: `M${id}` }, score: { composite },
});
const result = (rec: RankedLike | null, alternatives: RankedLike[] = []): StageResultLike => ({
  recommendation: rec, alternatives,
  metadata: { candidatesEvaluated: 0, candidatesFiltered: 0, voltageConfigurationsConsidered: [] },
});

describe("EBATT-527 movement library", () => {
  const grid = buildRequestGrid(["LiFePO4", "VRLA"]);

  it("should build 2 × |chem| × 8 × 3 × 2 × 6 × 2 requests with unique keys and declared inputs", () => {
    expect(grid).toHaveLength(2 * 2 * 8 * 3 * 2 * 6 * 2);
    expect(new Set(grid.map((r) => r.key)).size).toBe(grid.length);
    expect(grid.find((r) => r.key === "110|VRLA|200|240|workflow|substation|critical")?.input.peakCurrentA).toBe(50);
    expect(grid.filter((r) => r.family === "search").every((r) => !("peakCurrentA" in r.input))).toBe(true);
    expect(grid.every((r) => !("userId" in r.input) && r.input.maxResults === 5)).toBe(true);
    const bare = grid.filter((r) => r.key.endsWith("|none|none"));
    expect(bare).toHaveLength(grid.length / 12);
    expect(bare.every((r) => !("applicationType" in r.input) && !("criticality" in r.input))).toBe(true);
    expect(grid[0].key).toBe("48|LiFePO4|50|60|search|none|none");
  });

  it.each([[[]], [["VRLA", "VRLA"]]] as const)("should refuse the chemistry list %j", (chems) => {
    expect(() => buildRequestGrid(chems)).toThrow(/buildRequestGrid/);
  });

  it("should summarise in [recommendation, ...alternatives] order with the §2.8 range labels", () => {
    expect(summarise("k", result(null))).toEqual({
      key: "k", top1: null, top1Range: NO_RECOMMENDATION, top5: [], top5Ranges: [], top5Composites: [],
    });
    expect(summarise("k", result(ranked(7, null, 0.5))).top1Range).toBe(NO_RANGE);
    const s = summarise("k", result(ranked(3, "R", 0.9), [ranked(1, null, 0.8), ranked(2, "S", 0.7)]));
    expect(s).toMatchObject({ top1: 3, top1Range: "R", top5: [3, 1, 2], top5Ranges: ["R", NO_RANGE, "S"] });
    expect(s.top5Composites).toEqual([0.9, 0.8, 0.7]);
  });

  it.each([
    ["a pure reorder", o("k", 1, [1, 2, 3]), o("k", 1, [1, 3, 2]), { top5OrderChanged: 1, top5SetChanged: 0, top1Changed: 0 }],
    ["a same-range top-1 swap", o("k", 1, [1, 2]), o("k", 2, [2, 1]), { top1Changed: 1, rangeChanged: 0, top5SetChanged: 0 }],
    ["null -> id", o("k", null), o("k", 4), { top1Changed: 1, newlyReached: 1, lost: 0, rangeChanged: 1 }],
    ["id -> null", o("k", 4), o("k", null), { top1Changed: 1, lost: 1, newlyReached: 0, top5SetChanged: 1 }],
  ])("should count %s independently", (_name, before, after, expected) => {
    expect(compareOutcomes([before], [after])).toMatchObject({ requests: 1, ...expected });
  });

  it("should key flows 'A → B' and leave identical inputs at zero", () => {
    expect(compareOutcomes([o("k", 1, [1], "A")], [o("k", 2, [2], "B")]).flows.get("A → B")).toBe(1);
    const same = [o("k", 1, [1, 2]), o("j", null)];
    expect(compareOutcomes(same, same)).toEqual({ requests: 2, top1Changed: 0, rangeChanged: 0,
      top5OrderChanged: 0, top5SetChanged: 0, newlyReached: 0, lost: 0, flows: new Map() });
  });

  it.each([
    ["same sizes, differing key", [o("a", 1), o("b", 1)], [o("a", 1), o("c", 1)], /key b missing from after/],
    ["fewer after", [o("a", 1), o("b", 1)], [o("a", 1)], /key b missing from after/],
    ["more after", [o("a", 1)], [o("a", 1), o("z", 1)], /key z missing from before/],
    ["a duplicate key", [o("a", 1), o("a", 2)], [o("a", 1), o("a", 2)], /duplicate key a in before/],
  ])("should throw on mismatched key sets (%s), naming the key", (_name, before, after, message) => {
    expect(() => compareOutcomes(before, after)).toThrow(message);
  });

  it("should tally top-1 and top-5 appearances per range, including (no recommendation)", () => {
    const tally = rangeTally([o("a", 1, [1, 2], "R"), o("b", 3, [3], "S"), o("c", null)]);
    expect([...tally]).toEqual([
      ["R", { top1: 1, top5: 2 }], ["S", { top1: 1, top5: 1 }], [NO_RECOMMENDATION, { top1: 1, top5: 0 }],
    ]);
  });

  it("should report a composite-only difference in identicalRanking, naming the key", () => {
    const a = [o("x", 1, [1, 2], "A", [0.9, 0.8]), o("y", 2, [2, 1], "A", [0.7, 0.6])];
    const b = [o("x", 1, [1, 2], "A", [0.9, 0.8]), o("y", 2, [2, 1], "A", [0.7, 0.61])];
    const verdict = identicalRanking(a, b);
    expect(verdict.equal).toBe(false);
    expect(verdict.firstDiff).toBe("y: composite[1] 0.6 vs 0.61");
    expect(identicalRanking(a, a)).toEqual({ equal: true });
    expect(identicalRanking([o("x", 1)], [o("x", 2)]).firstDiff).toBe("x: top1 1 vs 2");
    expect(() => identicalRanking(a, [a[0]])).toThrow(/identicalRanking: key y missing from b/);
  });
});
