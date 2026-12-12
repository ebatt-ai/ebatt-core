"use client";

import { memo, useEffect } from "react";
import { type CameraControls } from "@react-three/drei/core/CameraControls";
import { useThree } from "@react-three/fiber";
import { Vector3 } from "three";

type FrameSpatialSceneProps = {
  room: { length: number; width: number; height: number };
};

/**
 * Positions the camera for spatial (room-level) view.
 * Isometric-like angle looking at room center from above-and-back.
 */
function FrameSpatialScene({
  room,
}: FrameSpatialSceneProps): React.ReactElement | null {
  const controls = useThree((state) => state.controls as CameraControls | null);

  useEffect(() => {
    // r3f registers CameraControls into the store after the first
    // commit, so `controls` is genuinely null on the initial pass (#566).
    if (!controls) return;
    const cc = controls;

    async function positionCamera(): Promise<void> {
      const target = new Vector3(0, room.height * 0.3, 0);

      const cameraPosition = new Vector3(
        room.length * 0.8,
        room.height * 2,
        room.width * 0.8,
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
  }, [room, controls]);

  return null;
}

export default memo(FrameSpatialScene, (prev, next) => {
  return (
    prev.room.length === next.room.length &&
    prev.room.width === next.room.width &&
    prev.room.height === next.room.height
  );
});
