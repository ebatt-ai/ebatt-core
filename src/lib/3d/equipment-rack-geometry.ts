/**
 * Equipment-rack mesh layout (EBATT-597; ADR-025; PRD v2 §4.4 mesh table). Pure: an
 * elevation in, Block descriptors out. Metres, rack-local: origin at the body's bottom
 * centre, +Z = the rack front. A wall cabinet's group already sits at its mounting height.
 */
import { RU_MM } from "../calculations/shared/ru-slotting-types";
import type { ComponentType } from "../components/types";
import { RACK_SHELF_FRONT_BACK_ALLOWANCE_MM, RACK_SHELF_USABLE_WIDTH_MM } from "./battery-in-cabinet";
import type { EquipmentRackSceneData, EquipmentSlotSceneData } from "./scene-types";

/** Metres. PRD v2 §4.4 values unless marked judgement. */
export const EQUIPMENT_SCENE = {
  RU_M: RU_MM / 1000,
  POST_SECTION_M: 0.05,
  TOP_PLATE_M: 0.02,
  RAIL_SECTION_M: 0.02,
  RAIL_HALF_SPAN_M: 0.2415, // rail centres at ±483/2 mm
  FACEPLATE_WIDTH_M: 0.483, // 19-inch panel (EIA-310: 482.6 mm)
  FACEPLATE_THICKNESS_M: 0.02,
  FACEPLATE_GAP_M: 0.002, // vertical gap between adjacent faceplates
  MODULE_FIELD_WIDTH_M: 0.44, // judgement: module faces share 440 mm inside the ears (D3)
  MODULE_GAP_M: 0.004,
  MODULE_FACE_THICKNESS_M: 0.01,
  MODULE_PROUD_M: 0.002, // stand-off in front of the faceplate
  BACK_PLATE_M: 0.01, // wall profile only (plan §R3)
  PANEL_THICKNESS_M: 0.002, // judgement: EBATT-613 enclosure side, rear and bottom panels
  BODY_WIDTH_M: 0.45,
  CHASSIS_WALL_M: 0.002, // judgement: sub-rack tray floor and cheeks when module bodies are drawn (EBATT-602 D1)
  FREE_RU_MARKER_M: 0.005,
  FREE_RU_MARKER_OPACITY: 0.15,
  TAG_OFFSET_M: 0.015, // judgement: inside Front elevation's 5 % top margin
} as const;

/** PRD v2 §4.4 palette (judgement, tune at review). */
export const EQUIPMENT_PALETTE: Readonly<Record<ComponentType, string>> = {
  rectifier_module: "#2563eb", subrack: "#1e3a5f", dc_distribution: "#7c3aed",
  mccb_panel: "#b45309", meter_panel: "#0f766e", battery_changeover: "#be123c",
  ac_changeover: "#9f1239", bms_panel: "#4d7c0f", inverter_space: "#475569",
  controller: "#64748b", // EBATT-603: required by Record<ComponentType>; never drawn (no RU slot) (judgement)
  bus_tie: "#64748b", battery_isolator: "#64748b", battery_fuse: "#64748b", lvd: "#64748b", // EBATT-625: never drawn (no RU slot), the controller precedent (judgement)
};
export const INVERTER_SPACE_OPACITY = 0.5;
export const EMPTY_MODULE_COLOR = "#0f172a";
export const EQUIPMENT_FRAME_COLOR = "#6b7280"; // judgement: PRD "frame grey"
/** EBATT-613: judgement, tune at the VISUAL-SHADOW review. Low enough that bodies, trays and battery
 *  tiers read through the side panels from Iso and Rack 3D. */
export const ENCLOSURE_PANEL_OPACITY = 0.3;
/** EBATT-613: the rack group's three.js renderOrder. On a Group it orders every descendant together, so the
 *  whole rack, panels included, draws before the room's translucent walls (renderOrder 0), which write depth. */
export const EQUIPMENT_RACK_GROUP_ORDER = -1;
/** EBATT-613: inside the rack group the panels draw after every other rack mesh (renderOrder 0). They skip
 *  the depth write, so they blend over the bodies already drawn instead of hiding or z-fighting them. */
export const ENCLOSURE_PANEL_RENDER_ORDER = 1;
/** = SpatialCabinet NON_COMPLIANT_COLOR; mirrored, not imported (SpatialCabinet imports EquipmentRack). */
export const EQUIPMENT_NON_COMPLIANT_COLOR = "#7f1d1d";
export const FREE_RU_COLOR = "#ffffff";
export const EQUIPMENT_RACK_TAG = "EQ-1";
/** EBATT-606: = processBatterySystemData's cabinet-mode battery / shelf colours (process-battery-system.ts:57-59);
 *  mirrored, not imported (that module is cabinet-mode processing). */
export const IN_CABINET_BATTERY_COLOR = "#134333";
export const IN_CABINET_SHELF_COLOR = "#161434";
/** EBATT-602: judgement, tune at the VISUAL-SHADOW review. */
export const BODY_TINT_FACTOR = 0.6;
/** Half a millimetre: catalogue mm through the m conversion (the scene-invariants tolerance). */
const DEPTH_EPS_M = 0.0005;

export interface EquipmentMesh {
  key: string;
  size: [number, number, number];
  position: [number, number, number];
  /** Absent for the free-RU marker (PRD: no family). */
  family?: "equipmentFrame" | "faceplate" | "equipmentBody" | "shelf" | "battery";
  color: string;
  opacity?: number;
  /** EBATT-613 enclosure panels only: no depth write, drawn after the rest of the rack. */
  depthWrite?: false;
  renderOrder?: number;
}

/** Bottom of the RU zone: the floor plinth, or the body bottom of a wall cabinet. */
export function ruBaseM(el: EquipmentRackSceneData): number {
  return el.wallMounted ? 0 : el.plinthM;
}

/** Slot bottom and height; startRu is bottom-up and 1-based (ru-slotting-types RackSlot). */
export function slotSpanM(el: EquipmentRackSceneData, s: EquipmentSlotSceneData): { y0: number; h: number } {
  return { y0: ruBaseM(el) + (s.startRu - 1) * EQUIPMENT_SCENE.RU_M, h: s.ruHeight * EQUIPMENT_SCENE.RU_M };
}

/** Faceplate centre z: mounted on the front face of the rails (z = depth/2). */
export function faceplateZ(el: EquipmentRackSceneData): number {
  return el.depthM / 2 + EQUIPMENT_SCENE.FACEPLATE_THICKNESS_M / 2;
}

/** Meshes 1–4: posts (compliance colour), plinth (floor) or back plate (wall), top plate, rails. Then the
 *  EBATT-613 enclosure: translucent side panels and a rear panel (floor) or bottom plate (wall). The front
 *  stays open, no door, so the faceplates read in Front elevation. */
function frameMeshes(el: EquipmentRackSceneData, postColor: string): EquipmentMesh[] {
  const S = EQUIPMENT_SCENE;
  const { widthM: w, depthM: d, heightM: h } = el;
  const at = (
    key: string, size: EquipmentMesh["size"], position: EquipmentMesh["position"], color = EQUIPMENT_FRAME_COLOR,
  ): EquipmentMesh => ({ key, size, position, family: "equipmentFrame", color });
  // Always frame grey, whatever the posts' compliance colour.
  const panel = (key: string, size: EquipmentMesh["size"], position: EquipmentMesh["position"]): EquipmentMesh =>
    ({ ...at(key, size, position), opacity: ENCLOSURE_PANEL_OPACITY, depthWrite: false, renderOrder: ENCLOSURE_PANEL_RENDER_ORDER });
  const [px, pz] = [w / 2 - S.POST_SECTION_M / 2, d / 2 - S.POST_SECTION_M / 2];
  const corners: [number, number][] = [[-px, -pz], [px, -pz], [-px, pz], [px, pz]];
  const base = ruBaseM(el);
  const railH = h - base - S.TOP_PLATE_M;
  const t = S.PANEL_THICKNESS_M;
  return [
    ...corners.map(([x, z], i) => at(`post-${i}`, [S.POST_SECTION_M, h, S.POST_SECTION_M], [x, h / 2, z], postColor)),
    // plan §R3: a wall cabinet's plinthM is its mounting height, never a block.
    el.wallMounted
      ? at("back-plate", [w, h, S.BACK_PLATE_M], [0, h / 2, -d / 2 + S.BACK_PLATE_M / 2])
      : at("plinth", [w, el.plinthM, d], [0, el.plinthM / 2, 0]),
    at("top-plate", [w, S.TOP_PLATE_M, d], [0, h - S.TOP_PLATE_M / 2, 0]),
    ...[-1, 1].map((sx) => at(`rail-${sx}`, [S.RAIL_SECTION_M, railH, S.RAIL_SECTION_M],
      [sx * S.RAIL_HALF_SPAN_M, base + railH / 2, d / 2 - S.RAIL_SECTION_M / 2])),
    // EBATT-613: side and rear panels sit between the posts (outer faces in the posts' planes, never overlapping
    // them); the wall bottom plate spans between the side panels, in front of the back plate. All inside w × h × d.
    ...[-1, 1].map((sx) => panel(`panel-side-${sx}`, [t, railH, d - 2 * S.POST_SECTION_M],
      [sx * (w / 2 - t / 2), base + railH / 2, 0])),
    el.wallMounted
      ? panel("panel-bottom", [w - 2 * t, t, d - S.BACK_PLATE_M], [0, t / 2, S.BACK_PLATE_M / 2])
      : panel("panel-rear", [w - 2 * S.POST_SECTION_M, railH, t], [0, base + railH / 2, -d / 2 + t / 2]),
  ];
}

/** Mesh 5: the slot's faceplate, coloured by component class. */
function faceplate(el: EquipmentRackSceneData, s: EquipmentSlotSceneData): EquipmentMesh {
  const S = EQUIPMENT_SCENE;
  const { y0, h } = slotSpanM(el, s);
  return {
    key: `faceplate-${s.startRu}`, size: [S.FACEPLATE_WIDTH_M, h - S.FACEPLATE_GAP_M, S.FACEPLATE_THICKNESS_M],
    position: [0, y0 + h / 2, faceplateZ(el)], family: "faceplate", color: EQUIPMENT_PALETTE[s.componentType],
    ...(s.componentType === "inverter_space" ? { opacity: INVERTER_SPACE_OPACITY } : {}),
  };
}

/** Mesh 6: one face per sub-rack position, fitted ones first (left to right). */
function moduleFaces(el: EquipmentRackSceneData, s: EquipmentSlotSceneData): EquipmentMesh[] {
  if (s.moduleSlots === undefined) return [];
  const S = EQUIPMENT_SCENE;
  const { y0, h } = slotSpanM(el, s);
  const pitch = S.MODULE_FIELD_WIDTH_M / s.moduleSlots;
  const z = faceplateZ(el) + S.FACEPLATE_THICKNESS_M / 2 + S.MODULE_PROUD_M + S.MODULE_FACE_THICKNESS_M / 2;
  return Array.from({ length: s.moduleSlots }, (_, i): EquipmentMesh => ({
    key: `module-${s.startRu}-${i}`, size: [pitch - S.MODULE_GAP_M, h - S.MODULE_GAP_M, S.MODULE_FACE_THICKNESS_M],
    position: [-S.MODULE_FIELD_WIDTH_M / 2 + pitch * (i + 0.5), y0 + h / 2, z], family: "faceplate",
    color: i < (s.modulesFitted ?? 0) ? EQUIPMENT_PALETTE.rectifier_module : EMPTY_MODULE_COLOR,
  }));
}

/** The palette colour scaled toward black, so a body reads as its slot's colour in shadow, in both tiers. */
export function bodyTint(hex: string, factor: number = BODY_TINT_FACTOR): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const ch = (shift: number): string => Math.round(((n >> shift) & 0xff) * factor).toString(16).padStart(2, "0");
  return `#${ch(16)}${ch(8)}${ch(0)}`;
}

/** Mesh 7, both quality modes (EBATT-602): the body behind the faceplate at catalogue depth, in its
 *  palette tint; none when depth_mm is a P2 data gap (never invented). A sub-rack with a known module
 *  depth is an open tray (floor + two cheeks) so its module bodies stay visible (D1). */
function slotBody(el: EquipmentRackSceneData, s: EquipmentSlotSceneData): EquipmentMesh[] {
  if (s.depthM === null) return [];
  const S = EQUIPMENT_SCENE;
  const { y0, h } = slotSpanM(el, s);
  const [d, z] = [s.depthM, el.depthM / 2 - s.depthM / 2];
  const at = (key: string, size: EquipmentMesh["size"], position: EquipmentMesh["position"]): EquipmentMesh => ({
    key, size, position, family: "equipmentBody", color: bodyTint(EQUIPMENT_PALETTE[s.componentType]),
    ...(s.componentType === "inverter_space" ? { opacity: INVERTER_SPACE_OPACITY } : {}),
  });
  if (s.moduleDepthM === undefined) return [at(`body-${s.startRu}`, [S.BODY_WIDTH_M, h - S.FACEPLATE_GAP_M, d], [0, y0 + h / 2, z])];
  const cheekX = S.BODY_WIDTH_M / 2 - S.CHASSIS_WALL_M / 2;
  return [
    at(`body-${s.startRu}`, [S.BODY_WIDTH_M, S.CHASSIS_WALL_M, d], [0, y0 + S.FACEPLATE_GAP_M / 2 + S.CHASSIS_WALL_M / 2, z]),
    ...[-1, 1].map((sx) => at(`cheek-${s.startRu}-${sx}`, [S.CHASSIS_WALL_M, h - S.FACEPLATE_GAP_M, d], [sx * cheekX, y0 + h / 2, z])),
  ];
}

/** EBATT-602: one solid per FITTED module (face width, slot height, catalogue module depth), from the
 *  faceplate's rear plane back, under its face. Empty positions get none: they stay recessed and dark. */
function moduleBodies(el: EquipmentRackSceneData, s: EquipmentSlotSceneData): EquipmentMesh[] {
  if (s.moduleSlots === undefined || s.moduleDepthM === undefined) return [];
  const S = EQUIPMENT_SCENE;
  const { y0, h } = slotSpanM(el, s);
  const pitch = S.MODULE_FIELD_WIDTH_M / s.moduleSlots;
  const depth = s.moduleDepthM;
  return Array.from({ length: Math.min(s.modulesFitted ?? 0, s.moduleSlots) }, (_, i): EquipmentMesh => ({
    key: `module-body-${s.startRu}-${i}`, size: [pitch - S.MODULE_GAP_M, h - S.MODULE_GAP_M, depth],
    position: [-S.MODULE_FIELD_WIDTH_M / 2 + pitch * (i + 0.5), y0 + h / 2, el.depthM / 2 - depth / 2],
    family: "equipmentBody", color: bodyTint(EQUIPMENT_PALETTE.rectifier_module),
  }));
}

/** EBATT-602 D2: startRu of every slot whose body or module body is deeper than the rack's usable
 *  mounting depth (el.depthM, the depth P2 prunes on). Drawn at full depth, never clipped. */
export function overDeepSlots(el: EquipmentRackSceneData): number[] {
  return el.slots
    .filter((s) => Math.max(s.depthM ?? 0, s.moduleDepthM ?? 0) > el.depthM + DEPTH_EPS_M)
    .map((s) => s.startRu);
}

/** EBATT-606: per used tier, a shelf plate (the 450 mm usable width, mounting depth less the allowance)
 *  starting on the RU-zone floor, and its blocks: front row first, left to right, centred across. */
export function batteryTierMeshes(el: EquipmentRackSceneData): EquipmentMesh[] {
  const t = el.batteryTiers;
  if (!t) return [];
  const { width: w, height: h, depth: d } = t.batteryM;
  const across = Math.max(1, t.blocksAcross);
  const rowWidth = across * w + (across - 1) * t.gapM;
  const allowance = RACK_SHELF_FRONT_BACK_ALLOWANCE_MM / 1000;
  const front = el.depthM / 2 - allowance / 2; // judgement: half the allowance is the front rails
  return t.perTier.flatMap((n, k): EquipmentMesh[] => {
    const y0 = ruBaseM(el) + k * t.tierPitchM;
    return [
      { key: `battery-shelf-${k}`, size: [RACK_SHELF_USABLE_WIDTH_MM / 1000, t.shelfThicknessM, el.depthM - allowance],
        position: [0, y0 + t.shelfThicknessM / 2, 0], family: "shelf", color: IN_CABINET_SHELF_COLOR },
      ...Array.from({ length: n }, (_, i): EquipmentMesh => ({
        key: `battery-${k}-${i}`, size: [w, h, d], family: "battery", color: IN_CABINET_BATTERY_COLOR,
        position: [-rowWidth / 2 + w / 2 + (i % across) * (w + t.gapM), y0 + t.shelfThicknessM + h / 2,
          front - d / 2 - Math.floor(i / across) * (d + t.gapM)],
      })),
    ];
  });
}

/** PRD v2 §4.4 meshes 1–7 plus module bodies, in BOTH quality modes (EBATT-602): frame, then per slot its
 *  faceplate, module faces, body (or tray) and module bodies, then the in-cabinet battery tiers when the
 *  elevation carries them (EBATT-606). An over-deep body turns the posts non-compliant red (D2). */
export function equipmentRackMeshes(el: EquipmentRackSceneData, opts: { compliant: boolean }): EquipmentMesh[] {
  const compliant = opts.compliant && overDeepSlots(el).length === 0;
  const postColor = compliant ? EQUIPMENT_FRAME_COLOR : EQUIPMENT_NON_COMPLIANT_COLOR;
  return [
    ...frameMeshes(el, postColor),
    ...el.slots.flatMap((s) => [faceplate(el, s), ...moduleFaces(el, s), ...slotBody(el, s), ...moduleBodies(el, s)]),
    ...batteryTierMeshes(el),
  ];
}

/** Maximal runs of unoccupied RU, bottom-up; their counts sum to el.freeRu. */
export function freeRuRuns(el: EquipmentRackSceneData): { startRu: number; count: number }[] {
  const used = new Set(el.slots.flatMap((s) => Array.from({ length: s.ruHeight }, (_, k) => s.startRu + k)));
  const runs: { startRu: number; count: number }[] = [];
  for (let ru = 1; ru <= el.usableRu; ru++) {
    if (used.has(ru)) continue;
    const last = runs[runs.length - 1];
    if (last && last.startRu + last.count === ru) last.count += 1;
    else runs.push({ startRu: ru, count: 1 });
  }
  return runs;
}

/** Mesh 8: one translucent marker per free run (annotations only). */
export function freeRuMarkers(el: EquipmentRackSceneData): EquipmentMesh[] {
  const S = EQUIPMENT_SCENE;
  return freeRuRuns(el).map(({ startRu, count }) => ({
    key: `free-${startRu}`, size: [S.FACEPLATE_WIDTH_M, count * S.RU_M, S.FREE_RU_MARKER_M],
    position: [0, ruBaseM(el) + (startRu - 1 + count / 2) * S.RU_M, faceplateZ(el)],
    color: FREE_RU_COLOR, opacity: S.FREE_RU_MARKER_OPACITY,
  }));
}

/** Html anchor for the rack tag (mesh 10): just above the top plate. */
export function rackTagAnchor(el: EquipmentRackSceneData): [number, number, number] {
  return [0, el.heightM + EQUIPMENT_SCENE.TAG_OFFSET_M, 0];
}
