"use client";

import { useEffect, useMemo } from "react";
import { useThree } from "@react-three/fiber";
import * as THREE from "three";

type ClippingPlaneProps = {
  /** Whether the clipping plane is active. */
  enabled: boolean;
  /** Plane normal direction (default: cuts along +X axis). */
  normal?: [number, number, number];
  /** Distance along normal to place the plane (meters). */
  constant?: number;
};

/**
 * Adds a global clipping plane to the WebGL renderer.
 * Used for cross-section/cutaway views of cabinets.
 *
 * Modifies gl.clippingPlanes globally — must clean up on unmount.
 */
export default function ClippingPlane({
  enabled,
  normal = [1, 0, 0],
  constant = 0,
}: ClippingPlaneProps): null {
  const gl = useThree((state) => state.gl);

  const plane = useMemo(
    () => new THREE.Plane(new THREE.Vector3(...normal), constant),
    [normal[0], normal[1], normal[2], constant],
  );

  useEffect(() => {
    if (!enabled) {
      // Remove any previously added plane
      gl.clippingPlanes = gl.clippingPlanes.filter((p) => p !== plane);
      gl.localClippingEnabled = gl.clippingPlanes.length > 0;
      return;
    }

    gl.clippingPlanes = [...gl.clippingPlanes, plane];
    gl.localClippingEnabled = true;

    return () => {
      gl.clippingPlanes = gl.clippingPlanes.filter((p) => p !== plane);
      gl.localClippingEnabled = gl.clippingPlanes.length > 0;
    };
  }, [enabled, plane, gl]);

  return null;
}
