"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import type { SceneData } from "@/lib/3d/scene-types";
import { getPresetByName, type CameraPreset } from "@/lib/3d/camera-presets";

const BatterySceneCanvas = dynamic(() => import("@/components/3d/BatterySceneCanvas"), { ssr: false });

/** The window global the capture spec sets with page.addInitScript (its SCENE_GLOBAL). */
export const GOLDEN_SCENE_GLOBAL = "__EBATT_GOLDEN_SCENE__";
const FRAME = { width: 1280, height: 800 } as const; // ADR-035: 1280×800, dpr 1
/** Covers the dev overlay and anything the root layout paints; the frame is the whole capture. */
const GOLDEN_Z_INDEX = 99999;
const GOLDEN_BACKGROUND = "#0f172a";
const DEFAULT_VIEW = "front";
/** EBATT-602: `?annotations=1` renders the view toolbar (BatterySceneCanvas keeps showAnnotations internal)
 *  so the capture spec can press "Show Dimensions"; the spec hides the toolbar before capturing. */
const NOOP_PRESET_SELECT = (): void => undefined;

type GoldenState = { scene: SceneData; preset: CameraPreset; annotations: boolean } | { error: string } | null;

/** Renders the injected SceneData at ?view=<preset name>. Fixtures stay out of the bundle. */
export default function GoldenSceneClient(): React.ReactElement {
  const [state, setState] = useState<GoldenState>(null);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const view = params.get("view") ?? DEFAULT_VIEW;
    const scene = (window as unknown as Record<string, SceneData | undefined>)[GOLDEN_SCENE_GLOBAL];
    const preset = getPresetByName(view);
    const annotations = params.get("annotations") === "1";
    setState(scene && preset ? { scene, preset, annotations } : { error: `golden-scene: no scene injected or unknown view "${view}"` });
  }, []);
  if (state === null) return <div id="golden-loading" />;
  if ("error" in state) return <div id="golden-error">{state.error}</div>;
  return (
    <div
      id="golden-root"
      style={{ position: "fixed", left: 0, top: 0, ...FRAME, zIndex: GOLDEN_Z_INDEX, background: GOLDEN_BACKGROUND }}
    >
      <BatterySceneCanvas
        sceneData={state.scene}
        activePreset={state.preset}
        cameraType={state.preset.orthographic ? "orthographic" : "perspective"}
        {...(state.annotations ? { onPresetSelect: NOOP_PRESET_SELECT } : {})}
      />
    </div>
  );
}
