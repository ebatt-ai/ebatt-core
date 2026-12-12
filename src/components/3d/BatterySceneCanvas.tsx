"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Canvas } from "@react-three/fiber";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { PlacementOverrideEntry } from "@/lib/3d/placement-overrides";
import { presetsFor, sceneBoundsFor, type CameraPreset } from "@/lib/3d/camera-presets";
import {
  readRenderCostTier,
  resolveRenderCostSettings,
} from "@/lib/3d/render-cost-tier";
import {
  DEFAULT_QUALITY_MODE,
  readQualityModePref,
  writeQualityModePref,
  type QualityMode,
} from "@/lib/3d/quality-mode";
import type { PortType, VentilationPort } from "@/lib/h2-visualization/types";
import {
  distanceMm,
  MIN_MEASUREMENT_LENGTH_M,
  nextMeasurementId,
  type Measurement,
  type MeasurePoint,
} from "@/lib/3d/measurement";
import "@/lib/3d/extends";

import World from "./canvas/World";
import { QualityModeProvider } from "./canvas/QualityModeContext";
import ViewToolbarOverlay from "./ViewToolbarOverlay";
import ExportButtonOverlay from "./ExportButtonOverlay";
import type { CameraPose, SceneControllerHandle } from "./canvas/SceneController";

export type CameraType = "perspective" | "orthographic";

type BatterySceneCanvasProps = {
  /** Single-cabinet fixture mode. */
  data?: BatterySystemData;
  /** Multi-cabinet spatial mode. */
  sceneData?: SceneData;
  showStats?: boolean;
  /** Camera projection type. Changing this remounts the Canvas. */
  cameraType?: CameraType;
  /** Active camera preset name (applied after mount). */
  activePreset?: CameraPreset | null;
  /** Called when ViewToolbar selects a preset that requires camera type change. */
  onPresetSelect?: (preset: CameraPreset) => void;
  /** Armed vent-port placement mode; null/undefined disarms (EBATT-247). */
  placementMode?: PortType | null;
  /** Called with the new port when an armed wall click lands. */
  onWallPick?: (port: VentilationPort) => void;
  /** EBATT-309: drag validation voltage, threaded to Stage (Sprint 5). */
  systemVoltage?: number;
  /** EBATT-309: candidate-space drag commit; absent ⇒ dragging disabled. */
  onPlacementCommit?: (rackId: string, entry: PlacementOverrideEntry) => void;
  /** EBATT-311 (all three below): walk-through mode — spatial mode only (spec §4.5). */
  walkthroughActive?: boolean;
  onToggleWalkthrough?: () => void;
  onWalkthroughExit?: () => void;
  /** EBATT-312: enables the DXF export button — spatial mode with a persisted project only. */
  dxfProjectId?: string | null;
};

const ORTHO_DEFAULTS = { position: [3, 3, 3] as [number, number, number], zoom: 100 };
const PERSP_DEFAULTS = { position: [3, 3, 3] as [number, number, number], fov: 50 };

// EBATT-382 (arm R-roundtrip): bound on the controls-ready retry below. 12 frames is
// ~200 ms at 60 fps and ~5.3 s at CI's measured 2.266 fps — long enough for a store
// update that must cross a React commit, short enough that a genuinely absent
// controller stops quickly. A module constant, NOT a tunable; T12 pins the bound.
const POSE_RESTORE_MAX_FRAMES = 12;

export default function BatterySceneCanvas({
  data,
  sceneData,
  showStats = false,
  cameraType = "perspective",
  activePreset,
  onPresetSelect,
  placementMode,
  onWallPick,
  systemVoltage,
  onPlacementCommit,
  walkthroughActive,
  onToggleWalkthrough,
  onWalkthroughExit,
  dxfProjectId,
}: BatterySceneCanvasProps): React.ReactElement {
  const isOrtho = cameraType === "orthographic";
  const controllerRef = useRef<SceneControllerHandle | null>(null);
  const hasScene = !!(data || sceneData);

  const [showAnnotations, setShowAnnotations] = useState(false);
  const [sectionActive, setSectionActive] = useState(false);
  const [qualityMode, setQualityMode] = useState<QualityMode>(DEFAULT_QUALITY_MODE);

  // Hydration-safe persisted read (EBATT-294 pattern) — no localStorage during render/SSR.
  useEffect(() => {
    setQualityMode(readQualityModePref());
  }, []);

  const toggleAnnotations = useCallback(() => setShowAnnotations((v) => !v), []);
  const toggleSection = useCallback(() => setSectionActive((v) => !v), []);
  // EBATT-597: Front elevation is offered only when the scene holds an equipment rack.
  const toolbarPresets = useMemo(() => presetsFor(sceneData ? sceneBoundsFor(sceneData) : null), [sceneData]);
  const toggleQuality = useCallback(() => {
    setQualityMode((m) => {
      const next: QualityMode = m === "engineering" ? "presentation" : "engineering";
      writeQualityModePref(next);
      return next;
    });
  }, []);

  // EBATT-310 §4.4: session-scoped measure state (the showAnnotations pattern).
  const [measureActive, setMeasureActive] = useState(false);
  const [measurements, setMeasurements] = useState<Measurement[]>([]);
  const [pendingPoint, setPendingPoint] = useState<MeasurePoint | null>(null);

  const toggleMeasure = useCallback((): void => {
    setMeasureActive((v) => !v);
    setPendingPoint(null); // arming or exiting never keeps a half-made pair
  }, []);

  const handleMeasurePick = useCallback(
    (point: MeasurePoint): void => {
      if (!pendingPoint) {
        setPendingPoint(point);
        return;
      }
      if (distanceMm(pendingPoint, point) >= MIN_MEASUREMENT_LENGTH_M * 1000) {
        setMeasurements((ms) => [
          ...ms,
          { id: nextMeasurementId(ms), a: pendingPoint, b: point },
        ]);
      }
      setPendingPoint(null);
    },
    [pendingPoint],
  );

  const handleMeasureDelete = useCallback((id: string): void => {
    setMeasurements((ms) => ms.filter((m) => m.id !== id));
  }, []);

  const clearMeasurements = useCallback((): void => {
    setMeasurements([]);
    setPendingPoint(null);
  }, []);

  // Esc: cancel pending first, exit mode second (D4). Input-tag guard mirrors the
  // Ctrl+Z handler (RoomLayout3DClient.tsx). Bound only while armed.
  useEffect(() => {
    if (!measureActive) return;
    const handler = (e: KeyboardEvent): void => {
      if (e.key !== "Escape") return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      if (pendingPoint) setPendingPoint(null);
      else setMeasureActive(false);
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [measureActive, pendingPoint]);

  // EBATT-311 §4.5: prior view captured on walk-through entry — perspective
  // origins only; orthographic origins restore by preset re-application (§2.2).
  const savedPoseRef = useRef<CameraPose | null>(null);

  const handleToggleWalkthrough = useCallback((): void => {
    if (!walkthroughActive) {
      savedPoseRef.current =
        cameraType === "perspective"
          ? (controllerRef.current?.getCameraPose() ?? null)
          : null;
      // D5a: the lock-engaging canvas click raycasts at screen centre — an
      // armed measure mode would silently place points. Exit it on entry.
      setMeasureActive(false);
      setPendingPoint(null);
    }
    onToggleWalkthrough?.();
  }, [walkthroughActive, cameraType, onToggleWalkthrough]);

  // D4 (EBATT-382): the restore's precondition is "SceneController's handle closes over
  // live controls", NOT "one frame has elapsed" — those coincide at 60 fps and diverge
  // under a software rasteriser. Retry across frames until the handle accepts the pose,
  // bounded so a genuinely absent controller can never spin.
  useEffect(() => {
    if (walkthroughActive || !savedPoseRef.current) return;
    const pose = savedPoseRef.current;
    savedPoseRef.current = null;
    let raf = 0;
    let attempts = 0;
    const tryRestore = (): void => {
      if (controllerRef.current?.setCameraPose(pose) === true) return;
      if (++attempts >= POSE_RESTORE_MAX_FRAMES) return;
      raf = requestAnimationFrame(tryRestore);
    };
    raf = requestAnimationFrame(tryRestore);
    return () => cancelAnimationFrame(raf);
  }, [walkthroughActive]);

  // EBATT-387 Sprint 2: "full" (the default, and the only tier the product ever
  // resolves) yields shadows === true, i.e. the bare `shadows` prop this
  // replaced. dpr and preserveDrawingBuffer are deliberately untouched.
  const renderCostSettings = resolveRenderCostSettings(readRenderCostTier());

  return (
    <div className="relative w-full h-full">
      <Canvas
        key={cameraType}
        orthographic={isOrtho}
        camera={isOrtho ? ORTHO_DEFAULTS : PERSP_DEFAULTS}
        shadows={renderCostSettings.shadows}
        dpr={[1, 2]}
        gl={{ preserveDrawingBuffer: true }}
      >
        <QualityModeProvider mode={qualityMode}>
          <World
            data={data}
            sceneData={sceneData}
            showStats={showStats}
            activePreset={activePreset}
            controllerRef={controllerRef}
            showAnnotations={showAnnotations}
            sectionActive={sectionActive}
            placementMode={placementMode}
            onWallPick={onWallPick}
            systemVoltage={systemVoltage}
            // D5b: drei PointerLockControls force-centres the R3F raycast while
            // mounted — disarm cabinet drag (armed = Boolean(onPlacementCommit)).
            onPlacementCommit={walkthroughActive ? undefined : onPlacementCommit}
            measureActive={measureActive}
            measurements={measurements}
            pendingPoint={pendingPoint}
            onMeasurePick={handleMeasurePick}
            onMeasureDelete={handleMeasureDelete}
            walkthroughActive={walkthroughActive}
            onWalkthroughExit={onWalkthroughExit}
          />
        </QualityModeProvider>
      </Canvas>
      {/* EBATT-311: HUD chip — plain HTML overlay sibling of <Canvas> (BUG-FIX-144). */}
      {walkthroughActive && (
        <div
          data-testid="walkthrough-hud"
          style={{ position: "absolute", bottom: 16, left: "50%", transform: "translateX(-50%)", pointerEvents: "none", zIndex: 10 }}
          className="rounded-lg bg-slate-800/90 border border-slate-600 px-3 py-1.5 text-xs text-slate-200 backdrop-blur-sm shadow-lg"
        >
          Walk-through — WASD move · click for mouse look · Esc to exit
        </div>
      )}
      {hasScene && onPresetSelect && (
        <ViewToolbarOverlay
          controllerRef={controllerRef}
          activePreset={activePreset}
          onPresetSelect={onPresetSelect}
          presets={toolbarPresets}
          annotationsVisible={showAnnotations}
          onToggleAnnotations={toggleAnnotations}
          sectionActive={sectionActive}
          onToggleSection={toggleSection}
          qualityMode={qualityMode}
          onToggleQuality={toggleQuality}
          // D2: measure props reach the toolbar in spatial mode ONLY (spec §4.4 —
          // FR-304 is a room-planning feature; fixture mode gets no measure button).
          {...(sceneData
            ? {
                measureActive,
                onToggleMeasure: toggleMeasure,
                measurementCount: measurements.length,
                onClearMeasurements: clearMeasurements,
                walkthroughActive,
                // D3: only when the client passed the prop — else no button.
                onToggleWalkthrough: onToggleWalkthrough ? handleToggleWalkthrough : undefined,
              }
            : {})}
        />
      )}
      {hasScene && (
        <ExportButtonOverlay
          controllerRef={controllerRef}
          dxf={sceneData && dxfProjectId ? { projectId: dxfProjectId, sceneData, systemVoltage } : undefined}
        />
      )}
    </div>
  );
}
