// scene-to-room-plan.ts — EBATT-255 follow-up (F2: mount DrawingsPanel)
//
// Converts the studio's 3D SceneData (center-origin metres, per-cabinet footprint
// in `data.cabinet`) into the corner-origin RoomPlanInputs the per-project
// drawings route + sheet-composer (`projectRoomPlan`) consume.
//
// Kept in lockstep with PlanViewOverlays — same cabinet centres + footprints — so
// the issued engineering drawings match the on-screen plan exactly (P05 parity).
// Pure + deterministic (no I/O, no Date.now()).
//
// Frame mapping (verified against PlanViewOverlays wall placement; this is the
// RoomPlanInputs input frame, shared with floor-tint.ts and frontBand):
//   world X ∈ [-L/2, +L/2]  (west → east)   →  plan x ∈ [0, L]   (west wall  x = 0)
//   world Z ∈ [-W/2, +W/2]  (north → south) →  plan y ∈ [0, W]   (north wall y = 0)
// projectRoomPlan draws this frame mirrored in y, north up (EBATT-BUGFIX-2373).
// rotation 0 faces +y and π/2 faces +x (unit-front.ts); any other turn throws.
// EBATT-599: an equipment unit (kind "equipmentRack") maps to role "equipment"
// (tag EQ<n> on the GA plan).
import type { SceneData } from "./spatial-bridge";
import type { RoomPlanInputs } from "@/lib/drawings/project-room-plan";
import { sceneDoors } from "./plan-doors";
import { isChargerCabinet } from "./representative-cabinet";
import { wallUnitWorkingSpaceM } from "@/lib/spatial/wall-mount-rules";
import { unitFront } from "./unit-front";

/** @param systemVoltage optional; absent ⇒ no `enclosedFront` key ⇒ today's bytes (EBATT-632 D6). */
export function sceneToRoomPlan(scene: SceneData, systemVoltage?: number): RoomPlanInputs {
  const halfL = scene.room.length / 2;
  const halfW = scene.room.width / 2;
  const doors = sceneDoors(scene);

  return {
    roomLengthM: scene.room.length,
    roomWidthM: scene.room.width,
    cabinets: scene.cabinets.map((c) => {
      // EBATT-767 (OD-3): the front from the rotation; a quarter turn faces +x and swaps width ↔ depth; any other
      // turn than 0 or π/2 throws UnsupportedRotationError naming the unit.
      const front = unitFront(c);
      const widthM = front === "+x" ? c.data.cabinet.depth : c.data.cabinet.width;
      const depthM = front === "+x" ? c.data.cabinet.width : c.data.cabinet.depth;
      return {
        rackId: c.rackId,
        // kind first: isChargerCabinet returns false for an equipment rack.
        role: c.kind === "equipmentRack" ? "equipment" : isChargerCabinet(c) ? "charger" : "battery",
        widthM,
        depthM,
        xM: c.position.x + halfL - widthM / 2,
        yM: c.position.z + halfW - depthM / 2,
        front, // EBATT-767 (Sprint 2): every unit carries its front, not only enclosed ones
        // EBATT-632 (C3, D6): a flagged unit hatches its front working space only; the depth needs the voltage, and
        // without one the key is omitted (callers that pass none keep today's bytes).
        ...(c.enclosed && systemVoltage !== undefined
          ? { enclosedFront: { facing: front, depthM: wallUnitWorkingSpaceM(systemVoltage) } } : {}),
      };
    }),
    ports: (scene.ventPorts ?? []).map((p) => ({
      id: p.id,
      wall: p.wall,
      offsetM: p.offset,
      type: p.type,
      heightM: p.heightM,
      // EBATT-818 (L(b)): carry the airflow class; omit-never-null, so a port without one keeps today's bytes.
      ...(p.airflow === undefined ? {} : { airflow: p.airflow }),
    })),
    // EBATT-800 (PRD S4-3, OD-2): the project's doors, from where PlanViewOverlays reads them. Omitted when there
    // are none, so an absent-key request keeps its drawing hash (omit-never-null).
    ...(doors.length > 0 ? { doors } : {}),
  };
}
