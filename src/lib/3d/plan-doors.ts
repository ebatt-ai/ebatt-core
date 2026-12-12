// plan-doors.ts — EBATT-800 (PRD S4-3, OD-2)
// The scene's doors, read from the same place PlanViewOverlays draws its plan glyph from, so both views agree.
// Moved out of the component module: the pure room-plan projection needs it, and a "use client" component module
// would pull React and drei into src/lib/drawings. SceneData does not type `doors` (RoomAnalysis has none,
// generated/types.ts:7302), so the read is one documented cast: any producer that puts `doors` on roomAnalysis
// feeds both views. Absent ⇒ [] (the Studio holds no door today; a door-entry control is out of scope).
import type { PlanDoor } from '../drawings/door-geometry';
import type { SceneData } from './scene-types';

export type Door = PlanDoor;

export function sceneDoors(sceneData: SceneData): Door[] {
  return (sceneData.roomAnalysis as { doors?: Door[] }).doors ?? [];
}
