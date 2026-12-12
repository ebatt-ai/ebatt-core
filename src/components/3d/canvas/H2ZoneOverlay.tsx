"use client";

import { useEffect, useMemo } from "react";
import * as THREE from "three";

import { gridToZoneTexture } from "@/lib/3d/h2-zone-texture";
import type { Room3D } from "@/lib/3d/vent-port-geometry";
import type { ConcentrationGrid } from "@/lib/h2-visualization/types";

type H2ZoneOverlayProps = {
  /** Transient concentration grid (one texel per cell). */
  grid: ConcentrationGrid;
  /** Room dimensions; length → world X, width → world Z. */
  room: Room3D;
};

/** Slightly above the floor (y > 0) so the overlay sits on top of the room floor. */
const OVERLAY_Y = 0.01;
/** Floor-plate transparency — see-through enough to read cabinets beneath. */
const OVERLAY_OPACITY = 0.45;

/**
 * Paints the H2 concentration grid on the room floor as a `THREE.DataTexture`.
 *
 * The texture is built inside a `useMemo` keyed on the grid; a `useEffect`
 * cleanup disposes it on replace and on unmount. R3F does not auto-dispose
 * externally-created textures, so without this every fresh H2 run would leak
 * GPU memory (gate review 2026-06-13).
 *
 * Orientation: `NearestFilter` keeps cell edges crisp (no interpolation across
 * zones). `flipY = false` (DataTexture default, set explicitly) maps grid
 * `row = 0` to `worldZ = +width/2`: data row 0 lands at UV `v = 0` → the
 * plane's local `-Y` edge → after `rotation-x = -π/2`, world `Z = +width/2`,
 * matching the coordinate contract `worldZ = width/2 − y2D`. Visual alignment
 * against `VentPortMarker` is confirmed in S4 (overlay is unmounted until then).
 */
export default function H2ZoneOverlay({
  grid,
  room,
}: H2ZoneOverlayProps): React.ReactElement {
  const texture = useMemo(() => {
    const { data, width, height } = gridToZoneTexture(grid);
    const tex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.flipY = false;
    tex.needsUpdate = true;
    return tex;
  }, [grid]);

  // Dispose the previous texture when `grid` changes (replace) and on unmount.
  useEffect(() => {
    return () => {
      texture.dispose();
    };
  }, [texture]);

  return (
    <mesh
      name="H2ZoneOverlay"
      rotation={[-Math.PI / 2, 0, 0]}
      position={[0, OVERLAY_Y, 0]}
    >
      <planeGeometry args={[room.length, room.width]} />
      <meshBasicMaterial
        map={texture}
        transparent
        opacity={OVERLAY_OPACITY}
        depthWrite={false}
        polygonOffset
        polygonOffsetFactor={-1}
        polygonOffsetUnits={-1}
      />
    </mesh>
  );
}
