"use client";

import { Suspense, type RefObject, useLayoutEffect, useMemo } from "react";
import { Sphere } from "three";
import { Line } from "@react-three/drei/core/Line";
import { Text } from "@react-three/drei/core/Text";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import { floorTint } from "@/lib/3d/floor-tint";
import type { PlacementOverrideEntry } from "@/lib/3d/placement-overrides";
import type { Measurement, MeasurePoint } from "@/lib/3d/measurement";
import { selectRepresentativeCabinetId } from "@/lib/3d/representative-cabinet";
import {
  FRONT_ELEVATION,
  FRONT_ELEVATION_MAX_ZOOM,
  sceneBoundsFor,
  type CameraPreset,
  type SceneBounds,
} from "@/lib/3d/camera-presets";
import { nextPortId, portTag, wallPortToWorld } from "@/lib/3d/vent-port-geometry";
import { ventDimensionPairs, ventPortLabels } from "@/lib/ventilation/vent-port-labels";
import type { PortType, VentilationPort } from "@/lib/h2-visualization/types";
import { useWallPlacement } from "@/hooks/useWallPlacement";

import VentPortMarker from "../VentPortMarker";

import BatterySystem from "./BatterySystem";
import Controls from "./Controls";
import FrameBatterySystem from "./FrameBatterySystem";
import FrameSpatialScene from "./FrameSpatialScene";
import Ground from "./Ground";
import H2ZoneOverlay from "./H2ZoneOverlay";
import PlanViewOverlays from "./PlanViewOverlays";
import Lighting from "./Lighting";
import RoomEnvelope from "./RoomEnvelope";
import Shadows from "./Shadows";
import ClippingPlane from "./ClippingPlane";
import CabinetDragControls from "./CabinetDragControls";
import MeasureGroup from "./MeasureGroup";
import WalkthroughControls from "./WalkthroughControls";
import SceneController, { type SceneControllerHandle } from "./SceneController";

const bSphere = new Sphere();
bSphere.radius = 1;

// EBATT-310 D4: inert defaults for the optional measure props — module-level
// for referential stability across renders (Stage owns the defaulting;
// MeasureGroup's own props stay required per spec §4.3).
const NO_MEASUREMENTS: readonly Measurement[] = Object.freeze([]);
const noop = (): void => undefined;
/** Ortho zoom ceiling for the room presets; Front elevation uses FRONT_ELEVATION_MAX_ZOOM. */
const ORTHO_MAX_ZOOM = 500;

type StageProps = {
  data?: BatterySystemData;
  sceneData?: SceneData;
  activePreset?: CameraPreset | null;
  controllerRef: RefObject<SceneControllerHandle | null>;
  showAnnotations: boolean;
  sectionActive: boolean;
  placementMode?: PortType | null;
  onWallPick?: (port: VentilationPort) => void;
  /** EBATT-309: drag validation voltage; World passes nothing until Sprint 5. */
  systemVoltage?: number;
  /** EBATT-309: drag commit callback; absent ⇒ dragging disabled (dark). */
  onPlacementCommit?: (rackId: string, entry: PlacementOverrideEntry) => void;
  /** EBATT-310 (all five below): measure tool; World passes nothing until Sprint 4. */
  measureActive?: boolean;
  measurements?: readonly Measurement[];
  pendingPoint?: MeasurePoint | null;
  onMeasurePick?: (p: MeasurePoint) => void;
  onMeasureDelete?: (id: string) => void;
  /** EBATT-311 (both below): walk-through mode; World passes nothing until Sprint 4. */
  walkthroughActive?: boolean;
  onWalkthroughExit?: () => void;
};

export default function Stage({
  data,
  sceneData,
  activePreset,
  controllerRef,
  showAnnotations,
  sectionActive,
  placementMode,
  onWallPick,
  systemVoltage,
  onPlacementCommit,
  measureActive,
  measurements,
  pendingPoint,
  onMeasurePick,
  onMeasureDelete,
  walkthroughActive,
  onWalkthroughExit,
}: StageProps): React.ReactElement {
  const isSpatialMode = !!sceneData;
  const hasScene = !!(data || sceneData);

  // EBATT-314 arbitration: CabinetDragControls arms itself purely from prop
  // presence (`Boolean(onPlacementCommit)`, CabinetDragControls.tsx L55), so
  // suppressing the prop while measure or walk-through is active disarms
  // drag-to-edit via that pre-existing ships-dark contract.
  const dragEditSuppressed =
    Boolean(measureActive) || Boolean(walkthroughActive);

  // Called unconditionally (rules of hooks); disarmed unless both a spatial
  // scene and a placement mode are present.
  const pickPlanes = useWallPlacement(
    sceneData?.room ?? null,
    placementMode ?? null,
    onWallPick ?? (() => undefined),
    () => nextPortId(sceneData?.ventPorts ?? []),
  );

  useLayoutEffect(() => {
    if (sceneData) {
      const maxDim = Math.max(
        sceneData.room.length,
        sceneData.room.width,
        sceneData.room.height,
      );
      bSphere.radius = maxDim / 2;
      bSphere.center.set(0, sceneData.room.height / 2, 0);
    } else if (data) {
      bSphere.radius = data.layout.total_system_width / 2;
      bSphere.center.set(0, data.layout.total_system_height / 2, 0);
    }
  }, [data, sceneData]);

  const sceneBounds: SceneBounds | null = useMemo(() => {
    if (sceneData) {
      // EBATT-597: the room, plus the equipment rack's focus (Front elevation).
      return sceneBoundsFor(sceneData);
    }
    if (data) {
      return {
        length: data.layout.total_system_width,
        width: data.layout.total_system_depth,
        height: data.layout.total_system_height,
      };
    }
    return null;
  }, [data, sceneData]);

  // #224 de-clutter: in a multi-cabinet scene only one representative
  // (battery-role) cabinet carries the dimension annotation set.
  const annotatedRackId = useMemo(
    () => (sceneData ? selectRepresentativeCabinetId(sceneData.cabinets) : null),
    [sceneData],
  );

  // EBATT-310 D5: equipment side of the measure pick whitelist (spec §2.4).
  const rackIds = useMemo(
    () => new Set((sceneData?.cabinets ?? []).map((c) => c.rackId)),
    [sceneData],
  );

  // #1629: the floor tint follows the clearance rule — same voltage as the drag re-validation below.
  const tint = useMemo(
    () => (sceneData ? floorTint(sceneData, systemVoltage ?? 0) : undefined),
    [sceneData, systemVoltage],
  );

  // EBATT-818 (L(b)): the derived per-port flow labels and the inlet→outlet separation pairs.
  const portLabels = ventPortLabels(sceneData?.ventPorts ?? [], sceneData?.ventilationFlowM3h ?? null);
  const ventDims = sceneData
    ? ventDimensionPairs(sceneData.ventPorts ?? [], (p) => {
        const w = wallPortToWorld(p, sceneData.room);
        return { x: w.x, y: w.z };
      })
    : [];

  return (
    <>
      <Suspense fallback={null}>
        {isSpatialMode && sceneData ? (
          <MeasureGroup
            armed={measureActive ?? false}
            measurements={measurements ?? NO_MEASUREMENTS}
            pendingPoint={pendingPoint ?? null}
            rackIds={rackIds}
            onPick={onMeasurePick ?? noop}
            onDelete={onMeasureDelete ?? noop}
          >
            <RoomEnvelope
              length={sceneData.room.length}
              width={sceneData.room.width}
              height={sceneData.room.height}
              tint={tint}
            />
            <CabinetDragControls
              scene={sceneData}
              systemVoltage={systemVoltage ?? 0}
              showAnnotations={showAnnotations}
              annotatedRackId={annotatedRackId}
              onPlacementCommit={
                dragEditSuppressed ? undefined : onPlacementCommit
              }
            />
            {(sceneData.ventPorts ?? []).map((port, i) => (
              <VentPortMarker
                key={port.id}
                port={port}
                room={sceneData.room}
                tag={portTag(i)}
                label={portLabels[i]}
              />
            ))}
            {ventDims.map((pair) => {
              const ports = sceneData.ventPorts ?? [];
              const a = wallPortToWorld(ports[pair.inletIndex], sceneData.room);
              const b = wallPortToWorld(ports[pair.outletIndex], sceneData.room);
              const y = 0.02; // above the floor, clear of the ground plane
              return (
                <group key={`VentDimension-${pair.inletIndex}-${pair.outletIndex}`} name="VentDimension">
                  <Line points={[[a.x, y, a.z], [b.x, y, b.z]]} color="#0ea5e9" lineWidth={1} dashed dashSize={0.08} gapSize={0.05} />
                  <Text position={[(a.x + b.x) / 2, y + 0.03, (a.z + b.z) / 2]} fontSize={0.16} color="#0ea5e9" anchorX="center" anchorY="middle">
                    {`${pair.distance.toFixed(2)} m`}
                  </Text>
                </group>
              );
            })}
            {sceneData.h2Grid && (
              <H2ZoneOverlay grid={sceneData.h2Grid} room={sceneData.room} />
            )}
            {activePreset?.name === "plan" && (
              <PlanViewOverlays sceneData={sceneData} />
            )}
            {pickPlanes}
            <ClippingPlane enabled={sectionActive} />
            {/* EBATT-311: guard is load-bearing — entry nulls the preset, and
                FrameSpatialScene non-null-asserts state.controls and would
                fight the walk-through spawn pose (spec §4.5). */}
            {!activePreset && !walkthroughActive && (
              <FrameSpatialScene room={sceneData.room} />
            )}
          </MeasureGroup>
        ) : data ? (
          <>
            <BatterySystem data={data} />
            <Shadows width={data.layout.total_system_width} />
            {!activePreset && <FrameBatterySystem data={data} />}
          </>
        ) : null}
      </Suspense>
      <Ground />
      <Lighting boundingSphere={bSphere} />
      {/* EBATT-311 D1: unmount-swap (spec §2.3) at the single Controls mount
          site. The `&& sceneData` conjunct keeps fixture mode on Controls
          even if a caller misuses the prop. */}
      {walkthroughActive && sceneData ? (
        <WalkthroughControls
          room={sceneData.room}
          cabinets={sceneData.cabinets}
          onExit={onWalkthroughExit ?? noop}
        />
      ) : (
        <Controls
          maxZoom={
            activePreset?.orthographic
              ? activePreset.name === FRONT_ELEVATION
                ? FRONT_ELEVATION_MAX_ZOOM
                : ORTHO_MAX_ZOOM
              : 15
          }
        />
      )}
      {hasScene && (
        <SceneController
          controllerRef={controllerRef}
          bounds={sceneBounds}
          activePreset={activePreset}
        />
      )}
    </>
  );
}
