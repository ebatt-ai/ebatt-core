import { describe, it, expect } from "vitest";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

import PlanViewOverlays from "@/components/3d/canvas/PlanViewOverlays";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { PositionedUnit } from "../scene-types";
import { isEquipmentScene, planUnitTags } from "../unit-tags";

type Kind = PositionedUnit["kind"];

/** Minimal unit carrying the fields planUnitTags and PlanViewOverlays read. */
function unit(kind: Kind, rackId: string, x = 0): PositionedUnit {
  return {
    kind,
    rackId,
    position: { x, y: 0, z: 0 },
    rotation: 0,
    data: {
      cabinet: { width: 0.6, depth: 0.8 },
      clearances: { rear: 0.1, side: 0.05 },
    },
  } as unknown as PositionedUnit;
}

function scene(units: PositionedUnit[]): SceneData {
  return {
    room: { length: 10, width: 6, height: 3 },
    cabinets: units,
    roomAnalysis: {},
    bestCandidateId: "layout-1",
  } as unknown as SceneData;
}

const UNIT_LABEL = /^(rack-\d+|BC-\d+|BR-\d+)$/;

/** Text of a child, looking one level into an <Html> badge's plan-unit-tag div (#1587). */
function childText(child: ReactElement): unknown {
  const inner = (child.props as { children?: unknown }).children;
  return isValidElement(inner) ? (inner.props as { children?: unknown }).children : inner;
}

/** Every unit label PlanViewOverlays renders as a direct child (Text) or Html badge text. */
function renderedUnitLabels(units: PositionedUnit[]): string[] {
  const element = PlanViewOverlays({ sceneData: scene(units) }) as ReactElement;
  return Children.toArray((element.props as { children: ReactNode }).children)
    .filter((c): c is ReactElement => isValidElement(c))
    .map(childText)
    .filter((t): t is string => typeof t === "string" && UNIT_LABEL.test(t));
}

describe("planUnitTags (EBATT-626 A1)", () => {
  it("should tag EBATT-606 overflow cabinets BC-1..BC-n and give the equipment unit no tag", () => {
    const units = [unit("equipmentRack", "rack-1"), unit("cabinet", "rack-2"), unit("cabinet", "rack-3")];
    expect(planUnitTags(units)).toEqual([null, "BC-1", "BC-2"]);
  });

  it("should tag ENCLUI separate enclosures BC-k", () => {
    const units = [
      unit("equipmentRack", "rack-1"),
      unit("cabinet", "rack-2"),
      unit("cabinet", "rack-3"),
      unit("cabinet", "rack-4"),
    ];
    expect(planUnitTags(units)).toEqual([null, "BC-1", "BC-2", "BC-3"]);
  });

  it("should tag separate open racks BR-k", () => {
    const units = [
      unit("equipmentRack", "rack-1"),
      unit("openRack", "rack-2"),
      unit("openRack", "rack-3"),
      unit("openRack", "rack-4"),
    ];
    expect(planUnitTags(units)).toEqual([null, "BR-1", "BR-2", "BR-3"]);
  });

  it("should number BC and BR independently in a mixed equipment scene", () => {
    const units = [
      unit("equipmentRack", "rack-1"),
      unit("cabinet", "rack-2"),
      unit("openRack", "rack-3"),
      unit("cabinet", "rack-4"),
    ];
    expect(planUnitTags(units)).toEqual([null, "BC-1", "BR-1", "BC-2"]);
  });

  it("should tag by scene order, not by rackId", () => {
    const units = [unit("equipmentRack", "rack-1"), unit("openRack", "rack-3"), unit("openRack", "rack-2")];
    expect(planUnitTags(units)).toEqual([null, "BR-1", "BR-2"]);
  });

  it("should return the equipment unit alone untagged", () => {
    const units = [unit("equipmentRack", "rack-1")];
    expect(isEquipmentScene(units)).toBe(true);
    expect(planUnitTags(units)).toEqual([null]);
  });

  it("should leave non-equipment scenes unchanged", () => {
    for (const kind of ["cabinet", "openRack", "dcEnclosure"] as const) {
      const units = [unit(kind, "rack-1"), unit(kind, "rack-2")];
      expect(isEquipmentScene(units)).toBe(false);
      expect(planUnitTags(units)).toEqual(["rack-1", "rack-2"]);
    }
  });
});

describe("PlanViewOverlays unit tags (EBATT-626 A1)", () => {
  it("should render no raw rack-N text for any unit in an equipment scene", () => {
    const racks = [
      unit("equipmentRack", "rack-1", 0),
      unit("openRack", "rack-2", 1),
      unit("openRack", "rack-3", 2),
      unit("openRack", "rack-4", 3),
    ];
    expect(renderedUnitLabels(racks)).toEqual(["BR-1", "BR-2", "BR-3"]);

    const overflow = [
      unit("equipmentRack", "rack-1", 0),
      unit("cabinet", "rack-2", 1),
      unit("cabinet", "rack-3", 2),
    ];
    expect(renderedUnitLabels(overflow)).toEqual(["BC-1", "BC-2"]);
  });

  it("should keep raw rack IDs in a cabinet-mode scene", () => {
    const units = [unit("cabinet", "rack-1", -1), unit("cabinet", "rack-2", 1)];
    expect(renderedUnitLabels(units)).toEqual(["rack-1", "rack-2"]);
  });
});
