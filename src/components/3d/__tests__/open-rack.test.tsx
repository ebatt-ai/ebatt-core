import { describe, it, expect, vi } from "vitest";
import { Children, isValidElement, type ReactElement } from "react";

// OpenRack/SpatialCabinet use useRef/useEffect. Calling the functions
// directly outside a React renderer fails on hook init. Stub these two hooks
// to inert no-ops so the function body runs and we can inspect the returned
// JSX. Other React APIs (createElement, Children, isValidElement) still come
// from the real react module via spread. (Harness precedent:
// spatial-cabinet-annotations.test.tsx.)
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

// EBATT-313 Sprint 6: mutable-mode QualityModeContext mock (donor:
// cabinet-doors.test.tsx; "../canvas/…" and BatteryTerminals' relative import
// resolve to the same module). Exercised ONLY by direct invocation (case 7).
const harness = vi.hoisted(() => ({ mode: "engineering" }));
vi.mock("../canvas/QualityModeContext", () => ({
  useQualityMode: () => harness.mode,
}));

import SpatialCabinet, {
  DEFAULT_COLOR,
  NON_COMPLIANT_COLOR,
} from "../canvas/SpatialCabinet";
import OpenRack, {
  RACK_DEFAULT_COLOR,
  RACK_NON_COMPLIANT_COLOR,
} from "../canvas/OpenRack";
import Block from "../canvas/Block";
import Cabinet from "../canvas/Cabinet";
import ClearanceAnnotations from "../canvas/ClearanceAnnotations";
import DimensionAnnotation from "../annotations/DimensionAnnotation";
import { RACK_SCENE } from "@/lib/3d/rack-scene-bridge";
import { data as optimalData } from "@/lib/3d/fixtures/optimal";
import processBatterySystemData from "@/lib/3d/process-battery-system";
import type {
  PositionedCabinet,
  RackUnitSceneData,
} from "@/lib/3d/spatial-bridge";
import { Detailed } from "@react-three/drei/core/Detailed";
import BatteryTerminals from "../canvas/details/BatteryTerminals";
import { DETAIL_SCENE, intercellLinks, type LinkSegment } from "@/lib/3d/detail-scene";

// Meters-domain data, as the rack bridge produces (computeLayout →
// processBatterySystemData): cabinet.width 0.6 m, depth 0.4 m,
// rendering.battery_color "#134333". structuredClone inside — optimalData
// itself is never mutated.
const meterData = processBatterySystemData(optimalData);

// Battery dims chosen so no classifier tuple collides with the RACK_SCENE
// sections (0.06 post / 0.04 deck / 0.03 rail) or the 0.6×0.4 frame spans.
const rackData: RackUnitSceneData = {
  frameId: "frame-test",
  frameName: "Test Open Frame",
  frameHeightM: 1.6,
  tierCount: 3,
  tierSpacingM: 0.45,
  tierDepthPositions: [2, 2, 2],
  unitsAlongLength: 5,
  tierDeckElevationsM: [0.1, 0.55, 1.0],
  perTierBatteryCounts: [10, 10, 8],
  batteryM: { width: 0.21, height: 0.26, depth: 0.175 },
  reviewStatus: "verified",
};

const rackCabinet: PositionedCabinet & { rack: RackUnitSceneData } = {
  kind: "openRack",
  position: { x: 1.5, y: 0, z: -2 },
  rotation: Math.PI / 2,
  data: meterData,
  isCompliant: true,
  violations: [],
  rackId: "rack-1",
  batteryCount: 28,
  rack: rackData,
};

// Non-rack cabinet identical to the sibling test file's baseCabinet — the
// case-4 structural pin asserts the dispatch MOD left this path unchanged.
const boxCabinet: PositionedCabinet = {
  kind: "cabinet",
  position: { x: 0, y: 0, z: 0 },
  rotation: 0,
  data: optimalData,
  isCompliant: true,
  violations: [],
  rackId: "rack-test",
  batteryCount: 4,
};

type Vec3 = [number, number, number];

// Recursive element collector: OpenRack nests Blocks inside keyed arrays from
// .map(), so a single-level Children.toArray is not enough — flatten the whole
// returned tree. Children.toArray flattens arrays and drops false/null.
function collectElements(node: React.ReactNode, type: unknown): ReactElement[] {
  const out: ReactElement[] = [];
  for (const child of Children.toArray(node)) {
    if (!isValidElement(child)) continue;
    if (child.type === type) out.push(child);
    out.push(
      ...collectElements(
        (child.props as { children?: React.ReactNode }).children,
        type,
      ),
    );
  }
  return out;
}

const blockSize = (b: ReactElement): Vec3 => (b.props as { size: Vec3 }).size;
const blockColor = (b: ReactElement): string =>
  (b.props as { materialProps: { color: string } }).materialProps.color;
const isBattery = (b: ReactElement): boolean => {
  const s = blockSize(b);
  return (
    s[0] === rackData.batteryM.width &&
    s[1] === rackData.batteryM.height &&
    s[2] === rackData.batteryM.depth
  );
};
const isDeck = (b: ReactElement): boolean =>
  blockSize(b)[1] === RACK_SCENE.DECK_THICKNESS_M;
const isPost = (b: ReactElement): boolean =>
  blockSize(b)[0] === RACK_SCENE.POST_SECTION_M &&
  blockSize(b)[2] === RACK_SCENE.POST_SECTION_M;
const isRail = (b: ReactElement): boolean =>
  blockSize(b)[1] === RACK_SCENE.RAIL_SECTION_M;

const annotationLabel = (n: ReactElement): string =>
  (n.props as { label?: string }).label ?? "";

describe("OpenRack meshes + SpatialCabinet dispatch (EBATT-301 Sprint 3)", () => {
  it("case 1: 3-tier [10,10,8] rack renders exactly 28 battery Blocks", () => {
    const element = OpenRack({ cabinet: rackCabinet }) as ReactElement;
    const batteries = collectElements(element, Block).filter(isBattery);
    expect(batteries).toHaveLength(28);
  });

  it("case 2: deck count === tierCount; 4 corner posts tall enough for the top-tier battery", () => {
    const element = OpenRack({ cabinet: rackCabinet }) as ReactElement;
    const blocks = collectElements(element, Block);

    expect(blocks.filter(isDeck)).toHaveLength(3);
    expect(blocks.filter(isRail)).toHaveLength(6); // 2 per tier

    const posts = blocks.filter(isPost);
    expect(posts).toHaveLength(4);
    for (const post of posts) {
      expect(blockSize(post)[1]).toBeGreaterThanOrEqual(rackData.frameHeightM);
      // P10: also >= topDeck + battery height (here frameHeightM 1.6 wins).
      expect(blockSize(post)[1]).toBeGreaterThanOrEqual(1.0 + 0.26);
    }

    // P10 short-frame variant: posts stretch to topDeck + battery height.
    const shortFrame = {
      ...rackCabinet,
      rack: { ...rackData, frameHeightM: 1.0 },
    };
    const shortPosts = collectElements(
      OpenRack({ cabinet: shortFrame }) as ReactElement,
      Block,
    ).filter(isPost);
    expect(shortPosts).toHaveLength(4);
    for (const post of shortPosts) {
      expect(blockSize(post)[1]).toBeCloseTo(1.26, 9);
    }
  });

  it("case 3: showAnnotations gates exactly one 'Tier pitch' annotation with objectSize [0, tierSpacingM, 0]", () => {
    const on = OpenRack({
      cabinet: rackCabinet,
      showAnnotations: true,
    }) as ReactElement;
    const annotations = collectElements(on, DimensionAnnotation);

    const tierPitch = annotations.filter((n) => annotationLabel(n) === "Tier pitch");
    expect(tierPitch).toHaveLength(1);
    const pitchProps = tierPitch[0].props as {
      dimension: string;
      objectSize: Vec3;
      objectCenter: Vec3;
    };
    expect(pitchProps.dimension).toBe("height");
    expect(pitchProps.objectSize).toEqual([0, rackData.tierSpacingM, 0]);
    // Center sits between deck 0 and deck 1.
    expect(pitchProps.objectCenter[1]).toBeGreaterThan(
      rackData.tierDeckElevationsM[0],
    );
    expect(pitchProps.objectCenter[1]).toBeLessThan(
      rackData.tierDeckElevationsM[1],
    );

    // The three frame annotations render alongside, explicit-prop path only.
    expect(annotations.map(annotationLabel).sort()).toEqual([
      "Frame depth",
      "Frame height",
      "Frame width",
      "Tier pitch",
    ]);
    for (const n of annotations) {
      const props = n.props as { objectCenter?: Vec3; objectSize?: Vec3 };
      expect(props.objectCenter).toBeDefined();
      expect(props.objectSize).toBeDefined();
    }

    // Gate off (prop absent) -> zero annotations.
    const off = OpenRack({ cabinet: rackCabinet }) as ReactElement;
    expect(collectElements(off, DimensionAnnotation)).toHaveLength(0);

    // P4: a 1-tier rack has no pitch to dimension — frame annotations only.
    const oneTier = {
      ...rackCabinet,
      rack: {
        ...rackData,
        tierCount: 1,
        tierDeckElevationsM: [0.1],
        perTierBatteryCounts: [10],
        tierDepthPositions: [2],
      },
    };
    const oneTierAnnotations = collectElements(
      OpenRack({ cabinet: oneTier, showAnnotations: true }) as ReactElement,
      DimensionAnnotation,
    );
    expect(oneTierAnnotations.map(annotationLabel).sort()).toEqual([
      "Frame depth",
      "Frame height",
      "Frame width",
    ]);
  });

  it("case 4: SpatialCabinet dispatches rack units to OpenRack (no Cabinet); non-rack output structurally unchanged", () => {
    // Rack present -> the returned element IS OpenRack with props passed through.
    const dispatched = SpatialCabinet({
      cabinet: rackCabinet,
      showAnnotations: true,
    }) as ReactElement;
    expect(dispatched.type).toBe(OpenRack);
    expect((dispatched.props as { cabinet: unknown }).cabinet).toBe(rackCabinet);
    expect(
      (dispatched.props as { showAnnotations?: boolean }).showAnnotations,
    ).toBe(true);
    // No box cabinet anywhere: neither in the dispatched element nor in the
    // expanded OpenRack render.
    expect(collectElements(dispatched, Cabinet)).toHaveLength(0);
    const expanded = OpenRack({
      cabinet: rackCabinet,
      showAnnotations: true,
    }) as ReactElement;
    expect(collectElements(expanded, Cabinet)).toHaveLength(0);

    // Rack absent -> structural pin (P5): exact ordered child census + group
    // props + Cabinet props, all deep-equal against explicit literals.
    const plain = SpatialCabinet({
      cabinet: boxCabinet,
      showAnnotations: true,
    }) as ReactElement;
    const children = Children.toArray(
      (plain.props as { children: React.ReactNode }).children,
    ).filter(isValidElement);
    expect(children.map((c) => c.type)).toEqual([
      Cabinet,
      DimensionAnnotation,
      DimensionAnnotation,
      DimensionAnnotation,
      ClearanceAnnotations,
    ]);
    expect((plain.props as { position: Vec3 }).position).toEqual([0, 0, 0]);
    expect((plain.props as { rotation: Vec3 }).rotation).toEqual([0, 0, 0]);
    const cabinetProps = (children[0] as ReactElement).props as {
      data: unknown;
      color: string;
      name: string;
      targetBatteryCount: number;
    };
    expect(cabinetProps.data).toBe(optimalData);
    expect(cabinetProps.color).toBe(DEFAULT_COLOR);
    expect(cabinetProps.name).toBe("rack-test");
    expect(cabinetProps.targetBatteryCount).toBe(4);

    // Default (annotations off): census is [Cabinet, ClearanceAnnotations].
    const plainOff = SpatialCabinet({ cabinet: boxCabinet }) as ReactElement;
    const offChildren = Children.toArray(
      (plainOff.props as { children: React.ReactNode }).children,
    ).filter(isValidElement);
    expect(offChildren.map((c) => c.type)).toEqual([
      Cabinet,
      ClearanceAnnotations,
    ]);
  });

  it("case 5: non-compliant rack tints frame Blocks #7f1d1d; color constants stay in parity with SpatialCabinet", () => {
    // P3 tripwire — OpenRack's local mirrors must equal the SpatialCabinet
    // originals (no runtime import between the two components).
    expect(RACK_DEFAULT_COLOR).toBe(DEFAULT_COLOR);
    expect(RACK_NON_COMPLIANT_COLOR).toBe(NON_COMPLIANT_COLOR);

    const nonCompliant = { ...rackCabinet, isCompliant: false };
    const blocks = collectElements(
      OpenRack({ cabinet: nonCompliant }) as ReactElement,
      Block,
    );
    const frameBlocks = blocks.filter((b) => !isBattery(b));
    expect(frameBlocks).toHaveLength(4 + 3 + 6); // posts + decks + rails
    for (const b of frameBlocks) {
      expect(blockColor(b)).toBe(NON_COMPLIANT_COLOR);
    }
    // Batteries keep the data-driven color, never the compliance tint.
    for (const b of blocks.filter(isBattery)) {
      expect(blockColor(b)).toBe(meterData.rendering.battery_color);
    }

    // Compliant frame renders the default frame color.
    const compliantFrame = collectElements(
      OpenRack({ cabinet: rackCabinet }) as ReactElement,
      Block,
    ).filter((b) => !isBattery(b));
    for (const b of compliantFrame) {
      expect(blockColor(b)).toBe(DEFAULT_COLOR);
    }
  });

  it("case 6: rack threads un-nudged centers + batteryM + links into one BatteryTerminals (EBATT-313 Sprint 6)", () => {
    const element = OpenRack({ cabinet: rackCabinet }) as ReactElement;
    const terminals = collectElements(element, BatteryTerminals);
    expect(terminals).toHaveLength(1);
    const props = terminals[0].props as {
      centers: { x: number; y: number; z: number }[];
      batteryM: unknown;
      links: LinkSegment[];
    };
    // 28 centers = Σ perTierBatteryCounts [10, 10, 8].
    expect(props.centers).toHaveLength(28);
    // batteryM is threaded by identity, not copied.
    expect(props.batteryM).toBe(rackData.batteryM);
    // Un-nudged coincidence: centers ARE the Block positions, in loop order.
    const batteries = collectElements(element, Block).filter(isBattery);
    expect(props.centers.map((c) => [c.x, c.y, c.z])).toEqual(
      batteries.map((b) => (b.props as { position: Vec3 }).position),
    );
    // Shared pure pairing: 6 (y,z) rows of 5/5, 5/5, 5/3 → 4+4+4+4+4+2 = 22
    // links (hand-derived, plan §2).
    expect(props.links).toEqual(intercellLinks(props.centers, rackData.batteryM));
    expect(props.links).toHaveLength(22);
  });

  it("case 7: the gate runs on the rack props — engineering null, presentation Detailed at TERMINAL_LOD_DISTANCE_M", () => {
    const element = OpenRack({ cabinet: rackCabinet }) as ReactElement;
    const props = collectElements(element, BatteryTerminals)[0]
      .props as Parameters<typeof BatteryTerminals>[0];

    harness.mode = "engineering";
    expect(BatteryTerminals(props)).toBeNull();

    harness.mode = "presentation";
    const el = BatteryTerminals(props) as ReactElement;
    expect(el.type).toBe(Detailed);
    expect((el.props as { distances: number[] }).distances)
      .toEqual([0, DETAIL_SCENE.TERMINAL_LOD_DISTANCE_M]);
    harness.mode = "engineering"; // reset for isolation
  });
});
