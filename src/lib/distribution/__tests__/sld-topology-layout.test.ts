import { describe, expect, it } from "vitest";
import type { Point2, Polyline } from "../../drawings/sheet-model";
import { fitToSheet } from "../../drawings/scale";
import { TWO_STRING_TWO_BUS } from "../fixtures/two-string-two-bus";
import { SLD_BOX_MM, SLD_LEVEL_Y, layoutTopologySld } from "../sld-topology-layout";
import { DISTRIBUTION_LIMITS, distributionTopologySchema, type DistributionTopology } from "../topology-schema";

const H = SLD_BOX_MM / 2;
const PT_PER_MM = 72 / 25.4;
const layout = layoutTopologySld(TWO_STRING_TWO_BUS);
const bars = layout.polylines.filter((p) => p.style?.weight === "thick");
const last = (p: Polyline): Point2 => p.points[p.points.length - 1];
const labelX = (text: string): number => layout.labels.find((l) => l.text === text)!.at.x;
/** Index of the bus bar a point lies on, or -1. */
const barOf = (q: Point2): number =>
  bars.findIndex((b) => q.y === SLD_LEVEL_Y.bus && q.x >= b.points[0].x && q.x <= b.points[1].x);
/** The riser that ends at a load label's x, below the label. */
const riserTo = (loadText: string): Polyline => {
  const x = labelX(loadText);
  return layout.polylines.find((p) => last(p).x === x && last(p).y === SLD_LEVEL_Y.load - H)!;
};

/** A topology at DISTRIBUTION_LIMITS: 4 buses × 4 strings, a tie, an LVD, 4 changeovers, 24 feeders. */
function limitsTopology(): DistributionTopology {
  const buses = Array.from({ length: DISTRIBUTION_LIMITS.buses }, (_, i) => `B${i + 1}`);
  const changeovers = buses.map((b, i) => ({
    id: `C${i + 1}`, sources: [b, buses[(i + 1) % buses.length]] as [string, string],
    device: { kind: "changeover" as const, model: "Changeover (test)" },
  }));
  const sources = [...buses, ...changeovers.map((c) => c.id)];
  return {
    buses: buses.map((id) => ({ id })),
    strings: Array.from({ length: DISTRIBUTION_LIMITS.strings }, (_, i) => ({
      id: `S${i + 1}`, bus: buses[i % buses.length],
      isolator: { kind: "isolator" as const, model: "Isolator (test)" },
      protection: { kind: "fuse" as const, model: "Fuse (test)" },
    })),
    busTie: { id: "T1", buses: ["B1", "B2"], device: { kind: "bus_tie", model: "Tie (test)" } },
    lvd: { id: "K1", bus: "B1", device: { kind: "lvd", model: "LVD (test)" } },
    changeovers,
    feeders: Array.from({ length: DISTRIBUTION_LIMITS.feeders }, (_, i) => ({
      id: `F${i + 1}`, from: sources[i % sources.length], load: `Load ${i + 1}`,
      device: { kind: "breaker" as const, model: "MCB (test)" },
    })),
  };
}

describe("layoutTopologySld", () => {
  it("should return deep-equal output on repeated calls without mutating the input", () => {
    const before = JSON.stringify(TWO_STRING_TWO_BUS);
    const a = layoutTopologySld(TWO_STRING_TWO_BUS);
    const b = layoutTopologySld(TWO_STRING_TWO_BUS);
    expect(a).toEqual(b);
    expect(JSON.stringify(TWO_STRING_TWO_BUS)).toBe(before);
  });

  it("should draw every device and string exactly once", () => {
    expect(layout.rects).toHaveLength(12);
    const deviceLabels = [
      "S1 Battery isolator", "S1 Fuse", "S2 Battery isolator", "S2 Circuit breaker", "T1 Bus tie",
      "K1 Low-voltage disconnect", "C1 Changeover switch", "F1 Fuse", "F2 DC distribution", "F3 Circuit breaker",
    ];
    for (const text of [...deviceLabels, "S1 battery string", "S2 battery string"]) {
      expect(layout.labels.filter((l) => l.text === text)).toHaveLength(1);
    }
  });

  it("should draw one thick bar per bus with each string centred inside its own bar", () => {
    expect(bars).toHaveLength(TWO_STRING_TWO_BUS.buses.length);
    for (const bar of bars) expect(bar.points.every((q) => q.y === SLD_LEVEL_Y.bus)).toBe(true);
    const strings = layout.rects.filter((r) => r.style?.weight === "medium");
    expect(strings).toHaveLength(TWO_STRING_TWO_BUS.strings.length);
    for (const s of TWO_STRING_TWO_BUS.strings) {
      const x = labelX(`${s.id} battery string`);
      const rect = strings.find((r) => r.x + r.w / 2 === x);
      expect(rect).toBeDefined();
      expect(barOf({ x, y: SLD_LEVEL_Y.bus })).toBe(TWO_STRING_TWO_BUS.buses.findIndex((b) => b.id === s.bus));
    }
  });

  it("should place strings below the bus and load labels above it", () => {
    for (const r of layout.rects.filter((q) => q.style?.weight === "medium")) {
      expect(r.y + r.h).toBeLessThan(SLD_LEVEL_Y.bus);
    }
    for (const f of TWO_STRING_TWO_BUS.feeders) {
      const label = layout.labels.find((l) => l.text === `${f.id} ${f.load}`)!;
      expect(label.at.y).toBeGreaterThan(SLD_LEVEL_Y.bus);
    }
  });

  it("should run the bus-tie from B1's right bar end to B2's left bar end", () => {
    const tie = layout.polylines.find((p) => p.points.some((q) => q.y === SLD_LEVEL_Y.tie))!;
    expect(tie.points[0]).toEqual(bars[0].points[1]);
    expect(last(tie)).toEqual(bars[1].points[0]);
  });

  it("should feed the changeover from two different bus bars and feed F3 from its load rail", () => {
    const cx = labelX("C1 Changeover switch") - (H + 20);
    const inputs = layout.polylines.filter((p) =>
      last(p).y === SLD_LEVEL_Y.device - H && last(p).x >= cx - H && last(p).x <= cx + H);
    expect(inputs).toHaveLength(2);
    const fromBars = inputs.map((p) => barOf(p.points[0]));
    expect(fromBars.every((i) => i >= 0)).toBe(true);
    expect(new Set(fromBars).size).toBe(2);
    expect(riserTo("F3 Critical load").points[0].y).toBe(SLD_LEVEL_Y.loadRail);
  });

  it("should feed F1 through the LVD's load rail and F2 straight from its bus", () => {
    expect(riserTo("F1 Telecom load A").points[0].y).toBe(SLD_LEVEL_Y.loadRail);
    expect(riserTo("F2 Telecom load B").points[0].y).toBe(SLD_LEVEL_Y.bus);
  });

  it("should contain every rect corner, polyline vertex and label anchor in the extents", () => {
    const e = layout.extentsMm;
    const points = [
      ...layout.rects.flatMap((r) => [{ x: r.x, y: r.y }, { x: r.x + r.w, y: r.y + r.h }]),
      ...layout.polylines.flatMap((p) => p.points),
      ...layout.labels.map((l) => l.at),
    ];
    for (const q of points) {
      expect(q.x).toBeGreaterThanOrEqual(e.x);
      expect(q.x).toBeLessThanOrEqual(e.x + e.w);
      expect(q.y).toBeGreaterThanOrEqual(e.y);
      expect(q.y).toBeLessThanOrEqual(e.y + e.h);
    }
  });

  it("should lay out a topology at the limits with finite extents that fit the A3 drawable", () => {
    const limits = limitsTopology();
    expect(distributionTopologySchema.safeParse(limits).success).toBe(true);
    const e = layoutTopologySld(limits).extentsMm;
    expect([e.x, e.y, e.w, e.h].every(Number.isFinite)).toBe(true);
    // sheet-composer.ts:72-77: A3 drawable, 400 × 247 mm.
    const fit = fitToSheet({ widthMm: e.w, heightMm: e.h }, { widthPt: 400 * PT_PER_MM, heightPt: 247 * PT_PER_MM });
    expect(fit.overflow).toBe(false);
  });

  it("should draw only a bar, a string and its wire for a minimal topology", () => {
    const minimal: DistributionTopology = {
      buses: [{ id: "B1" }], strings: [{ id: "S1", bus: "B1" }], changeovers: [], feeders: [],
    };
    const out = layoutTopologySld(minimal);
    expect(out.rects).toHaveLength(1);
    expect(out.rects[0].style?.weight).toBe("medium");
    expect(out.polylines.filter((p) => p.style?.weight === "thick")).toHaveLength(1);
    expect(out.polylines.filter((p) => p.style?.weight !== "thick")).toHaveLength(1);
  });
});
