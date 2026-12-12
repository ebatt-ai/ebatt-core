"use client";

import { type RefObject, useCallback, useEffect, useRef } from "react";
import { useThree } from "@react-three/fiber";
import { type CameraControls } from "@react-three/drei/core/CameraControls";
import * as THREE from "three";

import { type CameraPreset, type SceneBounds } from "@/lib/3d/camera-presets";
import { applyPreset } from "@/lib/3d/apply-preset";
import { captureScreenshot } from "@/lib/3d/screenshot";
import { exportSceneToGLB } from "@/lib/3d/gltf-exporter";

export type CameraPose = {
  position: [number, number, number];
  target: [number, number, number];
};

export type SceneControllerHandle = {
  applyPreset: (preset: CameraPreset, bounds: SceneBounds) => void;
  takeScreenshot: (presetName?: string) => void;
  exportScene: () => Promise<void>;
  /** NEW — null when controls are absent (e.g. during walk-through). */
  getCameraPose: () => CameraPose | null;
  /** True when the pose was applied; false when controls are absent (was a silent no-op). */
  setCameraPose: (pose: CameraPose) => boolean;
};

type SceneControllerProps = {
  controllerRef: RefObject<SceneControllerHandle | null>;
  bounds: SceneBounds | null;
  activePreset?: CameraPreset | null;
};

/**
 * Bridges the imperative scene API (camera controls, screenshot, GLB export)
 * out of the Canvas tree to overlay buttons rendered as siblings of <Canvas>.
 * Mounts inside the Canvas — no visible output.
 */
export default function SceneController({
  controllerRef,
  bounds,
  activePreset,
}: SceneControllerProps): null {
  const controls = useThree(
    (state) => state.controls as CameraControls | null,
  );
  const gl = useThree((state) => state.gl);
  const camera = useThree((state) => state.camera);
  const scene = useThree((state) => state.scene);
  const invalidate = useThree((state) => state.invalidate);
  const appliedRef = useRef<string | null>(null);

  const applyPresetCb = useCallback(
    (preset: CameraPreset, presetBounds: SceneBounds): void => {
      if (!controls) return;
      void applyPreset(preset, presetBounds, controls, invalidate, camera);
    },
    [controls, invalidate, camera],
  );

  const takeScreenshotCb = useCallback(
    (presetName?: string): void => {
      invalidate();
      requestAnimationFrame(() => {
        captureScreenshot(gl.domElement, presetName);
      });
    },
    [gl, invalidate],
  );

  const exportSceneCb = useCallback(async (): Promise<void> => {
    await exportSceneToGLB(scene);
  }, [scene]);

  const getCameraPoseCb = useCallback((): CameraPose | null => {
    // Null during walk-through — drei makeDefault nulls state.controls on
    // <Controls/> unmount (§2.3). D2: fresh Vector3s, mode-enter frequency.
    if (!controls) return null;
    const position = controls.getPosition(new THREE.Vector3());
    const target = controls.getTarget(new THREE.Vector3());
    return { position: [position.x, position.y, position.z], target: [target.x, target.y, target.z] };
  }, [controls]);

  const setCameraPoseCb = useCallback(
    (pose: CameraPose): boolean => {
      // EBATT-382 (arm R-roundtrip): the caller retries until this returns true,
      // so the controls-absent path must be reported, not swallowed.
      if (!controls) return false;
      const [px, py, pz] = pose.position;
      const [tx, ty, tz] = pose.target;
      // D1: enableTransition=false — exit-restore must land instantly.
      void controls.setLookAt(px, py, pz, tx, ty, tz, false);
      invalidate();
      return true;
    },
    [controls, invalidate],
  );

  useEffect(() => {
    controllerRef.current = {
      applyPreset: applyPresetCb,
      takeScreenshot: takeScreenshotCb,
      exportScene: exportSceneCb,
      getCameraPose: getCameraPoseCb,
      setCameraPose: setCameraPoseCb,
    };
    return () => {
      controllerRef.current = null;
    };
  }, [controllerRef, applyPresetCb, takeScreenshotCb, exportSceneCb, getCameraPoseCb, setCameraPoseCb]);

  useEffect(() => {
    if (!activePreset || !controls || !bounds) return;
    if (appliedRef.current === activePreset.name) return;

    appliedRef.current = activePreset.name;
    void applyPreset(activePreset, bounds, controls, invalidate, camera);
  }, [activePreset, controls, bounds, invalidate, camera]);

  return null;
}
