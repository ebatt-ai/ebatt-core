"use client";

import { useRef } from "react";
import { useFrame, useThree } from "@react-three/fiber";
import { type Camera, type Matrix4, Vector3 } from "three";

export type RelativeCameraPosition = {
  vertical: "above" | "below" | "center";
  horizontal: "front" | "back" | "left" | "right";
  isFront: boolean;
  isLeft: boolean;
  distance: number;
  verticalAngle: number;
  horizontalAngle: number;
  direction: Vector3;
  cameraForward: Vector3;
};

export type HasPosition = {
  position: Vector3;
  matrixWorld: Matrix4;
};

const cameraPosition = new Vector3();
const objectPosition = new Vector3();
const cameraForward = new Vector3(0, 0, -1);
const direction = new Vector3();

/** RADIANS. Elevation above the horizon past which the camera counts as
 *  "above" (and below its negation, "below"). 60°. */
export const DEFAULT_TOP_ANGLE = Math.PI / 3;
/** RADIANS. Half-width of the front azimuth arc: `horizontal` is `"front"`
 *  only within ±this of the object's +z. 45°. */
export const DEFAULT_SIDE_ANGLE = Math.PI / 4;

/** Per-call classification thresholds, both RADIANS, both optional — an
 *  omitted value falls through to the module default above so a caller that
 *  passes nothing classifies exactly as before (EBATT-BUGFIX-573). */
export type RelativeCameraAngles = {
  sideAngle?: number;
  topAngle?: number;
};

export default function useRelativeCameraPosition(
  objectRef: React.RefObject<HasPosition>,
  angles?: RelativeCameraAngles,
): React.RefObject<RelativeCameraPosition> {
  const camera = useThree((state) => state.camera);
  const sideAngle = angles?.sideAngle ?? DEFAULT_SIDE_ANGLE;
  const topAngle = angles?.topAngle ?? DEFAULT_TOP_ANGLE;
  const positionRef = useRef<RelativeCameraPosition>({
    vertical: "center",
    horizontal: "front",
    isFront: true,
    isLeft: false,
    distance: 0,
    verticalAngle: 0,
    horizontalAngle: 0,
    direction: new Vector3(),
    cameraForward,
  });

  useFrame(() => {
    if (!objectRef.current) return;
    positionRef.current = getRelativeCameraPosition(
      camera,
      objectRef.current,
      sideAngle,
      topAngle,
    );
  });

  return positionRef;
}

function getRelativeCameraPosition(
  camera: Camera,
  object: HasPosition,
  sideAngle: number,
  topAngle: number,
): RelativeCameraPosition {
  cameraPosition.setFromMatrixPosition(camera.matrixWorld);
  objectPosition.setFromMatrixPosition(object.matrixWorld);
  direction.copy(cameraPosition).sub(objectPosition).normalize();

  const verticalAngle = Math.asin(direction.y);
  let vertical: RelativeCameraPosition["vertical"];
  if (direction.y > Math.sin(topAngle)) {
    vertical = "above";
  } else if (direction.y < -Math.sin(topAngle)) {
    vertical = "below";
  } else {
    vertical = "center";
  }

  const horizontalAngle = Math.atan2(direction.x, direction.z);
  let horizontal: RelativeCameraPosition["horizontal"];

  if (horizontalAngle > -sideAngle && horizontalAngle < sideAngle) {
    horizontal = "front";
  } else if (
    horizontalAngle >= sideAngle &&
    horizontalAngle < Math.PI - sideAngle
  ) {
    horizontal = "right";
  } else if (
    horizontalAngle <= -sideAngle &&
    horizontalAngle > -Math.PI + sideAngle
  ) {
    horizontal = "left";
  } else {
    horizontal = "back";
  }

  const isAbove = vertical === "above";
  cameraForward.set(0, 0, -1).applyQuaternion(camera.quaternion);
  const isFront = isAbove
    ? cameraForward.z < 0
    : Math.abs(Math.atan2(direction.x, direction.z)) < Math.PI / 2;
  const isLeft = isAbove
    ? cameraForward.z < 0.5 && cameraForward.x > 0
    : Math.atan2(direction.x, direction.z) < 0;

  return {
    vertical,
    horizontal,
    distance: cameraPosition.distanceTo(objectPosition),
    verticalAngle,
    horizontalAngle,
    direction,
    cameraForward,
    isFront,
    isLeft,
  };
}
