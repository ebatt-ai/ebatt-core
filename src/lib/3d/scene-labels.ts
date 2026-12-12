/**
 * Studio-canvas label placement (EBATT-602). Pure. The equipment slot-label column, beside the
 * right-hand rails with one label per slot at its slot's height, never closer than MIN_PITCH_M,
 * with a dog-leg leader to the faceplate edge, plus the z-layer every studio-canvas drei Html uses.
 */
import { EQUIPMENT_SCENE, faceplateZ, slotSpanM, type EquipmentMesh } from "./equipment-rack-geometry";
import type { EquipmentRackSceneData, EquipmentSlotSceneData } from "./scene-types";

/** zIndexRange for every studio-canvas Html (D6). It sits below the canvas overlays (zIndex 10) and the
 *  app's z-50 modal/header layer. drei's default [16777271, 0] painted EQ-1 over "Save to a project". */
export const STUDIO_HTML_Z_INDEX_RANGE: [number, number] = [9, 0];

/** Metres unless named. Judgement values, tuned at the VISUAL-SHADOW review (D4). */
export const SLOT_LABEL = {
  COLUMN_GAP_M: 0.04,        // rack side → the column (every label's left edge)
  MIN_PITCH_M: 0.05,         // ≥ one 14 px label at the floor-42u-800 Front-elevation zoom (≈ 360 px/m)
  LEADER_SECTION_M: 0.003,
  LEADER_STANDOFF_M: 0.005,  // in front of the faceplate's front face, so leaders pass before the posts
  NAME_MAX_CHARS: 40,
} as const;
export const LEADER_COLOR = "#cbd5e1";

export interface SlotLabel {
  startRu: number;
  text: string;
  title: string;
  slotY: number;
  anchor: [number, number, number];
}

/** "U11" / "U10–U11" (equipmentSlotLabel's RU format, project-equipment-rack.ts:97) + name cut to ≤ 40 chars. */
export function slotLabelText(s: EquipmentSlotSceneData): { text: string; title: string } {
  const top = s.startRu + s.ruHeight - 1;
  const ru = top > s.startRu ? `U${s.startRu}–U${top}` : `U${s.startRu}`;
  const max = SLOT_LABEL.NAME_MAX_CHARS;
  const name = s.label.length <= max ? s.label : `${s.label.slice(0, max - 1)}…`;
  return { text: `${ru} ${name}`, title: `${ru} ${s.label}` };
}

function leaderZ(el: EquipmentRackSceneData): number {
  return faceplateZ(el) + EQUIPMENT_SCENE.FACEPLATE_THICKNESS_M / 2 + SLOT_LABEL.LEADER_STANDOFF_M;
}

/** One label per slot, in el.slots order. Bottom-up, each label rises to keep MIN_PITCH_M over the one
 *  below; then top-down, nothing goes above the cabinet top. The pitch wins over the bottom bound. */
export function slotLabelLayout(el: EquipmentRackSceneData): SlotLabel[] {
  const P = SLOT_LABEL.MIN_PITCH_M;
  const [x, z] = [el.widthM / 2 + SLOT_LABEL.COLUMN_GAP_M, leaderZ(el)];
  const slotY = el.slots.map((s) => { const { y0, h } = slotSpanM(el, s); return y0 + h / 2; });
  const order = slotY.map((_, i) => i).sort((a, b) => slotY[a] - slotY[b]);
  const y = order.map((i) => slotY[i]);
  for (let k = 1; k < y.length; k++) y[k] = Math.max(y[k], y[k - 1] + P);
  if (y.length > 0) y[y.length - 1] = Math.min(y[y.length - 1], el.heightM - P / 2);
  for (let k = y.length - 2; k >= 0; k--) y[k] = Math.min(y[k], y[k + 1] - P);
  const labelY: number[] = [];
  order.forEach((i, k) => { labelY[i] = y[k]; });
  return el.slots.map((s, i) => ({ startRu: s.startRu, ...slotLabelText(s), slotY: slotY[i], anchor: [x, labelY[i], z] }));
}

/** Per slot: a stub from the faceplate's right edge to the elbow (mid-gap), a riser when the label was
 *  displaced, and a run to the column. Family-less, annotation-only Blocks (D5). */
export function slotLeaderMeshes(el: EquipmentRackSceneData): EquipmentMesh[] {
  const t = SLOT_LABEL.LEADER_SECTION_M;
  const x0 = EQUIPMENT_SCENE.FACEPLATE_WIDTH_M / 2;
  const [xe, x1, z] = [el.widthM / 2 + SLOT_LABEL.COLUMN_GAP_M / 2, el.widthM / 2 + SLOT_LABEL.COLUMN_GAP_M, leaderZ(el)];
  const seg = (key: string, size: EquipmentMesh["size"], position: EquipmentMesh["position"]): EquipmentMesh =>
    ({ key, size, position, color: LEADER_COLOR });
  return slotLabelLayout(el).flatMap(({ startRu, slotY, anchor: [, y] }) => [
    seg(`leader-${startRu}-stub`, [xe - x0, t, t], [(x0 + xe) / 2, slotY, z]),
    ...(Math.abs(y - slotY) > 1e-9 ? [seg(`leader-${startRu}-riser`, [t, Math.abs(y - slotY) + t, t], [xe, (y + slotY) / 2, z])] : []),
    seg(`leader-${startRu}-run`, [x1 - xe, t, t], [(xe + x1) / 2, y, z]),
  ]);
}
