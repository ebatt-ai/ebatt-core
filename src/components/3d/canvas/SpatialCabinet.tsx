"use client";

import { memo, useEffect, useRef } from "react";
import { Html } from "@react-three/drei";
import { type Group } from "three";
import { unitKind, type PositionedCabinet, type RackUnitSceneData } from "@/lib/3d/scene-types";
import { isChargerCabinet } from "@/lib/3d/representative-cabinet";
import { assertNever } from "@/lib/3d/assert-never";
import { STUDIO_HTML_Z_INDEX_RANGE } from "@/lib/3d/scene-labels";

import DimensionAnnotation, {
  type DimensionAnnotationRef,
} from "../annotations/DimensionAnnotation";
import Cabinet from "./Cabinet";
import ClearanceAnnotations from "./ClearanceAnnotations";
import EquipmentRack, { type EquipmentRackUnit } from "./EquipmentRack";
import OpenRack from "./OpenRack";
import ViolationHighlight from "./ViolationHighlight";

/** Cabinet color by charger-ness and compliance state. Exported (EBATT-301) so
 *  open-rack.test.tsx can pin OpenRack's mirrored constants equal — OpenRack
 *  must not value-import from this file (runtime cycle: we import it above). */
const CHARGER_COLOR = "#1e3a5f";
export const DEFAULT_COLOR = "#1b1b1d";
export const NON_COMPLIANT_COLOR = "#7f1d1d";

function getCabinetColor(isCompliant: boolean, isCharger: boolean): string {
  if (!isCompliant) return NON_COMPLIANT_COLOR;
  if (isCharger) return CHARGER_COLOR;
  return DEFAULT_COLOR;
}

type SpatialCabinetProps = {
  cabinet: PositionedCabinet;
  showAnnotations?: boolean;
  /** EBATT-617: forwarded to Cabinet (box kinds only); openRack/equipmentRack ignore it. */
  seeThrough?: boolean;
};

/**
 * Renders a single cabinet from the spatial engine at its world position.
 * Non-compliant cabinets get a red tint. Charger units (the cabinet-mode
 * charger slot or a DC charger enclosure) get a blue tint with a "CHG-1"
 * badge. Shows violation highlights when batteries overflow cabinet
 * dimensions (negative remaining space).
 */
export default function SpatialCabinet({
  cabinet,
  showAnnotations = false,
  seeThrough = false,
}: SpatialCabinetProps): React.ReactElement | null {
  const { position, rotation, data, isCompliant, rackId } = cabinet;

  // BUG-FIX-145 — guard against degenerate cabinet dimensions (e.g. a D1 row
  // with NULL/0 width_mm/height_mm/depth_mm) that would otherwise render as a
  // floating grey cube in the 3D view. Must run BEFORE any hook calls so hook
  // order stays stable.
  const { width, height, depth } = data.cabinet;
  if (
    !Number.isFinite(width) || width <= 0 ||
    !Number.isFinite(height) || height <= 0 ||
    !Number.isFinite(depth) || depth <= 0
  ) {
    console.warn(
      `[SpatialCabinet] Skipping rack ${rackId}: invalid cabinet dimensions`,
      { width, height, depth },
    );
    return null;
  }

  // ADR-024 — dispatch on the unit kind. An open rack (EBATT-301 §4.7) renders
  // as a true open frame, never as a box cabinet. Must return BEFORE any hook
  // call (same pre-hook rule as the BUG-FIX-145 guard above).
  const kind = unitKind(cabinet);
  switch (kind) {
    case "openRack":
      return (
        <OpenRack
          cabinet={cabinet as PositionedCabinet & { rack: RackUnitSceneData }}
          showAnnotations={showAnnotations}
        />
      );
    case "equipmentRack":
      // EBATT-597 (ADR-025): procedural 19″ rack; returns before any hook (pre-hook rule).
      return <EquipmentRack cabinet={cabinet as EquipmentRackUnit} showAnnotations={showAnnotations} />;
    case "cabinet":
    case "chargerCabinet":
    case "dcEnclosure":
      break;
    default:
      return assertNever(kind);
  }
  const isCharger = isChargerCabinet(cabinet);

  const widthAnnotation = useRef<DimensionAnnotationRef>(null);
  const depthAnnotation = useRef<DimensionAnnotationRef>(null);
  const heightAnnotation = useRef<DimensionAnnotationRef>(null);
  const groupRef = useRef<Group>(null);

  useEffect(() => {
    if (groupRef.current) {
      widthAnnotation.current?.update();
      depthAnnotation.current?.update();
      heightAnnotation.current?.update();
    }
  }, [data]);

  // Detect violations: negative remaining dimensions indicate overflow
  const widthOvershootMm = data.layout.remaining_width_per_shelf < 0
    ? Math.abs(data.layout.remaining_width_per_shelf)
    : 0;
  const depthOvershootMm = data.layout.remaining_depth_per_shelf < 0
    ? Math.abs(data.layout.remaining_depth_per_shelf)
    : 0;
  const hasViolation = widthOvershootMm > 0 || depthOvershootMm > 0;

  const halfW = data.cabinet.inner_width / 2;
  const halfD = data.cabinet.inner_depth / 2;
  const cabinetTop = data.rendering.cabinet_y_offset;

  // Explicit local-space dims for DimensionAnnotation (BUG-FIX-98 Path B+).
  // Bypasses the world-AABB bbox path so dimension lines are immune to parent
  // rotation (Bug A) and battery-overflow geometry inflation (Bug B).
  const halfWOuter = data.cabinet.width / 2;
  const halfDOuter = data.cabinet.depth / 2;
  const halfHOuter = data.cabinet.height / 2;

  return (
    <group
      ref={groupRef}
      position={[position.x, position.y + data.rendering.cabinet_y_offset, position.z]}
      rotation={[0, rotation, 0]}
    >
      <Cabinet
        data={data}
        color={getCabinetColor(isCompliant, isCharger)}
        name={rackId}
        // EBATT-389: rides Cabinet.tsx:30's `{...props}` spread onto the SAME
        // group that carries `name`, so SceneTargetProbe's traversal can tell a
        // cabinet from a named non-cabinet group (e.g. RoomEnvelope.tsx:47).
        userData={{ isSpatialCabinet: true }}
        targetBatteryCount={cabinet.batteryCount}
        seeThrough={seeThrough}
      />
      {showAnnotations && (
        <DimensionAnnotation
          ref={widthAnnotation}
          dimension="width"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          visibleDistance={100}
          rotationDirection="cw"
          anchor={[0, 1, -1]}
          label="Cabinet width"
          objectCenter={[0, halfHOuter, -halfDOuter]}
          objectSize={[data.cabinet.width, 0, 0]}
        />
      )}
      {showAnnotations && (
        <DimensionAnnotation
          ref={depthAnnotation}
          dimension="depth"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          visibleDistance={100}
          rotationDirection="cw"
          anchor={[1, 1, 0]}
          label="Cabinet depth"
          objectCenter={[halfWOuter, halfHOuter, 0]}
          objectSize={[0, 0, data.cabinet.depth]}
        />
      )}
      {showAnnotations && (
        <DimensionAnnotation
          ref={heightAnnotation}
          dimension="height"
          textSize={0.05}
          lineOffset={0.2}
          color="white"
          lineThickness={2}
          visibleDistance={100}
          anchor={[-1, 0, -1]}
          label="Cabinet height"
          objectCenter={[-halfWOuter, 0, -halfDOuter]}
          objectSize={[0, data.cabinet.height, 0]}
        />
      )}
      {isCharger && (
        <Html
          position={[0, data.cabinet.height / 1000 + 0.05, 0]}
          center
          style={{ pointerEvents: "none" }}
          zIndexRange={STUDIO_HTML_Z_INDEX_RANGE}
        >
          <div className="bg-blue-600 text-white text-[10px] px-1.5 py-0.5 rounded font-medium whitespace-nowrap">
            CHG-1
          </div>
        </Html>
      )}
      <ClearanceAnnotations data={data} visible={showAnnotations} />
      {showAnnotations && hasViolation && (
        <>
          <ViolationHighlight
            dimension="width"
            overshootMm={widthOvershootMm}
            active={widthOvershootMm > 0}
            objectCenter={[0, cabinetTop * 0.5, halfD + 0.04]}
            objectSize={[data.cabinet.inner_width, 0, 0]}
            anchor={[0, 1, 1]}
          />
          <ViolationHighlight
            dimension="depth"
            overshootMm={depthOvershootMm}
            active={depthOvershootMm > 0}
            objectCenter={[halfW + 0.04, cabinetTop * 0.5, 0]}
            objectSize={[0, 0, data.cabinet.inner_depth]}
            anchor={[1, 1, 0]}
          />
        </>
      )}
    </group>
  );
}

/** EBATT-784: the memoised form CabinetDragControls renders, so a drag update re-renders only the
 *  dragged unit; every other unit keeps its cabinet object and flags. The default export stays the
 *  plain function, because the unit suites call SpatialCabinet(props) directly. */
export const MemoSpatialCabinet = memo(SpatialCabinet);
