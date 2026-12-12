// @vitest-environment jsdom
/**
 * EBATT-597 Sprint 3: equipment BOM lines, review badges and the rectifier design-aid note.
 * Non-equipment BOM byte-identity is proven by the unedited scene-golden.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, render } from "@testing-library/react";
import BomPanel from "../BomPanel";
import { bomToCsv, generateBom, type BomLineItem } from "@/lib/3d/bom-generator";
import { bomToCsv as bomToCsvLines, equipmentBom, INDICATIVE_ENVELOPE_LABEL } from "@/lib/3d/bom-lines";
import { bridgeEquipmentElevationToScene } from "@/lib/3d/equipment-scene-bridge";
import type { SceneData } from "@/lib/3d/scene-types";
import type { LayoutCandidate } from "@/lib/spatial/types";
import type { RackDataGap, RackSlot } from "@/lib/calculations/shared/ru-slotting-types";
import {
  DESIGN_AID_NOTE,
  RECTIFIER_DESIGN_AID_NOTE,
} from "@/lib/calculations/shared/reference-only-parameters";
import goldensJson from "@/lib/3d/__tests__/fixtures/scene-goldens.json";
import { G1_SLOTS, makeElevation, P, ROWS, WALL_SLOTS } from "./equipment-rack-fixtures";

const OWNER_LITERAL =
  "Design aid only — not the procurement figure. The module count comes from the rectification kW you entered (continuous DC load plus battery recharge allowance); confirm rectifier sizing and module selection with the vendor before procurement.";
const NON_EQUIPMENT_CATEGORIES = new Set<string>([
  "dc-system", "dc-charger", "dc-battery-enclosure", "cabinet", "battery", "shelf", "frame", "seismic-kit",
]);
const goldens = goldensJson as unknown as Record<string, { scene: SceneData }>;

/** Same candidate/analysis literals as the fixtures module's `equipmentUnit`, but the whole scene. */
function equipmentScene(profileId: string, slots: RackSlot[], freeRu: number, gaps: RackDataGap[] = []): SceneData {
  const candidate: LayoutCandidate = {
    id: "layout-eq-1", arrangement: "LINEAR",
    positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
    rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
    scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
    effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
  };
  return bridgeEquipmentElevationToScene(
    candidate, { length: 8, width: 6, height: 3 }, { ...makeElevation(profileId, slots, freeRu), dataGaps: gaps },
    P(profileId), ROWS,
    { aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20 },
  );
}

const g1Wall = (): SceneData => equipmentScene("wall-12u-600", G1_SLOTS, 8);
const g1Floor = (): SceneData => equipmentScene("floor-24u-600", G1_SLOTS, 20);
const wall = (gaps: RackDataGap[] = []): SceneData => equipmentScene("wall-12u-600", WALL_SLOTS, 10, gaps);
const row = (id: string): (typeof ROWS)[number] => {
  const r = ROWS.find((x) => x.id === id);
  if (!r) throw new Error(`no fixture row ${id}`);
  return r;
};
const lineAt = (lines: BomLineItem[], ru: number): BomLineItem => {
  const l = lines.find((x) => /at RU (\d+)/.exec(x.description)?.[1] === String(ru));
  if (!l) throw new Error(`no line at RU ${ru}`);
  return l;
};

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("equipment BOM lines (EBATT-597 Sprint 3)", () => {
  it.each([["wall-12u-600", g1Wall], ["floor-24u-600", g1Floor]])(
    "should emit one equipment-component line per G1 slot, top-down, on %s",
    (_profile, build) => {
      const { lineItems } = generateBom(build());
      expect(lineItems).toHaveLength(3);
      expect(lineItems.every((l) => l.category === "equipment-component")).toBe(true);
      expect(lineItems.map((l) => /at RU (\d+)/.exec(l.description)?.[1])).toEqual(["12", "10", "9"]);
      lineItems.forEach((l, i) => {
        expect(l.quantity).toBe(1);
        expect(l.model).toBe(row(G1_SLOTS[i].componentId).model_number);
      });
    },
  );

  it("should label every line Indicative (envelope) and carry each row's own review status", () => {
    expect(INDICATIVE_ENVELOPE_LABEL).toBe("Indicative (envelope)");
    for (const [scene, slots] of [[g1Wall(), G1_SLOTS], [wall(), WALL_SLOTS]] as const) {
      const { lineItems } = generateBom(scene);
      lineItems.forEach((l, i) => {
        expect(l.description).toContain(INDICATIVE_ENVELOPE_LABEL);
        expect(l.reviewStatus).toBe(row(slots[i].componentId).review_status);
      });
    }
    // Per-row, not constant: the wall fixture mixes verified and unreviewed rows.
    expect(generateBom(wall()).lineItems.map((l) => l.reviewStatus)).toEqual(["verified", "unreviewed"]);
  });

  it("should carry module fill on the sub-rack line only", () => {
    const g1 = generateBom(g1Wall()).lineItems;
    const fp2 = lineAt(g1, 9);
    expect(fp2.modulesFitted).toBe(4);
    expect(fp2.moduleSlots).toBe(4);
    expect(fp2.description).toContain("4 of 4 module positions fitted");
    for (const l of [lineAt(g1, 12), lineAt(g1, 10)]) {
      expect("modulesFitted" in l).toBe(false);
      expect("moduleSlots" in l).toBe(false);
    }
    const shelf = lineAt(generateBom(wall()).lineItems, 11);
    expect([shelf.modulesFitted, shelf.moduleSlots]).toEqual([5, 6]);
    expect(shelf.description).toContain("5 of 6 module positions fitted");
  });

  it("should format envelope dimensions and never guess weight", () => {
    const g1 = generateBom(g1Wall()).lineItems;
    expect(lineAt(g1, 12).dimensions).toBe("483 × 250 × 44 mm");
    expect(lineAt(g1, 10).dimensions).toBe("483 × 300 × 89 mm");
    expect(lineAt(g1, 9).dimensions).toBe("483 × 350 × 44 mm");
    const dist = lineAt(generateBom(wall()).lineItems, 12);
    expect(dist.model).toBe("test-dist-gaps-1u");
    expect(dist.dimensions).toBeNull();
    expect([...g1, dist].every((l) => l.weightKg === null)).toBe(true);
  });

  it("should total one cabinet, no batteries/shelves, wall footprint 0 and floor w × d", () => {
    const w = generateBom(g1Wall());
    expect([w.totalCabinets, w.totalBatteries, w.totalShelves, w.totalFootprintM2]).toEqual([1, 0, 0, 0]);
    const floorScene = g1Floor();
    const unit = floorScene.cabinets[0];
    if (unit.kind !== "equipmentRack") throw new Error("expected equipmentRack");
    expect(unit.elevation.wallMounted).toBe(false);
    expect(generateBom(floorScene).totalFootprintM2).toBeCloseTo(unit.elevation.widthM * unit.elevation.depthM, 9);
  });

  it("should report the summary weight, or null when a weight_kg gap makes it partial", () => {
    expect(generateBom(wall()).totalWeightKg).toBe(21.5);
    expect(generateBom(wall([{ componentId: "test-dist-gaps-1u", field: "weight_kg" }])).totalWeightKg).toBeNull();
    expect(generateBom(wall([{ componentId: "test-dist-gaps-1u", field: "depth_mm" }])).totalWeightKg).toBe(21.5);
  });

  it("should not take the dc branch or reach the cabinet path for an equipment scene", () => {
    const scene = g1Floor();
    expect(scene.dcSystem).toBeUndefined();
    expect(generateBom(scene).lineItems.some((l) => NON_EQUIPMENT_CATEGORIES.has(l.category))).toBe(false);
  });

  it("should return null from equipmentBom for every committed P3 golden scene", () => {
    const entries = Object.entries(goldens);
    expect(entries.length).toBeGreaterThan(0);
    for (const [id, g] of entries) {
      expect(g.scene.cabinets.length, id).toBeGreaterThan(0);
      expect(equipmentBom(g.scene), id).toBeNull();
    }
  });

  it("should re-export the same bomToCsv and emit one row per equipment line", () => {
    expect(bomToCsv).toBe(bomToCsvLines);
    const csv = bomToCsv(generateBom(g1Wall()));
    expect(csv.split("\n").filter((r) => r.startsWith("equipment-component,"))).toHaveLength(3);
  });
});

describe("BomPanel equipment rendering (EBATT-597 Sprint 3)", () => {
  // First in the block: React may dedupe a key warning after the first render of a component.
  it("should not warn about duplicate keys for a multi-line equipment BOM", () => {
    const spy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    render(<BomPanel sceneData={g1Floor()} />);
    const keyWarnings = spy.mock.calls.filter((c) => /same key|unique "key"/.test(String(c[0])));
    expect(keyWarnings).toHaveLength(0);
  });

  it("should render Equipment rows, per-line review badges, sizing and the rectifier note once", () => {
    const scene = g1Wall();
    const lines = generateBom(scene).lineItems;
    const { container, getByTestId, getAllByTestId, queryAllByTestId } = render(<BomPanel sceneData={scene} />);
    const cells = Array.from(container.querySelectorAll("td")).filter((td) => td.textContent === "Equipment");
    expect(cells).toHaveLength(3);
    expect(getAllByTestId("bom-review-badge").map((b) => b.textContent)).toEqual(lines.map((l) => l.reviewStatus));
    expect(getByTestId("bom-equipment-sizing").textContent).toContain("Rectifier modules 4 in 1 sub-rack · 8 kW installed");
    expect(getByTestId("bom-design-aid-note").textContent).toBe(RECTIFIER_DESIGN_AID_NOTE);
    const text = container.textContent ?? "";
    expect(text.split(RECTIFIER_DESIGN_AID_NOTE)).toHaveLength(2);
    expect(text).not.toContain(DESIGN_AID_NOTE);
    expect(queryAllByTestId("bom-data-gap")).toHaveLength(0);
  });

  it("should render one data-gap row per RackDataGap", () => {
    const { getAllByTestId } = render(
      <BomPanel sceneData={wall([{ componentId: "test-dist-gaps-1u", field: "weight_kg" }])} />,
    );
    expect(getAllByTestId("bom-data-gap").map((p) => p.textContent)).toEqual([
      "Data gap: test-dist-gaps-1u has no weight_kg",
    ]);
  });

  it("should render none of the equipment surfaces for a P3 cabinet golden", () => {
    const { queryByTestId } = render(<BomPanel sceneData={goldens["cabinet-charger-clone"].scene} />);
    expect(queryByTestId("bom-design-aid-note")).toBeNull();
    expect(queryByTestId("bom-review-badge")).toBeNull();
    expect(queryByTestId("bom-equipment-sizing")).toBeNull();
  });

});

describe("RECTIFIER_DESIGN_AID_NOTE (owner ruling 2026-10-05)", () => {
  it("should equal the owner's literal and carry no IEEE 485 token", () => {
    expect(RECTIFIER_DESIGN_AID_NOTE).toBe(OWNER_LITERAL);
    expect(RECTIFIER_DESIGN_AID_NOTE).toContain("—");
    expect(RECTIFIER_DESIGN_AID_NOTE).toMatch(/design aid/i);
    expect(RECTIFIER_DESIGN_AID_NOTE).toMatch(/not the procurement figure/i);
    expect(RECTIFIER_DESIGN_AID_NOTE).not.toMatch(/IEEE|485/);
  });
});
