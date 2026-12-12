import { describe, it, expect } from "vitest";
import { data } from "@/lib/3d/fixtures/optimal";
import { projectCabinet } from "../project-cabinet";

// Fixture facts (optimal.ts): cabinet 600W x 600H x 400D, wall 0, battery
// 137w x 213h x 228d, clearances side/rear 25, above_terminals 85, gap 5,
// shelf_thickness 35 -> tier pitch 333; 2 shelves x 2 cols x 1 row.

describe("projectCabinet", () => {
  it("projects the fixture into front/side/top with contract extents and shelf-line counts", () => {
    const { front, side, top } = projectCabinet(data);

    // Geometry Contract: extents are the bbox over rects + polylines only
    // (dimLines excluded). Front geometry tops out at the 600 mm outline;
    // the side view's upper terminal band (546 + 85) reaches 631.
    expect(front.extentsMm).toEqual({ x: 0, y: 0, w: 600, h: 600 });
    expect(side.extentsMm).toEqual({ x: 0, y: 0, w: 400, h: 631 });
    expect(top.extentsMm).toEqual({ x: 0, y: 0, w: 600, h: 400 });

    // One shelf line per occupied shelf (= shelves_containing_blocks).
    expect(front.polylines).toHaveLength(data.layout.shelves_containing_blocks);
    expect(side.polylines).toHaveLength(data.layout.shelves_containing_blocks);
    expect(front.polylines[1]).toEqual({
      points: [
        { x: 0, y: 333 },
        { x: 600, y: 333 },
      ],
    });

    // Geometry-only views: composer-owned fields absent.
    for (const view of [front, side, top]) {
      expect(view.viewport).toBeUndefined();
      expect(view.scaleDenominator).toBeUndefined();
      expect(view.hatches).toEqual([]);
      expect(view.symbols).toEqual([]);
    }
  });

  it("emits selected_num_blocks_width x selected_num_blocks_depth footprints in the top view", () => {
    const { top } = projectCabinet(data);
    const footprints = top.rects.filter(
      (r) => r.w === data.battery.width && r.h === data.battery.depth,
    );
    expect(footprints).toHaveLength(
      data.layout.selected_num_blocks_width *
        data.layout.selected_num_blocks_depth,
    );
    // Row-major from the side/rear clearances, wall 0.
    expect(footprints).toEqual([
      { x: 25, y: 25, w: 137, h: 228 },
      { x: 167, y: 25, w: 137, h: 228 },
    ]);
    expect(top.rects).toHaveLength(3); // outline + 2 footprints (wall 0: no inner rect)
  });

  it("is deterministic: two calls on the same fixture are deep-equal", () => {
    expect(projectCabinet(data)).toEqual(projectCabinet(data));
  });

  it("ignores systemData.project: mutating created/edited leaves output unchanged", () => {
    const mutated = structuredClone(data);
    mutated.project.created = "1999-01-01 00:00:00";
    mutated.project.edited = "2222-12-31 23:59:59";
    expect(projectCabinet(mutated)).toEqual(projectCabinet(data));
  });

  it("dimensions the terminal clearance at tier 1 on both elevations", () => {
    const { front, side } = projectCabinet(data);
    for (const view of [front, side]) {
      expect(
        view.dimLines.some(
          (d) =>
            d.axis === "vertical" &&
            d.tier === 1 &&
            d.valueMm === data.clearances.above_terminals,
        ),
      ).toBe(true);
    }
  });

  it("keeps every fixture span at its start tier (D2: no spurious promotion) with block-width and overall dims", () => {
    const { front } = projectCabinet(data);
    const horizontal = front.dimLines.filter((d) => d.axis === "horizontal");

    expect(
      horizontal.some((d) => d.tier === 1 && d.valueMm === data.battery.width),
    ).toBe(true);
    expect(
      horizontal.some((d) => d.tier === 2 && d.valueMm === data.cabinet.width),
    ).toBe(true);

    // Exactly the two overalls (one per axis) sit at tier 2; every feature
    // span stays at tier 1 and nothing reaches tier 3.
    const tier2 = front.dimLines.filter((d) => d.tier === 2);
    expect(tier2.map((d) => [d.axis, d.valueMm])).toEqual([
      ["horizontal", 600],
      ["vertical", 666], // fixture is internally over-height (2 x 333), see plan R3
    ]);
    expect(
      front.dimLines.every((d) => d.tier === 1 || d.tier === 2),
    ).toBe(true);
  });

  it("adds labelled reservation bands to the front view only, and none when omitted", () => {
    const projection = projectCabinet(data, {
      plinthMm: 80,
      topVentMm: 50,
      electronicsMm: 120,
    });
    const bare = projectCabinet(data);

    const bands = projection.front.rects.slice(bare.front.rects.length);
    expect(bands).toEqual([
      { x: 0, y: 0, w: 600, h: 80, style: { dash: "dashed", weight: "thin" } },
      { x: 0, y: 80, w: 600, h: 120, style: { dash: "dashed", weight: "thin" } },
      { x: 0, y: 550, w: 600, h: 50, style: { dash: "dashed", weight: "thin" } },
    ]);
    expect(projection.front.labels).toEqual([
      { at: { x: 300, y: 40 }, text: "PLINTH", anchor: "middle" },
      { at: { x: 300, y: 140 }, text: "ELECTRONICS", anchor: "middle" },
      { at: { x: 300, y: 575 }, text: "TOP VENT", anchor: "middle" },
    ]);

    // Side and top stay band-free.
    expect(projection.side).toEqual(bare.side);
    expect(projection.top).toEqual(bare.top);

    // Omitting the param yields zero reservation rects/labels.
    expect(bare.front.labels).toEqual([]);
    expect(bare.front.rects).toHaveLength(5); // outline + 4 blocks
  });

  it("draws shelves x cols block rects in front and never emits a zero-length DimLine (tick dedupe)", () => {
    const projection = projectCabinet(data);
    const blocks = projection.front.rects.filter(
      (r) => r.w === data.battery.width && r.h === data.battery.height,
    );
    expect(blocks).toHaveLength(
      data.layout.shelves_containing_blocks *
        data.layout.selected_num_blocks_width,
    );
    for (const view of [projection.front, projection.side, projection.top]) {
      for (const dim of view.dimLines) {
        expect(dim.valueMm).toBeGreaterThan(0);
      }
    }
  });
});
