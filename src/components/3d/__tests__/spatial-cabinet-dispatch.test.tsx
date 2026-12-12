import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

// Same harness as spatial-cabinet-annotations.test.tsx: stub the two hooks so
// SpatialCabinet() can be called directly and its returned JSX inspected.
vi.mock("react", async () => {
  const actual = await vi.importActual<typeof import("react")>("react");
  return {
    ...actual,
    useRef: <T,>(initial: T | null = null) => ({ current: initial }),
    useEffect: () => {
      /* no-op for unit tests */
    },
  };
});

import { Html } from "@react-three/drei";
import SpatialCabinet, {
  DEFAULT_COLOR,
  NON_COMPLIANT_COLOR,
} from "../canvas/SpatialCabinet";
import Cabinet from "../canvas/Cabinet";
import OpenRack from "../canvas/OpenRack";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";
import type {
  PositionedCabinet,
  RackUnitSceneData,
} from "@/lib/3d/scene-types";

const CHARGER_COLOR = "#1e3a5f";

/** ADR-024 discriminant part; a spread of this union compiles under §4.2 (P8). */
type KindFields =
  | { kind: "cabinet" }
  | { kind: "chargerCabinet" }
  | { kind: "dcEnclosure"; role: "charger" | "battery" }
  | { kind: "openRack"; rack: RackUnitSceneData };

const base = {
  position: { x: 0, y: 0, z: 0 },
  rotation: 0,
  data: optimalData,
  isCompliant: true,
  violations: [],
  rackId: "rack-test",
  batteryCount: 4,
};

const unit = (
  f: KindFields,
  over: Partial<{ isCompliant: boolean }> = {},
): PositionedCabinet => ({ ...base, ...over, ...f });

const rack: RackUnitSceneData = {
  frameId: "frame-1", frameName: "Test frame", frameHeightM: 1.8, tierCount: 2,
  tierSpacingM: 0.6, tierDepthPositions: [1, 1], unitsAlongLength: 4,
  tierDeckElevationsM: [0.2, 0.8], perTierBatteryCounts: [2, 2],
  batteryM: { width: 0.2, height: 0.3, depth: 0.4 }, reviewStatus: "unreviewed",
};

function render(cabinet: PositionedCabinet): ReactElement {
  return SpatialCabinet({ cabinet }) as ReactElement;
}

function childrenOfType(element: ReactElement, type: unknown): ReactElement[] {
  return Children.toArray(
    (element.props as { children: React.ReactNode }).children,
  ).filter(
    (child): child is ReactElement => isValidElement(child) && child.type === type,
  );
}

function cabinetColor(element: ReactElement): string {
  const [cab] = childrenOfType(element, Cabinet);
  return (cab.props as { color: string }).color;
}

/** Text of each CHG-1 `Html` badge child (empty when there is no badge). */
function badgeTexts(element: ReactElement): string[] {
  return childrenOfType(element, Html).map((badge) => {
    const div = (badge.props as { children: ReactElement }).children;
    return (div.props as { children: string }).children;
  });
}

describe("SpatialCabinet dispatch on unitKind (ADR-024)", () => {
  it("D1: openRack returns an OpenRack element carrying the rack payload", () => {
    const element = render(unit({ kind: "openRack", rack }));
    expect(element.type).toBe(OpenRack);
    expect(
      (element.props as { cabinet: PositionedCabinet }).cabinet.rack,
    ).toBe(rack);
  });

  // D6 pins today's behaviour: the badge follows charger-ness, not compliance.
  it.each<[string, KindFields, boolean, string, string[]]>([
    ["D2: cabinet", { kind: "cabinet" }, true, DEFAULT_COLOR, []],
    ["D3: chargerCabinet", { kind: "chargerCabinet" }, true, CHARGER_COLOR, ["CHG-1"]],
    ["D4: dcEnclosure + charger", { kind: "dcEnclosure", role: "charger" }, true, CHARGER_COLOR, ["CHG-1"]],
    ["D5: dcEnclosure + battery", { kind: "dcEnclosure", role: "battery" }, true, DEFAULT_COLOR, []],
    ["D6: non-compliant chargerCabinet", { kind: "chargerCabinet" }, false, NON_COMPLIANT_COLOR, ["CHG-1"]],
  ])("%s renders the expected colour and badge", (_name, fields, isCompliant, color, badges) => {
    const element = render(unit(fields, { isCompliant }));
    expect(cabinetColor(element)).toBe(color);
    expect(badgeTexts(element)).toEqual(badges);
  });
});

// ADR-024 runtime guard: untyped data that bypasses the closed union reaches assertNever (spec §2.4).
describe("closed union runtime guard", () => {
  it("D7: a unit with no kind (legacy cabinetRole only) throws through assertNever", () => {
    const legacy = { ...base, cabinetRole: "charger" } as unknown as PositionedCabinet;
    expect(() => render(legacy)).toThrow(/assertNever: unhandled discriminant/);
    const bare = { ...base } as unknown as PositionedCabinet;
    expect(() => render(bare)).toThrow(/assertNever/);
  });
});
