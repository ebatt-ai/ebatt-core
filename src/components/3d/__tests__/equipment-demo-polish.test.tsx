// @vitest-environment jsdom
/**
 * EBATT-601 Sprint 2: the rectifier-module BOM line (table, Copy, CSV), the system-controller
 * advisory, and LayoutResultsPanel's `roomAnalysisHidden` prop (spec §5 tests 6-15).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render } from "@testing-library/react";
import BomPanel from "../BomPanel";
import LayoutResultsPanel from "@/app/room-layout-3d/LayoutResultsPanel";
import { bomToCsv, generateBom } from "@/lib/3d/bom-generator";
import { equipmentBomLines, rectifierModuleBomLine } from "@/lib/3d/bom-lines";
import { bridgeEquipmentElevationToScene, type EquipmentDerivedDemand } from "@/lib/3d/equipment-scene-bridge";
import type { EquipmentRackSceneData, EquipmentRackSceneSummary, SceneData } from "@/lib/3d/scene-types";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { RackElevation, RackSlot } from "@/lib/calculations/shared/ru-slotting-types";
import { SYSTEM_CONTROLLER_ADVISORY } from "@/lib/calculations/shared/reference-only-parameters";
import goldensJson from "@/lib/3d/__tests__/fixtures/scene-goldens.json";
import { G1_SLOTS, makeElevation, P, ROWS, WALL_SLOTS } from "./equipment-rack-fixtures";

const goldens = goldensJson as unknown as Record<string, { scene: SceneData }>;

/** Same candidate/analysis literals as equipment-rack-fixtures.ts `equipmentUnit`. */
const CANDIDATE: LayoutCandidate = {
  id: "layout-eq-1", arrangement: "LINEAR",
  positions: [{ x: 1, y: 1, z: 0, rackId: "rack-0", rackIndex: 0, rowIndex: 0 }],
  rackCount: 1, requestedCount: 1, batteriesPerRow: 1,
  scores: { spaceUtilization: 0.1, accessibility: 1, compliance: 1, composite: 0.64 },
  effectiveRackWidth: 0.6, effectiveRackDepth: 0.45, violations: [], isValid: true,
};
const ANALYSIS: LayoutOptimizationResult["roomAnalysis"] = {
  aspectRatio: 1.33, totalArea: 48, usableArea: 40, recommendedArrangement: "LINEAR", maxBatteryCount: 20,
};

function bridge(
  el: RackElevation, profileId: string, rows: PowerComponentInput[], derived?: EquipmentDerivedDemand,
): SceneData {
  return bridgeEquipmentElevationToScene(
    CANDIDATE, { length: 8, width: 6, height: 3 }, el, P(profileId), rows, ANALYSIS, derived,
  );
}

function fixtureRow(id: string): PowerComponentInput {
  const r = ROWS.find((x) => x.id === id);
  if (!r) throw new Error(`no fixture row ${id}`);
  return r;
}

/** Mirrors the 0080 seed row (migrations/0080_power-components-seed.sql:27); identity only. */
const FLATPACK_S_1000: PowerComponentInput = {
  ...fixtureRow("eltek-flatpack2-48-2000-he"),
  id: "eltek-flatpack-s-48-1000-he", model_number: "241122.105",
  name: "Flatpack S 48/1000 HE rectifier module", series: "Flatpack S",
};
const TWO_SHELVES: RackSlot[] = [
  { startRu: 12, ruHeight: 1, componentId: "test-shelf-agnostic-1u-6pos", componentType: "subrack", label: "shelf", quantity: 1, modulesFitted: 6 },
  { startRu: 11, ruHeight: 1, componentId: "test-shelf-agnostic-1u-6pos", componentType: "subrack", label: "shelf", quantity: 1, modulesFitted: 1 },
];
const DERIVED: EquipmentDerivedDemand = { moduleComponentId: "eltek-flatpack-s-48-1000-he", redundancy: "n+1" };

function demoScene(moduleCount = 7, subrackCount = 2): SceneData {
  return bridge(
    { ...makeElevation("wall-12u-600", TWO_SHELVES, 10), moduleCount, subrackCount, rectifierKwInstalled: moduleCount },
    "wall-12u-600", [...ROWS, FLATPACK_S_1000], DERIVED,
  );
}

function elevationOf(scene: SceneData): EquipmentRackSceneData {
  const [u] = scene.cabinets;
  if (u?.kind !== "equipmentRack") throw new Error("expected an equipmentRack unit");
  return u.elevation;
}

function summaryOf(scene: SceneData): EquipmentRackSceneSummary {
  if (!scene.equipmentRack) throw new Error("expected an equipmentRack summary");
  return scene.equipmentRack;
}

/** A G1 floor equipment scene bridged WITHOUT derived demand (every pre-EBATT-601 caller). */
const noDerivedScene = (): SceneData => bridge(makeElevation("floor-24u-600", G1_SLOTS, 20), "floor-24u-600", ROWS);

const DEMO_DESC = "Rectifier module: Flatpack S 48/1000 HE rectifier module — 7 fitted (n+1) across 2 sub-racks";
/** Spec §4.5 literal, typed out here so test 14 is a real byte-for-byte check. */
const ADVISORY_LITERAL =
  "System controller not sized here: unless the selected shelf includes one, add a system controller (for example Smartpack S) and confirm with the vendor.";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe("EBATT-601 rectifier-module BOM line", () => {
  it("6: appends exactly one module line after the slot lines", () => {
    const scene = demoScene();
    const lines = generateBom(scene).lineItems;
    expect(lines).toHaveLength(3);
    expect(lines.slice(0, 2)).toEqual(equipmentBomLines(elevationOf(scene)));
    expect(lines[2]).toEqual({
      category: "equipment-component", model: "241122.105", description: DEMO_DESC,
      quantity: 7, dimensions: null, weightKg: null, reviewStatus: "unreviewed",
    });
    expect(lines.filter((l) => l.model === "241122.105")).toHaveLength(1);
  });

  it("7: uses the singular for one sub-rack", () => {
    const lines = generateBom(demoScene(5, 1)).lineItems;
    expect(lines[lines.length - 1].description.endsWith("— 5 fitted (n+1) across 1 sub-rack")).toBe(true);
  });

  it("8: carries the module line into the CSV exactly once", () => {
    const rows = bomToCsv(generateBom(demoScene())).split("\n");
    expect(rows.filter((r) => r === `equipment-component,241122.105,${DEMO_DESC},7,N/A,N/A`)).toHaveLength(1);
  });

  it("9: carries the module line into Copy and the table, with its review badge", () => {
    const writeText = vi.fn();
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    const { container, getByRole } = render(<BomPanel sceneData={demoScene()} />);
    fireEvent.click(getByRole("button", { name: /Copy/ }));
    const copied = String(writeText.mock.calls[0][0]).split("\n");
    expect(copied).toContain(`equipment-component\t241122.105\t${DEMO_DESC}\t7\tN/A`);
    const rows = Array.from(container.querySelectorAll("tbody tr")).filter(
      (tr) => tr.querySelectorAll("td")[1]?.textContent === "241122.105",
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].querySelectorAll("td")[3].textContent).toBe("7");
    const badges = rows[0].querySelectorAll('[data-testid="bom-review-badge"]');
    expect(badges).toHaveLength(1);
    expect(badges[0].textContent).toBe("unreviewed");
  });

  it("10: leaves a BOM bridged without derived demand byte-identical", () => {
    const scene = noDerivedScene();
    const el = elevationOf(scene);
    const bom = generateBom(scene);
    expect(bom.lineItems).toEqual(equipmentBomLines(el));
    expect(bom.lineItems.some((l) => l.description.startsWith("Rectifier module:"))).toBe(false);
    expect(bomToCsv(bom)).toBe(bomToCsv({ ...bom, lineItems: equipmentBomLines(el) }));
  });

  it("11: returns null with no module fitted or no module identity", () => {
    expect(rectifierModuleBomLine({ ...summaryOf(demoScene()), moduleCount: 0 })).toBeNull();
    expect(rectifierModuleBomLine(summaryOf(noDerivedScene()))).toBeNull();
  });
});

describe("EBATT-601 system-controller advisory", () => {
  it("12: renders the advisory once, after the design-aid note", () => {
    const { container, getByTestId } = render(<BomPanel sceneData={demoScene()} />);
    const advisory = getByTestId("bom-controller-advisory");
    expect(advisory.textContent).toBe(SYSTEM_CONTROLLER_ADVISORY);
    expect((container.textContent ?? "").split(SYSTEM_CONTROLLER_ADVISORY)).toHaveLength(2);
    const order = getByTestId("bom-design-aid-note").compareDocumentPosition(advisory);
    expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("13: omits the advisory with no module fitted and on a non-equipment scene", () => {
    const zero = bridge(
      { ...makeElevation("wall-12u-600", WALL_SLOTS, 10), moduleCount: 0, subrackCount: 0, rectifierKwInstalled: 0 },
      "wall-12u-600", ROWS,
    );
    const first = render(<BomPanel sceneData={zero} />);
    expect(first.queryByTestId("bom-controller-advisory")).toBeNull();
    expect(first.getByTestId("bom-equipment-sizing")).toBeTruthy();
    cleanup();
    const golden = render(<BomPanel sceneData={goldens["cabinet-charger-clone"].scene} />);
    expect(golden.queryByTestId("bom-controller-advisory")).toBeNull();
  });

  it("14: is the plan literal and claims neither inclusion nor sizing", () => {
    expect(SYSTEM_CONTROLLER_ADVISORY).toBe(ADVISORY_LITERAL);
    expect(SYSTEM_CONTROLLER_ADVISORY).toContain("not sized here");
    expect(SYSTEM_CONTROLLER_ADVISORY).not.toMatch(/\b(is|are) included\b|\bincludes a system controller\b|\bsized for\b/i);
  });
});

describe("EBATT-601 LayoutResultsPanel roomAnalysisHidden", () => {
  const R: LayoutOptimizationResult = { candidates: [CANDIDATE], bestCandidate: CANDIDATE, roomAnalysis: ANALYSIS };

  it("15: shows Room Analysis by default and hides it when roomAnalysisHidden is set", () => {
    const shown = render(<LayoutResultsPanel result={R} selectedIndex={0} onCandidateSwitch={vi.fn()} />);
    expect(shown.getByRole("heading", { name: "Room Analysis" })).toBeTruthy();
    expect(shown.getByText("Max Batteries")).toBeTruthy();
    cleanup();
    const hidden = render(
      <LayoutResultsPanel result={R} selectedIndex={0} onCandidateSwitch={vi.fn()} roomAnalysisHidden />,
    );
    expect(hidden.queryByRole("heading", { name: "Room Analysis" })).toBeNull();
    expect(hidden.queryByText("Max Batteries")).toBeNull();
    expect(hidden.getByTestId("candidate-cards")).toBeTruthy();
  });
});
