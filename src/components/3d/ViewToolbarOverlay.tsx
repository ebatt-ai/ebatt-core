"use client";

import { type RefObject, useCallback } from "react";
import {
  Camera,
  Eraser,
  Footprints,
  Ruler,
  RulerDimensionLine,
  Scissors,
  Sparkles,
} from "lucide-react";

import {
  CAMERA_PRESETS,
  type CameraPreset,
} from "@/lib/3d/camera-presets";
import { DEFAULT_QUALITY_MODE, type QualityMode } from "@/lib/3d/quality-mode";
import type { SceneControllerHandle } from "./canvas/SceneController";

type ViewToolbarOverlayProps = {
  controllerRef: RefObject<SceneControllerHandle | null>;
  activePreset?: CameraPreset | null;
  onPresetSelect: (preset: CameraPreset) => void;
  annotationsVisible?: boolean;
  onToggleAnnotations?: () => void;
  sectionActive?: boolean;
  onToggleSection?: () => void;
  qualityMode?: QualityMode;
  onToggleQuality?: () => void;
  /** EBATT-310 (all four below): measure tool — spatial mode only (spec §4.4). */
  measureActive?: boolean;
  onToggleMeasure?: () => void;
  measurementCount?: number;
  onClearMeasurements?: () => void;
  /** EBATT-311 (both below): walk-through mode — spatial mode only (spec §4.5). */
  walkthroughActive?: boolean;
  onToggleWalkthrough?: () => void;
  /** EBATT-597: the preset buttons; BatterySceneCanvas passes presetsFor(scene bounds). */
  presets?: readonly CameraPreset[];
};

/**
 * Camera preset toolbar rendered as a plain HTML overlay anchored to the
 * canvas wrapper (NOT inside the R3F Canvas). Decouples toolbar screen
 * position from camera projection — fixes BUG-FIX-144.
 */
export default function ViewToolbarOverlay({
  controllerRef,
  activePreset,
  onPresetSelect,
  annotationsVisible = false,
  onToggleAnnotations,
  sectionActive = false,
  onToggleSection,
  qualityMode = DEFAULT_QUALITY_MODE,
  onToggleQuality,
  measureActive = false,
  onToggleMeasure,
  measurementCount,
  onClearMeasurements,
  walkthroughActive = false,
  onToggleWalkthrough,
  presets = CAMERA_PRESETS,
}: ViewToolbarOverlayProps): React.ReactElement {
  const handlePresetClick = useCallback(
    (preset: CameraPreset): void => {
      onPresetSelect(preset);
    },
    [onPresetSelect],
  );

  const handleScreenshot = useCallback((): void => {
    controllerRef.current?.takeScreenshot(activePreset?.name);
  }, [controllerRef, activePreset]);

  return (
    <div
      data-testid="view-toolbar"
      style={{
        position: "absolute",
        top: 16,
        right: 16,
        pointerEvents: "auto",
        zIndex: 10,
      }}
    >
      <div className="flex items-center gap-1 rounded-lg bg-slate-800/90 border border-slate-600 p-1 backdrop-blur-sm shadow-lg">
        {presets.map((preset) => (
          <button
            key={preset.name}
            onClick={() => handlePresetClick(preset)}
            title={`${preset.label} View${preset.orthographic ? " (Orthographic)" : ""}`}
            className={`px-2.5 py-1.5 rounded text-xs font-medium transition-colors ${
              activePreset?.name === preset.name
                ? "bg-emerald-600 text-white"
                : "text-slate-300 hover:bg-slate-700 hover:text-white"
            }`}
          >
            {preset.label}
          </button>
        ))}

        <div className="w-px h-5 bg-slate-600 mx-0.5" />

        <button
          onClick={handleScreenshot}
          title="Capture Screenshot (PNG)"
          className="px-2 py-1.5 rounded text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
        >
          <Camera className="h-3.5 w-3.5" />
        </button>

        {onToggleAnnotations && (
          <>
            <div className="w-px h-5 bg-slate-600 mx-0.5" />
            <button
              onClick={onToggleAnnotations}
              title={annotationsVisible ? "Hide Dimensions" : "Show Dimensions"}
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                annotationsVisible
                  ? "bg-blue-600 text-white"
                  : "text-slate-300 hover:bg-slate-700 hover:text-white"
              }`}
            >
              <Ruler className="h-3.5 w-3.5" />
            </button>
          </>
        )}

        {onToggleSection && (
          <button
            onClick={onToggleSection}
            title={sectionActive ? "Disable Section View" : "Enable Section View"}
            className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
              sectionActive
                ? "bg-amber-600 text-white"
                : "text-slate-300 hover:bg-slate-700 hover:text-white"
            }`}
          >
            <Scissors className="h-3.5 w-3.5" />
          </button>
        )}

        {onToggleMeasure && (
          <button
            data-testid="measure-toggle"
            onClick={onToggleMeasure}
            aria-pressed={measureActive}
            title={measureActive ? "Exit Measure Mode (Esc)" : "Measure Distance"}
            className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
              measureActive
                ? "bg-amber-600 text-white"
                : "text-slate-300 hover:bg-slate-700 hover:text-white"
            }`}
          >
            <RulerDimensionLine className="h-3.5 w-3.5" />
          </button>
        )}

        {onClearMeasurements && (measurementCount ?? 0) > 0 && (
          <button
            data-testid="measure-clear"
            onClick={onClearMeasurements}
            title={`Clear ${measurementCount} measurement${measurementCount === 1 ? "" : "s"}`}
            className="px-2 py-1.5 rounded text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
          >
            <Eraser className="h-3.5 w-3.5" />
          </button>
        )}

        {/* EBATT-311 D1: walk-through toggle sits after the measure pair (spec
            §4.5's "after Scissors" slot is occupied by EBATT-310's buttons). */}
        {onToggleWalkthrough && (
          <button
            data-testid="walkthrough-toggle"
            onClick={onToggleWalkthrough}
            aria-pressed={walkthroughActive}
            title={walkthroughActive ? "Exit Walk-through" : "Walk-through (WASD + mouse look)"}
            className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
              walkthroughActive
                ? "bg-violet-600 text-white"
                : "text-slate-300 hover:bg-slate-700 hover:text-white"
            }`}
          >
            <Footprints className="h-3.5 w-3.5" />
          </button>
        )}

        {onToggleQuality && (
          <>
            <div className="w-px h-5 bg-slate-600 mx-0.5" />
            <button
              onClick={onToggleQuality}
              data-testid="quality-toggle"
              aria-pressed={qualityMode === "presentation"}
              title={
                qualityMode === "presentation"
                  ? "Engineering quality"
                  : "Presentation quality"
              }
              className={`px-2 py-1.5 rounded text-xs font-medium transition-colors ${
                qualityMode === "presentation"
                  ? "bg-purple-600 text-white"
                  : "text-slate-300 hover:bg-slate-700 hover:text-white"
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}
