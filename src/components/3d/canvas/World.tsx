"use client";

import { Component, type ReactNode, type RefObject, useEffect } from "react";
import { StatsGl } from "@react-three/drei/core/StatsGl";
import { useThree } from "@react-three/fiber";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { PlacementOverrideEntry } from "@/lib/3d/placement-overrides";
import type { Measurement, MeasurePoint } from "@/lib/3d/measurement";
import type { CameraPreset } from "@/lib/3d/camera-presets";
import type { PortType, VentilationPort } from "@/lib/h2-visualization/types";

import FpsProbe from "./FpsProbe";
import SceneTargetProbe from "./SceneTargetProbe";
import Stage from "./Stage";
import TransparencyProbe from "./TransparencyProbe";
import type { SceneControllerHandle } from "./SceneController";

type ErrorDisplayProps = {
  error: Error;
};

function ErrorDisplay({ error: _error }: ErrorDisplayProps): React.ReactElement {
  return (
    <mesh>
      <boxGeometry args={[1, 1, 1]} />
      <meshStandardMaterial color="red" />
      <group position={[0, 1.5, 0]}>
        {/* Error state visible in 3D scene */}
      </group>
    </mesh>
  );
}

class CanvasErrorBoundary extends Component<
  { children: ReactNode },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  render() {
    if (this.state.error) {
      return <ErrorDisplay error={this.state.error} />;
    }
    return this.props.children;
  }
}

type WorldProps = {
  data?: BatterySystemData;
  sceneData?: SceneData;
  showStats?: boolean;
  activePreset?: CameraPreset | null;
  controllerRef: RefObject<SceneControllerHandle | null>;
  showAnnotations: boolean;
  sectionActive: boolean;
  placementMode?: PortType | null;
  onWallPick?: (port: VentilationPort) => void;
  /** EBATT-309: drag validation voltage, threaded to Stage (Sprint 5). */
  systemVoltage?: number;
  /** EBATT-309: candidate-space drag commit; absent ⇒ dragging disabled. */
  onPlacementCommit?: (rackId: string, entry: PlacementOverrideEntry) => void;
  /** EBATT-310 (all five below): measure tool session state from the canvas. */
  measureActive?: boolean;
  measurements?: readonly Measurement[];
  pendingPoint?: MeasurePoint | null;
  onMeasurePick?: (p: MeasurePoint) => void;
  onMeasureDelete?: (id: string) => void;
  /** EBATT-311 (both below): walk-through mode, threaded to Stage (Sprint 4). */
  walkthroughActive?: boolean;
  onWalkthroughExit?: () => void;
};

export default function World({
  data,
  sceneData,
  showStats = false,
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
}: WorldProps): React.ReactElement {
  const { set, get } = useThree();

  useEffect(() => {
    set({ frameloop: "demand" });
  }, [get, set]);

  return (
    <CanvasErrorBoundary>
      <Stage
        data={data}
        sceneData={sceneData}
        activePreset={activePreset}
        controllerRef={controllerRef}
        showAnnotations={showAnnotations}
        sectionActive={sectionActive}
        placementMode={placementMode}
        onWallPick={onWallPick}
        systemVoltage={systemVoltage}
        onPlacementCommit={onPlacementCommit}
        measureActive={measureActive}
        measurements={measurements}
        pendingPoint={pendingPoint}
        onMeasurePick={onMeasurePick}
        onMeasureDelete={onMeasureDelete}
        walkthroughActive={walkthroughActive}
        onWalkthroughExit={onWalkthroughExit}
      />
      <FpsProbe />
      <TransparencyProbe />
      <SceneTargetProbe />
      {showStats && <StatsGl className="stats" />}
    </CanvasErrorBoundary>
  );
}
