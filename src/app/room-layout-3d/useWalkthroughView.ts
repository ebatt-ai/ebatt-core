"use client";

// EBATT-311 Sprint 3: walk-through view-state hook (spec §4.4), extracted from
// RoomLayout3DClient so the enter/exit state machine is renderHook-testable.
// Enter saves { cameraType, presetName } (D4: the preset NAME, re-resolved via
// getPresetByName on exit — immune to preset-object identity churn), nulls the
// preset and forces perspective (Canvas remounts iff origin orthographic, §2.2).
// Exit restores: a saved preset re-applies; a preset-less origin restores the
// saved cameraType (exact pose = §4.5 canvas layer, Sprint 4). Ships dark.

import { useCallback, useRef, useState } from "react";

import { getPresetByName, type CameraPreset } from "@/lib/3d/camera-presets";
import type { CameraType } from "@/components/3d/BatterySceneCanvas";

type UseWalkthroughViewArgs = {
  cameraType: CameraType;
  activePreset: CameraPreset | null;
  setCameraType: (t: CameraType) => void;
  setActivePreset: (p: CameraPreset | null) => void;
  /** Client hook point — disarm vent-port placementMode on entry. */
  onBeforeEnter?: () => void;
};

export type UseWalkthroughViewResult = {
  walkthroughActive: boolean;
  toggleWalkthrough: () => void;
  /** restore=false: exit without view restore (preset-override path, §3 step 6). */
  exitWalkthrough: (restore?: boolean) => void;
};

type SavedView = { cameraType: CameraType; presetName: string | null };

export function useWalkthroughView({
  cameraType,
  activePreset,
  setCameraType,
  setActivePreset,
  onBeforeEnter,
}: UseWalkthroughViewArgs): UseWalkthroughViewResult {
  const [walkthroughActive, setWalkthroughActive] = useState(false);
  const savedViewRef = useRef<SavedView | null>(null);

  const exitWalkthrough = useCallback(
    (restore: boolean = true): void => {
      setWalkthroughActive(false);
      // D5: take-and-clear BEFORE the restore branches — double-exit is a no-op (T5).
      const saved = savedViewRef.current;
      savedViewRef.current = null;
      if (!restore || !saved) return;

      const preset = saved.presetName !== null ? getPresetByName(saved.presetName) : undefined;
      if (preset) {
        setActivePreset(preset);
        setCameraType(preset.orthographic ? "orthographic" : "perspective");
      } else {
        // Free-orbit origin — exact pose restore is the §4.5 canvas layer's job.
        setCameraType(saved.cameraType);
      }
    },
    [setActivePreset, setCameraType],
  );

  const toggleWalkthrough = useCallback((): void => {
    if (walkthroughActive) {
      exitWalkthrough(true);
      return;
    }
    savedViewRef.current = { cameraType, presetName: activePreset?.name ?? null };
    // Ordering is observable (T1): onBeforeEnter fires before the view resets.
    onBeforeEnter?.();
    setActivePreset(null);
    setCameraType("perspective");
    setWalkthroughActive(true);
  }, [walkthroughActive, exitWalkthrough, cameraType, activePreset, onBeforeEnter, setActivePreset, setCameraType]);

  return { walkthroughActive, toggleWalkthrough, exitWalkthrough };
}
