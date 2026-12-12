/**
 * EBATT-405 Sprint 4 — the additive `dc-charger` BOM line (spec §5 Sprint 3
 * test 1, plan §H row 2).
 *
 * Scenes are built with the REAL `bridgeCandidateToScene` + `applyChargerRole`
 * + `applyChargerEnvelope` rather than hand-rolled `SceneData` literals, so
 * these assertions bind the production chain end to end: a hand-written scene
 * could satisfy the BOM while the wiring that produces it does not.
 *
 * The load-bearing case is the pair — one line for an envelope scene, ZERO for
 * the clone scene — plus the battery BOM surviving. Emitting the charger via
 * `SceneData.dcSystem` would have passed the first assertion and silently
 * deleted every battery/cabinet/shelf line (bom-generator.ts's DC early
 * return); that is the regression this file exists to catch.
 */
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import {
  applyChargerEnvelope,
  applyChargerRole,
  type ChargerEnvelopeInputs,
} from "../sector-wiring";
import type { ChargerEnvelope } from "../charger-envelope";
import { bridgeCandidateToScene, type SceneData } from "@/lib/3d/spatial-bridge";
import { generateBom, type BomLineItem } from "@/lib/3d/bom-generator";
import type { CabinetTemplate } from "@/lib/3d/cabinet-templates";
import type { LayoutCandidate, BatteryPosition } from "@/lib/spatial/types";
import type { RoomAnalysis } from "../../../../generated/types";

const roomAnalysis: RoomAnalysis = {
  aspectRatio: 1.33,
  totalArea: 48,
  usableArea: 40,
  recommendedArrangement: "LINEAR",
  maxBatteryCount: 200,
};

const room = { length: 8, width: 6, height: 3 };

const cabinetTemplate: CabinetTemplate = {
  name: "Floor Standing Test",
  type: "floor_standing",
  width: 800,
  height: 2000,
  depth: 600,
  wall_thickness: 2,
};

const battery = { width: 200, height: 200, depth: 200 };

const envelope: ChargerEnvelope = {
  systemId: 12956,
  genericSystemId: "GEN-108V-750AH",
  heightMm: 2100,
  widthMm: 1800,
  depthMm: 600,
  description: "Floor-standing - IP 42-44",
  vendorDescription: "Eaton",
  reviewStatus: "unreviewed",
  dataVintage: "2019-2020",
  estimatedLandedCost: 40425,
  landedCostCurrency: "AUD",
  pick: { slot: "cheapest", chosen: false },
};

/** The same row with a current vintage: under the fixed clock its price is fresh. */
const freshEnvelope: ChargerEnvelope = { ...envelope, dataVintage: "2026" };

const inputs: ChargerEnvelopeInputs = { cabinetTemplate, battery };

function makeCandidate(positionCount: number): LayoutCandidate {
  const all: BatteryPosition[] = [
    { x: 1.5, y: 1.0, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 },
    { x: 3.0, y: 1.0, z: 0, rackId: "rack-1", rackIndex: 1, rowIndex: 0 },
    { x: 4.5, y: 1.0, z: 0, rackId: "rack-2", rackIndex: 2, rowIndex: 0 },
    { x: 6.0, y: 1.0, z: 0, rackId: "rack-3", rackIndex: 3, rowIndex: 0 },
  ];
  return {
    id: "layout-1",
    arrangement: "LINEAR",
    positions: all.slice(0, positionCount),
    rackCount: positionCount,
    requestedCount: positionCount,
    batteriesPerRow: positionCount,
    scores: {
      spaceUtilization: 0.6,
      accessibility: 0.8,
      compliance: 1.0,
      composite: 0.78,
    },
    effectiveRackWidth: 0.8,
    effectiveRackDepth: 0.6,
    violations: [],
    isValid: true,
  };
}

/** Cabinet-mode scene exactly as production builds it: N+1 slots, CHG-1 tagged. */
function cloneScene(positionCount: number, batteryCount: number): SceneData {
  return applyChargerRole(
    bridgeCandidateToScene(
      makeCandidate(positionCount),
      room,
      battery,
      batteryCount,
      roomAnalysis,
      cabinetTemplate,
    ),
    true,
  );
}

const chargerLines = (items: BomLineItem[]): BomLineItem[] =>
  items.filter((i) => i.category === "dc-charger");

const lineOf = (items: BomLineItem[], category: string): BomLineItem | undefined =>
  items.find((i) => i.category === category);

describe("charger-envelope BOM line (EBATT-405 Sprint 4)", () => {
  // EBATT-709 A8: the provenance rule reads a clock; pin it so "2026" is a current vintage.
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-14T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("should emit exactly one dc-charger line for an envelope scene", () => {
    const scene = applyChargerEnvelope(cloneScene(4, 40), envelope, inputs);
    const lines = chargerLines(generateBom(scene).lineItems);

    expect(lines).toHaveLength(1);
    expect(lines[0].model).toBe("GEN-108V-750AH");
    expect(lines[0].quantity).toBe(1);
    // W × D × H mm, matching the DC branch's enclosure lines.
    expect(lines[0].dimensions).toBe("1800 × 600 × 2100 mm");
    expect(lines[0].weightKg).toBeNull();
  });

  it("should carry the enclosure description, indicative price and provenance verbatim", () => {
    // A current-vintage row: the price is still shown.
    const scene = applyChargerEnvelope(cloneScene(4, 40), freshEnvelope, inputs);
    const line = chargerLines(generateBom(scene).lineItems)[0];

    expect(line.description).toContain("Floor-standing - IP 42-44");
    expect(line.description).toContain("40,425 AUD");
    expect(line.description).toContain("INDICATIVE");
    // Never upgraded — the catalog is entirely `unreviewed`, vintage 2026 here.
    expect(line.description).toContain("2026, unreviewed");
  });

  it("should attribute the price to the SYSTEM, never to the charger enclosure", () => {
    const scene = applyChargerEnvelope(cloneScene(4, 40), freshEnvelope, inputs);
    const line = chargerLines(generateBom(scene).lineItems)[0];

    // `estimatedLandedCost` is engine.ts's `system.totalPrice * …` for a whole
    // dc_systems row (charger AND battery enclosure). The line names the source
    // system and says outright that the figure is not this cubicle's price —
    // otherwise a procurement reader prices one charger at 40,425 AUD.
    expect(line.description).toContain("Eaton DC system");
    expect(line.description).toContain("WHOLE-SYSTEM landed cost");
    expect(line.description).toContain("not this enclosure alone");
    // The bare "<price> landed" attribution that said the opposite is gone.
    expect(line.description).not.toMatch(/40,425 AUD landed/);
  });

  it("should say so rather than invent a price when the catalog row has none", () => {
    const priceless: ChargerEnvelope = {
      ...envelope,
      estimatedLandedCost: null,
      landedCostCurrency: null,
    };
    const scene = applyChargerEnvelope(cloneScene(4, 40), priceless, inputs);
    const line = chargerLines(generateBom(scene).lineItems)[0];

    expect(line.description).toContain("price on request (2019-2020, unreviewed)");
    expect(line.description).not.toContain("INDICATIVE");
    expect(line.description).not.toContain("null");
    // No price means no price claim of any kind, system-level or otherwise.
    expect(line.description).not.toContain("landed cost");
  });

  // EBATT-709 case 7/8: OD-37 at read time — an aged price is withheld even though it is stored.
  it("should withhold an aged catalogue price rather than print it", () => {
    const scene = applyChargerEnvelope(cloneScene(4, 40), envelope, inputs);
    const line = chargerLines(generateBom(scene).lineItems)[0];

    expect(line.description).toContain(
      "from the Eaton DC system, price on request (2019-2020, unreviewed)",
    );
    expect(line.description).not.toContain("40,425");
    expect(line.description).not.toContain("INDICATIVE");
    expect(line.description).not.toContain("WHOLE-SYSTEM");
  });

  it("should emit ZERO dc-charger lines for the clone scene (no accepted DC system)", () => {
    const scene = cloneScene(4, 40);
    const bom = generateBom(scene);

    expect(scene.chargerEnvelope).toBeUndefined();
    expect(chargerLines(bom.lineItems)).toHaveLength(0);
    // No vendor copy anywhere on the fallback path (claim↔effect parity).
    expect(bom.lineItems.some((i) => i.description.includes("INDICATIVE"))).toBe(
      false,
    );
  });

  it("should keep the whole battery BOM intact beside the charger line", () => {
    const clone = cloneScene(4, 40);
    const scene = applyChargerEnvelope(clone, envelope, inputs);
    const bom = generateBom(scene);

    // The dcSystem early-return hazard: it would have returned DC lines only
    // and `totalBatteries: 0`.
    expect(lineOf(bom.lineItems, "cabinet")).toBeDefined();
    expect(lineOf(bom.lineItems, "battery")).toBeDefined();
    expect(lineOf(bom.lineItems, "shelf")).toBeDefined();
    expect(lineOf(bom.lineItems, "dc-system")).toBeUndefined();
    expect(bom.totalBatteries).toBe(generateBom(clone).totalBatteries);
    expect(bom.totalBatteries).toBe(40);
    // Cabinet line counts battery cabinets only; the enclosure has its own line.
    expect(lineOf(bom.lineItems, "cabinet")?.quantity).toBe(
      scene.cabinets.length - 1,
    );
    expect(bom.totalCabinets).toBe(scene.cabinets.length);
  });

  it("should emit no charger line for a scene carrying no charger role at all", () => {
    const scene = bridgeCandidateToScene(
      makeCandidate(4),
      room,
      battery,
      40,
      roomAnalysis,
      cabinetTemplate,
    );
    expect(chargerLines(generateBom(scene).lineItems)).toHaveLength(0);
  });

  // EBATT-768 (#689) cases 9-11: the line says which recommendation it shows and whether it was sent.
  it("should end the line with the sent smallest system when the choice named it (case 9)", () => {
    const chosen: ChargerEnvelope = { ...envelope, pick: { slot: "smallest", chosen: true } };
    const scene = applyChargerEnvelope(cloneScene(4, 40), chosen, inputs);
    const line = chargerLines(generateBom(scene).lineItems)[0];

    expect(line.description.endsWith("; the smallest system sent to the studio")).toBe(true);
  });

  it("should say the saved result records no Send-to-Studio choice for an aged, unchosen cheapest pick (case 10)", () => {
    const scene = applyChargerEnvelope(cloneScene(4, 40), envelope, inputs);
    const line = chargerLines(generateBom(scene).lineItems)[0];

    expect(line.description).toBe(
      "Floor-standing - IP 42-44 — from the Eaton DC system, price on request (2019-2020, unreviewed); " +
        "the cheapest system of the saved result, which records no Send-to-Studio choice",
    );
    expect(line.description).not.toContain("sent to the studio");
  });

  it("should keep the whole-system price attribution and append the chosen pick on a fresh price (case 11)", () => {
    const chosen: ChargerEnvelope = { ...freshEnvelope, pick: { slot: "cheapest", chosen: true } };
    const scene = applyChargerEnvelope(cloneScene(4, 40), chosen, inputs);
    const line = chargerLines(generateBom(scene).lineItems)[0];

    expect(line.description).toContain("WHOLE-SYSTEM landed cost");
    expect(line.description).toContain("INDICATIVE");
    expect(line.description.endsWith("; the cheapest system sent to the studio")).toBe(true);
  });
});
