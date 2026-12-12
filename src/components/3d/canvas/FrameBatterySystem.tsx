"use client";

import { memo, useEffect } from "react";
import { type CameraControls } from "@react-three/drei/core/CameraControls";
import { useThree } from "@react-three/fiber";
import { Vector3 } from "three";

import type { BatterySystemData } from "@/lib/3d/battery-system-schema";

function FrameBatterySystem({
  data,
}: {
  data: BatterySystemData;
}): React.ReactElement | null {
  const controls = useThree((state) => state.controls as CameraControls | null);

  useEffect(() => {
    // r3f registers CameraControls into the store after the first
    // commit, so `controls` is genuinely null on the initial pass (#566).
    if (!controls) return;
    const cc = controls;

    async function positionCamera(): Promise<void> {
      if (!data) return;

      const cameraHeight = data.layout.total_system_height;
      const target = new Vector3(0, data.layout.total_system_height / 2, 0);

      const maxDimension = Math.max(
        data.layout.total_system_width,
        data.layout.total_system_height,
        data.layout.total_system_depth,
      );

      const distance = Math.min(3, Math.max(1, maxDimension * 0.5));

      const cameraPosition = new Vector3(
        -distance * 0.95,
        cameraHeight,
        distance * 1.75,
      );

      await cc.setLookAt(
        cameraPosition.x,
        cameraPosition.y,
        cameraPosition.z,
        target.x,
        target.y,
        target.z,
        true,
      );
    }

    void positionCamera().catch((err: unknown) => {
      console.error("FrameCamera: setLookAt failed", err);
    });
  }, [data, controls]);

  return null;
}

export default memo(FrameBatterySystem, (prev, next) => {
  return (
    prev.data &&
    prev.data.layout.total_system_height ===
      next.data.layout.total_system_height &&
    prev.data.layout.total_system_width ===
      next.data.layout.total_system_width &&
    prev.data.layout.total_system_depth === next.data.layout.total_system_depth
  );
});
