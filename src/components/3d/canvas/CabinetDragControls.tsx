"use client";

/**
 * EBATT-309 Sprint 4 — drag-to-edit controls for spatial scene cabinets.
 * Owns the cabinet map formerly inlined in Stage.tsx, wrapping each unit in a
 * pointer-handling group. Ships dark: without `onPlacementCommit` it renders
 * the map identically and attaches no handlers (Sprint 5 threads the prop).
 * Drag (spec §4.4): pointer-down on a wrapper records the world-space grab
 * offset; moves land on an invisible y=0 floor pick plane, snap/clamp the
 * proposal and re-validate clearances client-side (ghost tint = verdict);
 * pointer-up on the plane commits, Escape cancels. Open racks need no special
 * casing: R3F events bubble from child meshes to the wrapper group, and
 * SpatialCabinet dispatches to OpenRack internally.
 */
import { useEffect, useRef, useState } from "react";
import { useThree, type ThreeEvent } from "@react-three/fiber";
import type { PositionedCabinet, SceneData } from "@/lib/3d/spatial-bridge";
import {
  applyOverridesToScene,
  footprintOf,
  renderPositionToOverride,
  snapAndClampRenderPosition,
  type PlacementOverrideEntry,
} from "@/lib/3d/placement-overrides";
import { MemoSpatialCabinet } from "./SpatialCabinet";

export const DRAG_VALID_COLOR = "#16a34a";
export const DRAG_INVALID_COLOR = "#dc2626";

type DragState = { rackId: string; x: number; z: number; valid: boolean };
/** A unit wrapper's pointer-down handler. */
type UnitDownHandler = (e: ThreeEvent<PointerEvent>) => void;
/** The last target a drag published, with the inputs its verdict was validated against. */
type PublishedTarget = { x: number; z: number; scene: SceneData; systemVoltage: number };

type CabinetDragControlsProps = {
  scene: SceneData;
  systemVoltage: number;
  showAnnotations: boolean;
  annotatedRackId: string | null;
  /** Candidate-space commit; absent ⇒ dragging disabled (ships dark). */
  onPlacementCommit?: (rackId: string, entry: PlacementOverrideEntry) => void;
};

export default function CabinetDragControls({
  scene,
  systemVoltage,
  showAnnotations,
  annotatedRackId,
  onPlacementCommit,
}: CabinetDragControlsProps): React.ReactElement {
  // Exactly ONE useState in this component — the queue-controlled harness in
  // cabinet-drag-controls.test.tsx seeds drag state by useState call order
  // and breaks if another useState is added.
  const [drag, setDrag] = useState<DragState | null>(null);
  const grabOffsetRef = useRef<{ dx: number; dz: number }>({ dx: 0, dz: 0 });
  // EBATT-784: the last snapped target this drag published, with the scene and voltage it was
  // validated against. A move that matches all four does no validation and no setDrag. A ref,
  // not `drag`: two moves can land before React re-renders.
  const lastTargetRef = useRef<PublishedTarget | null>(null);
  // EBATT-784: one pointer-down handler per cabinet object, so the wrappers' props stay identical
  // across drag updates (scene.cabinets keeps its objects until a commit replaces the scene).
  const unitDownRef = useRef(new WeakMap<PositionedCabinet, UnitDownHandler>());
  const { controls } = useThree();

  const armed = Boolean(onPlacementCommit);
  const dragging = drag != null;
  const draggedCabinet = drag
    ? scene.cabinets.find((c) => c.rackId === drag.rackId)
    : undefined;

  // Camera suppression — useWallPlacement.tsx L83–90 discipline (side effect,
  // never mutate controls during render; `controls` arrives async after
  // CameraControls mounts, so it stays in deps). Keyed on the `dragging`
  // BOOLEAN — per-move setDrag calls must not churn the disable/enable cycle.
  useEffect(() => {
    const c = controls as { enabled: boolean } | null;
    if (!c || !dragging) return;
    c.enabled = false;
    return () => {
      c.enabled = true;
    };
  }, [controls, dragging]);

  // Drag-scoped window listeners: Esc cancels; window pointerup is the
  // stuck-drag guard — a release ON the pick plane commits first via the R3F
  // handler on the same DOM event (canvas before window in the bubble path),
  // so this fallback no-ops, while a release OFF the canvas cancels instead
  // of leaving the camera locked.
  useEffect(() => {
    if (!dragging) return;
    const onKeyDown = (e: KeyboardEvent): void => {
      if (e.key === "Escape") setDrag(null);
    };
    const onPointerUp = (): void => setDrag(null);
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("pointerup", onPointerUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("pointerup", onPointerUp);
    };
  }, [dragging]);

  const handleUnitDown =
    (cabinet: PositionedCabinet): UnitDownHandler =>
    (e: ThreeEvent<PointerEvent>): void => {
      e.stopPropagation();
      // e.point is already world-space (useWallPlacement precedent).
      grabOffsetRef.current = {
        dx: cabinet.position.x - e.point.x,
        dz: cabinet.position.z - e.point.z,
      };
      lastTargetRef.current = null;
      setDrag({
        rackId: cabinet.rackId,
        x: cabinet.position.x,
        z: cabinet.position.z,
        valid: cabinet.isCompliant,
      });
    };

  const unitDownOf = (cabinet: PositionedCabinet): UnitDownHandler => {
    const cached = unitDownRef.current.get(cabinet);
    if (cached) return cached;
    const handler = handleUnitDown(cabinet);
    unitDownRef.current.set(cabinet, handler);
    return handler;
  };

  const handleFloorMove = (e: ThreeEvent<PointerEvent>): void => {
    if (!drag || !draggedCabinet) return;
    e.stopPropagation();
    const target = snapAndClampRenderPosition(
      { x: e.point.x + grabOffsetRef.current.dx, z: e.point.z + grabOffsetRef.current.dz },
      footprintOf(draggedCabinet),
      scene.room,
    );
    const last = lastTargetRef.current;
    if (
      last && last.x === target.x && last.z === target.z &&
      last.scene === scene && last.systemVoltage === systemVoltage
    ) return;
    lastTargetRef.current = { x: target.x, z: target.z, scene, systemVoltage };
    const proposal = applyOverridesToScene(
      scene,
      { [drag.rackId]: renderPositionToOverride(target, scene.room) },
      systemVoltage,
    );
    const unit = proposal.cabinets.find((c) => c.rackId === drag.rackId);
    setDrag({ rackId: drag.rackId, x: target.x, z: target.z, valid: unit?.isCompliant ?? false });
  };

  const handleFloorUp = (e: ThreeEvent<PointerEvent>): void => {
    if (!drag) return;
    e.stopPropagation();
    onPlacementCommit?.(
      drag.rackId,
      renderPositionToOverride({ x: drag.x, z: drag.z }, scene.room),
    );
    setDrag(null);
  };

  const fp = draggedCabinet ? footprintOf(draggedCabinet) : null;

  return (
    <>
      {scene.cabinets.map((cabinet) => {
        // Dragged unit renders at the live proposal; others keep their
        // original object (reference-stable — the dark tree is unchanged).
        const displayed: PositionedCabinet =
          drag && cabinet.rackId === drag.rackId
            ? { ...cabinet, position: { x: drag.x, y: cabinet.position.y, z: drag.z } }
            : cabinet;
        return (
          <group
            key={cabinet.rackId}
            onPointerDown={armed ? unitDownOf(cabinet) : undefined}
          >
            <MemoSpatialCabinet
              cabinet={displayed}
              showAnnotations={showAnnotations && cabinet.rackId === annotatedRackId}
              // EBATT-617: in an equipment scene the only kind "cabinet" units are the overflow battery cabinets
              // (overflowBomLines in src/lib/3d/bom-battery-in-cabinet.ts); their walls render see-through.
              seeThrough={scene.equipmentRack !== undefined && cabinet.kind === "cabinet"}
            />
          </group>
        );
      })}
      {drag && fp && (
        <>
          {/* Floor pick plane — drag-only; opacity-0 material, NOT
              visible={false} (R3F raycast skips invisible meshes). */}
          <mesh
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, 0, 0]}
            onPointerMove={handleFloorMove}
            onPointerUp={handleFloorUp}
          >
            <planeGeometry args={[scene.room.length, scene.room.width]} />
            <meshBasicMaterial transparent opacity={0} depthWrite={false} />
          </mesh>
          {/* Clearance ghost — footprint-sized, verdict-tinted (−π/2 X-rotation: width→X, depth→Z). */}
          <mesh position={[drag.x, 0.01, drag.z]} rotation={[-Math.PI / 2, 0, 0]}>
            <planeGeometry args={[fp.width, fp.depth]} />
            <meshBasicMaterial
              color={drag.valid ? DRAG_VALID_COLOR : DRAG_INVALID_COLOR}
              transparent
              opacity={0.35}
              depthWrite={false}
            />
          </mesh>
        </>
      )}
    </>
  );
}
