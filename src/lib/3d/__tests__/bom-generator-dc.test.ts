import { describe, it, expect } from "vitest";
import { generateBom, bomToCsv } from "../bom-generator";
import type {
  DcEnclosureSceneInfo,
  DcSystemSceneSummary,
  SceneData,
} from "../spatial-bridge";
import type { BatterySystemData } from "../battery-system-schema";

/** Row-12956 enclosures (migration 0064 — the dc-scene-bridge.test.ts
 *  literals): charger 2100/1800/600 H/W/D, battery enclosure 2100/1200/600. */
const chargerEnc: DcEnclosureSceneInfo = {
  role: "charger", heightMm: 2100, widthMm: 1800, depthMm: 600,
  description: "Floor-standing - IP 42-44",
};
const batteryEnc: DcEnclosureSceneInfo = {
  role: "battery", heightMm: 2100, widthMm: 1200, depthMm: 600,
  description: "Floor-standing - IP42-44",
};

/** Literal SceneData mirroring bridgeDcCandidateToScene output (plan D2).
 *  The DC branch reads only scene.dcSystem + scene.cabinets.length, so each
 *  cabinet's data is stubbed (plan D1). */
function makeDcScene(
  enclosures: DcEnclosureSceneInfo[],
  cabinetCount: number,
): SceneData {
  const dcSystem: DcSystemSceneSummary = {
    systemId: 12956, genericSystemId: "GEN-108V-750AH",
    vendorDescription: "Eaton", enclosures,
    estimatedLandedCost: 40425, landedCostCurrency: "AUD",
    typicalHeatLoadW: 1234, reviewStatus: "unreviewed",
    dataVintage: "2019-2020", priceIndicative: true,
  };
  return {
    room: { length: 8, width: 6, height: 3 },
    cabinets: Array.from({ length: cabinetCount }, (_, i) => ({
      kind: "dcEnclosure" as const, role: enclosures[i]?.role ?? "battery",
      position: { x: i * 3, y: 0, z: 0 }, rotation: 0,
      data: {} as unknown as BatterySystemData,
      isCompliant: true, violations: [], rackId: `rack-${i}`, batteryCount: 0,
    })),
    roomAnalysis: {} as SceneData["roomAnalysis"],
    bestCandidateId: "layout-dc-1",
    dcSystem,
  };
}

/** Minimal legacy cabinet fixture — only the fields the cabinet path reads
 *  (plan D3): no dcSystem, no rack ⇒ must take today's cabinet branch. */
function makeLegacyScene(): SceneData {
  const data = {
    cabinet: { cabinet_type: "Telecom-48V", width: 0.8, depth: 0.6, height: 2.1 },
    battery: { name: "MR2-600-MAX", width: 0.187, depth: 0.158, height: 0.345 },
    charger_cabinet: { charger_cabinet_actual_battery_shelves: 3 },
  } as unknown as BatterySystemData;
  return {
    room: { length: 5, width: 4, height: 3 },
    cabinets: [{
      kind: "cabinet",
      position: { x: 0, y: 0, z: 0 }, rotation: 0, data,
      isCompliant: true, violations: [], rackId: "r0", batteryCount: 4,
    }],
    roomAnalysis: {} as SceneData["roomAnalysis"],
    bestCandidateId: "c1",
  };
}

describe("generateBom — DC scenes (EBATT-306 Sprint 3)", () => {
  it("should emit dc-system / dc-charger / dc-battery-enclosure lines with W × D × H mm dims for a two-enclosure scene", () => {
    const bom = generateBom(makeDcScene([chargerEnc, batteryEnc], 2));

    expect(bom.lineItems).toHaveLength(3);
    expect(bom.lineItems.map((i) => i.category)).toEqual([
      "dc-system", "dc-charger", "dc-battery-enclosure",
    ]);
    expect(bom.lineItems.map((i) => i.model)).toEqual([
      "GEN-108V-750AH", "GEN-108V-750AH", "GEN-108V-750AH",
    ]);
    expect(bom.lineItems.map((i) => i.quantity)).toEqual([1, 1, 1]);
    expect(bom.lineItems[0].dimensions).toBeNull();
    expect(bom.lineItems[1].dimensions).toBe("1800 × 600 × 2100 mm");
    expect(bom.lineItems[2].dimensions).toBe("1200 × 600 × 2100 mm");
  });

  it("should embed the indicative-flagged landed cost in the dc-system description byte-exact (§2.7 phase gate)", () => {
    const bom = generateBom(makeDcScene([chargerEnc, batteryEnc], 2));

    // em-dash U+2014, middot U+00B7, ASCII-hyphen vintage (plan D4).
    expect(bom.lineItems[0].description).toBe(
      "Eaton DC system — 40,425 AUD landed (INDICATIVE · 2019-2020, unreviewed)",
    );
  });

  it("should emit 2 lines with no dc-battery-enclosure for a single-enclosure scene, empty charger description falling back", () => {
    const bom = generateBom(makeDcScene([{ ...chargerEnc, description: "" }], 1));

    expect(bom.lineItems).toHaveLength(2);
    expect(bom.lineItems.map((i) => i.category)).toEqual(["dc-system", "dc-charger"]);
    expect(bom.lineItems[1].description).toBe("Charger enclosure");
    expect(bom.lineItems[1].dimensions).toBe("1800 × 600 × 2100 mm");
  });

  it("should total 0 batteries / 0 shelves / null weight and sum enclosure footprints (plan D6)", () => {
    const bom = generateBom(makeDcScene([chargerEnc, batteryEnc], 2));

    expect(bom.totalCabinets).toBe(2);
    expect(bom.totalBatteries).toBe(0);
    expect(bom.totalShelves).toBe(0);
    expect(bom.totalWeightKg).toBeNull();
    // (1800×600 + 1200×600) / 1e6 = 1.8 m²
    expect(bom.totalFootprintM2).toBeCloseTo(1.8, 6);
  });

  it("should quote the comma-bearing dc-system description in CSV (RFC 4180) and pass dims cells through unquoted", () => {
    const bom = generateBom(
      makeDcScene([chargerEnc, { ...batteryEnc, description: "" }], 2),
    );
    const lines = bomToCsv(bom).split("\n");

    expect(lines[1]).toBe(
      'dc-system,GEN-108V-750AH,"Eaton DC system — 40,425 AUD landed (INDICATIVE · 2019-2020, unreviewed)",1,N/A,N/A',
    );
    expect(lines[2]).toBe(
      "dc-charger,GEN-108V-750AH,Floor-standing - IP 42-44,1,1800 × 600 × 2100 mm,N/A",
    );
    // Empty catalog description → role-label fallback (battery case).
    expect(lines[3]).toBe(
      "dc-battery-enclosure,GEN-108V-750AH,Battery enclosure,1,1200 × 600 × 2100 mm,N/A",
    );
  });

  it("should leave a dcSystem-less cabinet scene on the legacy path with zero dc-* categories (plan D3 regression guard)", () => {
    const bom = generateBom(makeLegacyScene());

    expect(bom.lineItems.map((i) => i.category)).toEqual(["cabinet", "battery", "shelf"]);
    expect(bom.lineItems.some((i) => i.category.startsWith("dc-"))).toBe(false);
  });

  it("should print price on request when the summary carries no price (EBATT-709 A2)", () => {
    const scene = makeDcScene([chargerEnc, batteryEnc], 2);
    scene.dcSystem = {
      ...scene.dcSystem!, estimatedLandedCost: null, landedCostCurrency: null,
    };

    const bom = generateBom(scene);

    expect(bom.lineItems[0].description).toBe(
      "Eaton DC system — price on request (2019-2020, unreviewed)",
    );
    expect(bomToCsv(bom).split("\n")[1]).toBe(
      'dc-system,GEN-108V-750AH,"Eaton DC system — price on request (2019-2020, unreviewed)",1,N/A,N/A',
    );
  });
});
