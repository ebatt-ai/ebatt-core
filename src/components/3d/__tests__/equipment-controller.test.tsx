// @vitest-environment jsdom
/**
 * EBATT-603 Sprints 4-5: the scene summary's `controller` (from the derived shelf's controller_provision,
 * never its name), the one system-controller BOM line per system, and the BomPanel advisory / included
 * note (spec §5 tests T20-T34).
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import BomPanel from "../BomPanel";
import { SYSTEM_CONTROLLER_ADVISORY } from "@/lib/calculations/shared/reference-only-parameters";
import { bomToCsv, generateBom } from "@/lib/3d/bom-generator";
import { controllerBomLine, equipmentBom, equipmentBomLines, rectifierModuleBomLine } from "@/lib/3d/bom-lines";
import { bridgeEquipmentElevationToScene, type EquipmentDerivedDemand } from "@/lib/3d/equipment-scene-bridge";
import type { EquipmentRackSceneData, EquipmentRackSceneSummary, SceneData } from "@/lib/3d/scene-types";
import type { LayoutCandidate, LayoutOptimizationResult } from "@/lib/spatial/types";
import type { PowerComponentInput } from "@/lib/components/types";
import type { RackElevation } from "@/lib/calculations/shared/ru-slotting-types";
import { makeElevation, P, ROWS, WALL_SLOTS } from "./equipment-rack-fixtures";

/** Same candidate/analysis literals as equipment-demo-polish.test.tsx. */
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

function fixtureRow(id: string): PowerComponentInput {
  const r = ROWS.find((x) => x.id === id);
  if (!r) throw new Error(`no fixture row ${id}`);
  return r;
}

/** A shelf row with the given id/name and provision; `provision` undefined ⇒ the key is absent (NULL in D1). */
function shelf(id: string, name: string, provision?: PowerComponentInput["controller_provision"]): PowerComponentInput {
  const { controller_provision: _drop, ...base } = fixtureRow("test-shelf-agnostic-1u-6pos");
  return { ...base, id, model_number: id, name, ...(provision !== undefined ? { controller_provision: provision } : {}) };
}

function controllerRow(id: string, model: string, name: string): PowerComponentInput {
  return {
    ...fixtureRow("test-dist-gaps-1u"), id, component_type: "controller", model_number: model, name,
    u_height: null, module_slots: null, accepts_module_series: null, review_status: "unreviewed",
  };
}

const SLOT_ID = "eltek-flatpack-s-shelf-1u-19in-5pos-ctrl";
const EXT_ID = "eltek-flatpack-s-shelf-1u-19in-6pos";
const INT_ID = "eltek-flatpack-s-system-1u-19in-3pos";
const NULL_ID = "test-shelf-null-provision";
const NAMED_ID = "test-shelf-named-smartpack";
const SLOT_SHELF = shelf(SLOT_ID, "Flatpack S shelf 1U 19in C+5R", "slot");
const EXT_SHELF = shelf(EXT_ID, "Flatpack S shelf 1U 19in 6R", "external");
const INT_SHELF = shelf(INT_ID, "Flatpack S system 1U 19in CTOS0301 3-position", "integrated");
const NULL_SHELF = shelf(NULL_ID, "Shelf with unknown provision");
const NAMED_SHELF = shelf(NAMED_ID, "Flatpack S shelf with Smartpack S controller");
const SP_S_NAME = "Smartpack S controller (plug-in, occupies a Flatpack S shelf controller position)";
const SP_PM_NAME = "Smartpack S Panel Mount controller";
const SP_S = controllerRow("eltek-smartpack-s", "242100.410", SP_S_NAME);
const SP_PM = controllerRow("eltek-smartpack-s-panelmount", "242100.415", SP_PM_NAME);
const LOCAL = [SLOT_SHELF, EXT_SHELF, INT_SHELF, NULL_SHELF, NAMED_SHELF, SP_S, SP_PM];
const ALL_ROWS = [...ROWS, ...LOCAL];

const BASE: EquipmentDerivedDemand = { moduleComponentId: "eltek-flatpack2-48-2000-he", redundancy: "n+1" };
const derivedFor = (subrackComponentId: string): EquipmentDerivedDemand => ({ ...BASE, subrackComponentId });
const elevation = (over: Partial<RackElevation> = {}): RackElevation =>
  ({ ...makeElevation("wall-12u-600", WALL_SLOTS, 10), moduleCount: 5, ...over });

function bridge(el: RackElevation, rows: readonly PowerComponentInput[], derived?: EquipmentDerivedDemand): SceneData {
  return bridgeEquipmentElevationToScene(CANDIDATE, { length: 8, width: 6, height: 3 }, el, P("wall-12u-600"), rows, ANALYSIS, derived);
}
function summaryOf(scene: SceneData): EquipmentRackSceneSummary {
  if (!scene.equipmentRack) throw new Error("expected an equipmentRack summary");
  return scene.equipmentRack;
}
function elevationOf(scene: SceneData): EquipmentRackSceneData {
  const [u] = scene.cabinets;
  if (u?.kind !== "equipmentRack") throw new Error("expected an equipmentRack unit");
  return u.elevation;
}
const summaryFor = (subrackId: string, el = elevation()): EquipmentRackSceneSummary =>
  summaryOf(bridge(el, ALL_ROWS, derivedFor(subrackId)));

afterEach(() => cleanup());

describe("EBATT-603 scene summary controller", () => {
  it("T20: should carry the Smartpack S identity for a slot shelf and leave the other summary keys unchanged", () => {
    const { controller, ...rest } = summaryFor(SLOT_ID);
    expect(controller).toEqual({
      provision: "slot", componentId: "eltek-smartpack-s", modelNumber: "242100.410", name: SP_S_NAME, reviewStatus: "unreviewed",
    });
    expect(rest).toEqual(summaryOf(bridge(elevation(), ALL_ROWS, BASE)));
  });

  it("T21: should carry the panel-mount identity for an external shelf", () => {
    const { controller, ...rest } = summaryFor(EXT_ID);
    expect(controller).toEqual({
      provision: "external", componentId: "eltek-smartpack-s-panelmount", modelNumber: "242100.415",
      name: SP_PM_NAME, reviewStatus: "unreviewed",
    });
    expect(rest).toEqual(summaryOf(bridge(elevation(), ALL_ROWS, BASE)));
  });

  it("T22: should carry exactly the provision and the shelf name for an integrated shelf", () => {
    expect(summaryFor(INT_ID).controller).toEqual({ provision: "integrated", subrackName: INT_SHELF.name });
  });

  it("T23: should omit the controller key without a known provision, sub-rack id, derived demand, module or controller row", () => {
    const cases: Array<() => SceneData> = [
      () => bridge(elevation(), ALL_ROWS, derivedFor(NULL_ID)),
      () => bridge(elevation(), ALL_ROWS, BASE),
      () => bridge(elevation(), ALL_ROWS),
      () => bridge(elevation({ moduleCount: 0 }), ALL_ROWS, derivedFor(SLOT_ID)),
      () => bridge(elevation(), [...ROWS, SLOT_SHELF, SP_PM], derivedFor(SLOT_ID)),
    ];
    for (const run of cases) {
      expect(run).not.toThrow();
      expect("controller" in summaryOf(run())).toBe(false);
    }
  });

  it("T25: should never decide a controller from a shelf name", () => {
    const scene = bridge(elevation(), ALL_ROWS, derivedFor(NAMED_ID));
    expect("controller" in summaryOf(scene)).toBe(false);
    expect(controllerBomLine(summaryOf(scene))).toBeNull();
    expect(equipmentBom(scene)?.lineItems.some((l) => l.model.startsWith("242100."))).toBe(false);
  });
});

describe("EBATT-603 controller BOM line", () => {
  it("T24: should describe the slot and external controller lines verbatim", () => {
    expect(controllerBomLine(summaryFor(SLOT_ID))).toEqual({
      category: "equipment-component", model: "242100.410",
      description: `System controller: ${SP_S_NAME} — fits the controller position of the first shelf`,
      quantity: 1, dimensions: null, weightKg: null, reviewStatus: "unreviewed",
    });
    expect(controllerBomLine(summaryFor(EXT_ID))?.description)
      .toBe(`System controller: ${SP_PM_NAME} — external controller — mounting not modelled`);
  });

  it("T26: should return null for an integrated shelf and for an absent controller", () => {
    expect(controllerBomLine(summaryFor(INT_ID))).toBeNull();
    expect(controllerBomLine(summaryFor(NULL_ID))).toBeNull();
  });

  const twoShelfScene = (): SceneData => bridge(elevation({ subrackCount: 2 }), ALL_ROWS, derivedFor(SLOT_ID));

  it("T27: should list slot lines, then the module line, then exactly one controller line per system", () => {
    const scene = twoShelfScene();
    const eq = summaryOf(scene);
    const lines = equipmentBom(scene)?.lineItems ?? [];
    expect(lines).toEqual([...equipmentBomLines(elevationOf(scene)), rectifierModuleBomLine(eq), controllerBomLine(eq)]);
    expect(lines.slice(-2).map((l) => l.model)).toEqual(["eltek-flatpack2-48-2000-he", "242100.410"]);
    const ctrl = lines.filter((l) => l.model === "242100.410");
    expect(ctrl).toHaveLength(1);
    expect(ctrl[0].quantity).toBe(1);
  });

  it("T28: should equal the EBATT-601 lines exactly for a NULL-provision scene", () => {
    const scene = bridge(elevation(), ALL_ROWS, derivedFor(NULL_ID));
    expect(equipmentBom(scene)?.lineItems).toEqual([
      ...equipmentBomLines(elevationOf(scene)), rectifierModuleBomLine(summaryOf(scene)),
    ]);
  });

  it("T29: should carry exactly one controller CSV row ending with quantity 1 and no dimensions or weight", () => {
    const rows = bomToCsv(generateBom(twoShelfScene())).split("\n")
      .filter((r) => r.startsWith("equipment-component,242100.410,"));
    expect(rows).toHaveLength(1);
    expect(rows[0].endsWith(",1,N/A,N/A")).toBe(true);
  });
});

describe("EBATT-603 BomPanel controller advisory and note", () => {
  const panel = (subrackId: string, el = elevation()): ReturnType<typeof render> =>
    render(<BomPanel sceneData={bridge(el, ALL_ROWS, derivedFor(subrackId))} />);
  const hasCell = (container: HTMLElement, text: string): boolean =>
    Array.from(container.querySelectorAll("td")).some((td) => td.textContent === text);

  it("T30: should show the Smartpack S line and neither the advisory nor the note for a slot shelf", () => {
    const { container, queryByTestId } = panel(SLOT_ID);
    expect(queryByTestId("bom-controller-advisory")).toBeNull();
    expect(queryByTestId("bom-controller-included")).toBeNull();
    expect(hasCell(container, "242100.410")).toBe(true);
  });

  it("T31: should show the panel-mount line and no advisory for an external shelf", () => {
    const { container, queryByTestId } = panel(EXT_ID);
    expect(queryByTestId("bom-controller-advisory")).toBeNull();
    expect(hasCell(container, "242100.415")).toBe(true);
  });

  it("T32: should show the included note naming the shelf and no advisory for an integrated shelf", () => {
    const { getByTestId, queryByTestId } = panel(INT_ID);
    expect(getByTestId("bom-controller-included").textContent).toBe(`Controller: included in ${INT_SHELF.name}`);
    expect(queryByTestId("bom-controller-advisory")).toBeNull();
  });

  it("T33: should show the EBATT-601 advisory verbatim, once, for a NULL-provision shelf with modules", () => {
    const { container, getByTestId } = panel(NULL_ID);
    expect(getByTestId("bom-controller-advisory").textContent).toBe(SYSTEM_CONTROLLER_ADVISORY);
    expect((container.textContent ?? "").split(SYSTEM_CONTROLLER_ADVISORY)).toHaveLength(2);
  });

  it("T34: should show neither the advisory nor the note when moduleCount is 0", () => {
    const empty = elevation({ moduleCount: 0, subrackCount: 0, rectifierKwInstalled: 0 });
    for (const id of [SLOT_ID, INT_ID]) {
      const { getByTestId, queryByTestId } = panel(id, empty);
      expect(getByTestId("bom-equipment-sizing")).toBeTruthy();
      expect(queryByTestId("bom-controller-advisory")).toBeNull();
      expect(queryByTestId("bom-controller-included")).toBeNull();
      cleanup();
    }
  });
});
