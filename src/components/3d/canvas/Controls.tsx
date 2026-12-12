"use client";

import { useEffect } from "react";
import CameraControlsImpl from "camera-controls";
import { CameraControls } from "@react-three/drei/core/CameraControls";
import { GizmoHelper } from "@react-three/drei/core/GizmoHelper";
import { GizmoViewport } from "@react-three/drei/core/GizmoViewport";
import { useThree } from "@react-three/fiber";

type ControlsProps = {
  maxZoom?: number;
};

type MouseButtonsLike = { left: number; middle: number; right: number; wheel: number };
type CameraControlsLike = { mouseButtons: MouseButtonsLike };

export default function Controls({ maxZoom = 15 }: ControlsProps): React.ReactElement {
  const { invalidate, controls } = useThree();

  useEffect(() => {
    // @ts-expect-error missing type on CameraControls event listener
    controls?.addEventListener("update", () => {
      invalidate();
    });
    // @ts-expect-error missing type on CameraControls event listener
    controls?.addEventListener("transitionstart", () => {
      invalidate();
    });
    return () => {
      // @ts-expect-error missing type on CameraControls removeAllEventListeners
      controls?.removeAllEventListeners();
    };
  }, [invalidate, controls]);

  useEffect(() => {
    if (!controls) return;
    const cc = controls as unknown as CameraControlsLike;
    if (!cc.mouseButtons) return;
    const originalLeft = cc.mouseButtons.left;
    const truckAction = CameraControlsImpl.ACTION.TRUCK;

    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Shift") {
        cc.mouseButtons.left = truckAction;
      }
    };
    const handleKeyUp = (event: KeyboardEvent): void => {
      if (event.key === "Shift") {
        cc.mouseButtons.left = originalLeft;
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("keyup", handleKeyUp);

    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("keyup", handleKeyUp);
      cc.mouseButtons.left = originalLeft;
    };
  }, [controls]);

  return (
    <>
      <CameraControls
        makeDefault
        minPolarAngle={0}
        maxPolarAngle={Math.PI / 2}
        minDistance={0.4}
        maxDistance={15}
        infinityDolly={false}
        minZoom={0.4}
        maxZoom={maxZoom}
      />
      <GizmoHelper
        renderPriority={1}
        autoClear={false}
        onUpdate={() => {
          invalidate();
        }}
        alignment="bottom-right"
        margin={[80, 80]}
      >
        <GizmoViewport
          axisColors={["#9d4b4b", "#2f7f4f", "#3b5b9d"]}
          labels={["X", "Y", "Z"]}
          axisHeadScale={1}
          hideNegativeAxes={false}
          hideAxisHeads={false}
          disabled={false}
          labelColor="white"
        />
      </GizmoHelper>
    </>
  );
}
