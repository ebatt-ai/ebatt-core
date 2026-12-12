/**
 * EBATT-253 / P05, Sprint 4 — charger-cabinet toggle tests.
 *
 * Covers the four spec §5 Sprint 4 test cases, adapted to the verified shape
 * (pure helpers + direct-call SpatialCabinet inspection) rather than render-
 * driving the R3F client:
 *   1. optimize count is `racksToPlace + 1` when the charger is on (clamped to MAX_DESIGN_BATTERY_COUNT);
 *   2. `applyChargerRole` tags cabinet 0 as the charger; SpatialCabinet renders CHG-1;
 *   3. charger OFF → layout unchanged (no role, no CHG-1 tag);
 *   4. the weights-used line carries the active preset's triple.
 */
import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement, type ReactNode } from "react";

import {
  buildOptimizeBody,
  chargerInclusiveCount,
  applyChargerRole,
  type OptimizeBodyInput,
} from "@/app/room-layout-3d/sector-wiring";
import { formatWeightsLine } from "@/app/room-layout-3d/ComparisonPanel";
import { resolveWeights } from "@/lib/spatial/sector-presets";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import type { PositionedCabinet, SceneData } from "@/lib/3d/spatial-bridge";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";

// SpatialCabinet uses useRef/useEffect; calling it outside a renderer fails on
// hook init. Stub these two to inert no-ops so the function body runs and we can
// inspect the returned JSX (mirrors spatial-cabinet-annotations.test.tsx).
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

// Imported after the react mock so SpatialCabinet picks up the stubbed hooks.
const { default: SpatialCabinet } = await import("@/components/3d/canvas/SpatialCabinet");

/** ADR-024 discriminant part; a spread of this union compiles under §4.2. */
type KindFields = { kind: "cabinet" } | { kind: "chargerCabinet" };

function makeCabinet(fields: KindFields = { kind: "cabinet" }, rackId = "rack-0"): PositionedCabinet {
  return {
    position: { x: 0, y: 0, z: 0 },
    rotation: 0,
    data: optimalData,
    isCompliant: true,
    violations: [],
    rackId,
    batteryCount: 4,
    ...fields,
  };
}

function makeScene(cabinetCount: number): SceneData {
  const cabinets = Array.from({ length: cabinetCount }, (_, i) =>
    makeCabinet({ kind: "cabinet" }, `rack-${i}`),
  );
  // RoomAnalysis is irrelevant to applyChargerRole (it only touches cabinets and
  // spreads the rest); cast a minimal scene rather than build the full analysis.
  return {
    room: { length: 5, width: 4, height: 3 },
    cabinets,
    bestCandidateId: "cand-0",
  } as unknown as SceneData;
}

function makeInput(overrides: Partial<OptimizeBodyInput> = {}): OptimizeBodyInput {
  return {
    room: { length: 5, width: 4, height: 3 },
    batteryWidth: 0.8,
    batteryDepth: 0.6,
    batteryHeight: 2.0,
    batteryCount: 8,
    systemVoltage: 48,
    sectorPreset: "balanced",
    ...overrides,
  };
}

/** Recursively collect every string leaf in a React element tree. */
function collectText(node: ReactNode, acc: string[] = []): string[] {
  Children.forEach(node, (child) => {
    if (typeof child === "string") {
      acc.push(child);
    } else if (isValidElement(child)) {
      collectText((child.props as { children?: ReactNode }).children, acc);
    }
  });
  return acc;
}

describe("charger count — chargerInclusiveCount + optimize body (test case 1)", () => {
  it("charger ON → optimize body batteryCount === racksToPlace + 1", () => {
    const racksToPlace = 5;
    const count = chargerInclusiveCount(racksToPlace, true);
    expect(count).toBe(6);
    const body = buildOptimizeBody(makeInput({ batteryCount: count }));
    expect(body.batteryCount).toBe(racksToPlace + 1);
  });

  it("charger OFF → optimize body batteryCount === racksToPlace (unchanged)", () => {
    const racksToPlace = 5;
    const count = chargerInclusiveCount(racksToPlace, false);
    expect(count).toBe(5);
    expect(buildOptimizeBody(makeInput({ batteryCount: count })).batteryCount).toBe(5);
  });

  it("F3 guard: racks == MAX_DESIGN_BATTERY_COUNT + charger clamps to the cap", () => {
    expect(chargerInclusiveCount(MAX_DESIGN_BATTERY_COUNT, true)).toBe(MAX_DESIGN_BATTERY_COUNT);
  });
});

describe("applyChargerRole (test cases 2 & 3)", () => {
  it("charger ON → cabinets[0].kind === 'chargerCabinet', others untouched", () => {
    const scene = applyChargerRole(makeScene(3), true);
    expect(scene.cabinets[0].kind).toBe("chargerCabinet");
    expect(scene.cabinets[1].kind).toBe("cabinet");
    expect(scene.cabinets[2].kind).toBe("cabinet");
  });

  it("charger OFF → scene returned unchanged, slot 0 stays a cabinet", () => {
    const input = makeScene(3);
    const scene = applyChargerRole(input, false);
    expect(scene).toBe(input);
    expect(scene.cabinets[0].kind).toBe("cabinet");
  });

  it("empty scene → returned unchanged even when charger on", () => {
    const input = makeScene(0);
    expect(applyChargerRole(input, true)).toBe(input);
  });
});

describe("SpatialCabinet charger tag (test case 2)", () => {
  it("charger cabinet renders the CHG-1 badge", () => {
    const element = SpatialCabinet({
      cabinet: makeCabinet({ kind: "chargerCabinet" }),
    }) as ReactElement;
    const text = collectText((element.props as { children: ReactNode }).children);
    expect(text).toContain("CHG-1");
  });

  it("non-charger cabinet renders no CHG-1 badge", () => {
    const element = SpatialCabinet({ cabinet: makeCabinet() }) as ReactElement;
    const text = collectText((element.props as { children: ReactNode }).children);
    expect(text).not.toContain("CHG-1");
  });
});

describe("formatWeightsLine (test case 4)", () => {
  it("industrial preset → line contains the 0.25 / 0.45 / 0.3 triple", () => {
    const line = formatWeightsLine(resolveWeights("industrial"));
    expect(line).toContain("0.25");
    expect(line).toContain("0.45");
    expect(line).toContain("0.3");
  });
});
