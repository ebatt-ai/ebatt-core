import { RU_MM } from "../calculations/shared/ru-slotting-types";
import { RECTIFIER_DESIGN_AID_NOTE } from "../calculations/shared/reference-only-parameters";
import type { ComponentReviewStatus, ComponentType } from "../components/types";
import { RACK_SHELF_USABLE_WIDTH_MM } from "../3d/battery-in-cabinet";
import { EQUIPMENT_SCENE } from "../3d/equipment-rack-geometry";
import { INDICATIVE_ENVELOPE_LABEL } from "../3d/bom-lines";
import type { SceneData } from "../3d/scene-types";
import { buildDimensionChains } from "./dimensioning";
import { sortedUniqueTicks, toView } from "./project-cabinet";
import type { DrawingView, Hatch, Label, Polyline, Rect } from "./sheet-model";

/**
 * Front elevation of one equipment rack (EBATT-599, ADR-034 projection).
 *
 * Projects an `EquipmentDrawingInputs` into one `DrawingView`: the body
 * outline, a 19-inch faceplate per RU slot, sub-rack module cells (fitted
 * ones cross-hatched), the RU scale on the left edge, slot labels in a
 * column to the right, the free-RU caption and, for the wall profile, the
 * mounting-height note. Model space is mm, y-up, origin at the body's
 * bottom-left. Views are geometry-only: `viewport`/`scaleDenominator` are
 * absent until the sheet composer's `fitToSheet` sets them.
 *
 * Sprint 2 adds the scene → wire converter (`equipmentDrawingInputsFromScene`)
 * and the E-01 sheet notes (`equipmentSheetNotes`).
 *
 * EBATT-807 (PRD S4-5, OD-5): the vertical chain ticks one span per run of
 * contiguous occupied RU — the body bottom, the RU-zone base, the body top and
 * each run's two ends — never one span per slot boundary.
 *
 * Purity: no `Date.now()`, no `Math.random()`, no I/O.
 */

/** One RU slot, mm-domain wire shape. EquipmentSlotSceneData minus the 3D-only fields. */
export interface EquipmentSlotDrawing {
  /** 1-based, bottom-up (RackSlot). */
  startRu: number;
  ruHeight: number;
  componentType: ComponentType;
  /** RackSlot.label = the catalogue component name. */
  label: string;
  modelNumber: string;
  /** Sub-rack slots only; both present or both absent. */
  moduleSlots?: number;
  modulesFitted?: number;
  reviewStatus: ComponentReviewStatus;
}

/** EBATT-606: in-cabinet battery tiers, mm-domain wire shape (EquipmentBatteryTiersSceneData in mm). */
export interface EquipmentBatteryTiersDrawing {
  blockWidthMm: number;
  blockHeightMm: number;
  gapMm: number;
  shelfMm: number;
  tierPitchMm: number;
  /** Blocks per row across the shelf; E-01 draws each tier's front row only. */
  blocksAcross: number;
  /** Blocks per used tier, bottom-up. */
  perTier: number[];
}

/** mm-domain equipment-rack payload for drawings: carried on ComposeDrawingSetInput.equipment and
 *  Zod-mirrored in the routes' _shared.ts. Single source of truth (the RackDrawingInputs precedent). */
export interface EquipmentDrawingInputs {
  profileName: string;
  widthMm: number;
  /** Body height: floor profiles include the plinth, the wall profile is the body only. */
  heightMm: number;
  /** Floor: the plinth inside heightMm. Wall: the underside's mounting height above the floor. */
  plinthMm: number;
  wallMounted: boolean;
  usableRu: number;
  freeRu: number;
  /** Top-down, as the engine returns them. */
  slots: EquipmentSlotDrawing[];
  /** The elevation's worst-of review status, verbatim. */
  reviewStatus: ComponentReviewStatus;
  /** EBATT-606: absent unless batteries sit in the cabinet; absent ⇒ the canonical JSON is unchanged. */
  batteryTiers?: EquipmentBatteryTiersDrawing;
}

export const EQUIPMENT_FRONT_VIEW_ID = "equipment-front";

/** EQUIPMENT_SCENE (metres) → mm, the project-rack.ts RACK_SCENE idiom: Math.round recovers the integers.
 *  For the integer-mm geometry constants only; scene metres go through `toMm`. */
const mmOf = (m: number): number => Math.round(m * 1000);
/** Scene metres → mm at 0.1 mm: profile heights carry RU_MM's 0.05 mm steps rounded to 0.1
 *  (equipment-rack-profiles.ts heightMm), so integer rounding would lose the 583.4 of wall-12u-600. */
const toMm = (m: number): number => Math.round(m * 10000) / 10;
const FACEPLATE_MM = mmOf(EQUIPMENT_SCENE.FACEPLATE_WIDTH_M); // 483
const MODULE_FIELD_MM = mmOf(EQUIPMENT_SCENE.MODULE_FIELD_WIDTH_M); // 440
const MODULE_GAP_MM = mmOf(EQUIPMENT_SCENE.MODULE_GAP_M); // 4
/** Judgement (EBATT-599), mm: RU scale inside the 58.5 mm side margin, the slot-label column,
 *  the caption band above the outline and the wall-note band below it. */
const SCALE_TICK_MM = 20;
const SCALE_LABEL_X_MM = 35;
const LABEL_GAP_MM = 40;
const LABEL_COLUMN_MM = 900;
const CAPTION_BAND_MM = 150;
const WALL_NOTE_BAND_MM = 200;
const HATCH_SPACING_MM = 10;
/** EBATT-606 rule 4: the rail-mounted battery shelf's width, centred in the body. */
const SHELF_WIDTH_MM = RACK_SHELF_USABLE_WIDTH_MM;

/** Bottom of the RU zone: ruBaseM (equipment-rack-geometry.ts) in mm. */
const ruBaseMm = (e: EquipmentDrawingInputs): number => (e.wallMounted ? 0 : e.plinthMm);

/** Height of RU boundary `ruIndex` (0 = bottom of the RU zone). Every RU boundary — slot bottoms,
 *  slot tops and scale ticks — goes through this one expression, so a slot's top and the slot
 *  above's bottom are bit-equal and `sortedUniqueTicks`' exact dedupe collapses them (plan D1). */
const ruY = (e: EquipmentDrawingInputs, ruIndex: number): number => ruBaseMm(e) + ruIndex * RU_MM;

/** One maximal run of contiguous occupied RU, in 0-based boundary indices: the run occupies [lo, hi). */
interface OccupiedRun { lo: number; hi: number }

/** Merges the slots' [startRu-1, startRu-1+ruHeight) intervals into maximal runs. Slots arrive top-down
 *  (the engine's order), so they are sorted by `lo` first. Contiguous or overlapping intervals merge;
 *  a gap keeps two runs. Integer arithmetic only: the wire schema bounds both fields to integers. */
function occupiedRuns(e: EquipmentDrawingInputs): OccupiedRun[] {
  const spans: OccupiedRun[] = e.slots
    .map((s) => ({ lo: s.startRu - 1, hi: s.startRu - 1 + s.ruHeight }))
    .sort((a, b) => a.lo - b.lo);
  const runs: OccupiedRun[] = [];
  for (const s of spans) {
    const last = runs[runs.length - 1];
    if (last !== undefined && s.lo <= last.hi) last.hi = Math.max(last.hi, s.hi);
    else runs.push({ lo: s.lo, hi: s.hi });
  }
  return runs;
}

/** Fitted modules clamped to [0, moduleSlots]: the wire schema bounds each field, not their relation. */
const fittedOf = (s: EquipmentSlotDrawing): number =>
  Math.min(Math.max(s.modulesFitted ?? 0, 0), s.moduleSlots ?? 0);

/** Slot label, e.g. "U11 Flatpack S shelf (C10032.010) — 5/6 modules fitted [unreviewed]". */
export function equipmentSlotLabel(s: EquipmentSlotDrawing): string {
  const top = s.startRu + s.ruHeight - 1;
  const ru = top > s.startRu ? `U${s.startRu}–U${top}` : `U${s.startRu}`;
  const modules = s.moduleSlots !== undefined ? ` — ${fittedOf(s)}/${s.moduleSlots} modules fitted` : "";
  return `${ru} ${s.label} (${s.modelNumber})${modules} [${s.reviewStatus}]`;
}

/** The wall profile's mounting-height note: `plinthMm` is the underside's height, never drawn. */
export function equipmentWallMountNote(e: EquipmentDrawingInputs): string {
  return `Wall-mounted: underside ${e.plinthMm} mm above finished floor`;
}

/** One rect per sub-rack position across the module field, fitted ones first (left to right) and
 *  cross-hatched: the EquipmentRack renderer's fitted/empty convention in 2D. */
function moduleCells(e: EquipmentDrawingInputs, s: EquipmentSlotDrawing, y: number, h: number):
  { rects: Rect[]; hatches: Hatch[] } {
  if (s.moduleSlots === undefined) return { rects: [], hatches: [] };
  const pitch = MODULE_FIELD_MM / s.moduleSlots;
  const x0 = (e.widthMm - MODULE_FIELD_MM) / 2;
  const rects = Array.from({ length: s.moduleSlots }, (_, i): Rect => ({
    x: x0 + i * pitch + MODULE_GAP_MM / 2, y: y + MODULE_GAP_MM / 2, w: pitch - MODULE_GAP_MM, h: h - MODULE_GAP_MM,
  }));
  const hatches = rects.slice(0, fittedOf(s))
    .map((region): Hatch => ({ region, pattern: "cross", spacingMm: HATCH_SPACING_MM }));
  return { rects, hatches };
}

/** The RU scale on the left edge, inside the side margin: a tick at every RU boundary and each
 *  RU's number (1 = bottom) at its centre. */
function ruScale(e: EquipmentDrawingInputs): { polylines: Polyline[]; labels: Label[] } {
  const base = ruBaseMm(e);
  const polylines = Array.from({ length: e.usableRu + 1 }, (_, i): Polyline => ({
    points: [{ x: 0, y: ruY(e, i) }, { x: SCALE_TICK_MM, y: ruY(e, i) }], style: { weight: "thin" },
  }));
  const labels = Array.from({ length: e.usableRu }, (_, i): Label => ({
    at: { x: SCALE_LABEL_X_MM, y: base + (i + 0.5) * RU_MM }, text: `${i + 1}`, anchor: "middle",
  }));
  return { polylines, labels };
}

/** EBATT-606: each used tier's shelf and its front row of blocks, the caption to the right of the zone,
 *  and a vertical tick at each tier's block top. Nothing without tiers. */
function batteryTierEntities(e: EquipmentDrawingInputs): { rects: Rect[]; labels: Label[]; ticks: number[] } {
  const t = e.batteryTiers;
  if (!t) return { rects: [], labels: [], ticks: [] };
  const across = Math.max(1, t.blocksAcross);
  const rowW = across * t.blockWidthMm + (across - 1) * t.gapMm;
  const rects: Rect[] = [];
  const ticks: number[] = [];
  t.perTier.forEach((n, k) => {
    const y = ruBaseMm(e) + k * t.tierPitchMm;
    rects.push({ x: (e.widthMm - SHELF_WIDTH_MM) / 2, y, w: SHELF_WIDTH_MM, h: t.shelfMm });
    for (let i = 0; i < Math.min(n, across); i++) {
      rects.push({ x: (e.widthMm - rowW) / 2 + i * (t.blockWidthMm + t.gapMm), y: y + t.shelfMm, w: t.blockWidthMm, h: t.blockHeightMm });
    }
    ticks.push(y + t.shelfMm + t.blockHeightMm);
  });
  const total = t.perTier.reduce((a, b) => a + b, 0);
  const zoneTop = t.perTier.length * t.tierPitchMm;
  const labels: Label[] = [{
    at: { x: e.widthMm + LABEL_GAP_MM, y: ruBaseMm(e) + zoneTop / 2 }, anchor: "start",
    text: `Batteries: ${total} blocks on ${t.perTier.length} shelves (${t.perTier.join(" + ")}), lowest ${Math.ceil(zoneTop / RU_MM)} RU`,
  }];
  return { rects, labels, ticks };
}

/** Front elevation of one equipment rack (ADR-034 projection). Model mm, y-up, origin at the body's
 *  bottom-left. Geometry-only: viewport/scaleDenominator absent until the composer's fitToSheet.
 *  Pure: no Date.now(), no Math.random(), no I/O. */
export function projectEquipmentRack(e: EquipmentDrawingInputs): DrawingView {
  const base = ruBaseMm(e);
  const faceX = (e.widthMm - FACEPLATE_MM) / 2;
  const rects: Rect[] = [{ x: 0, y: 0, w: e.widthMm, h: e.heightMm }];
  const hatches: Hatch[] = [];
  const { polylines, labels } = ruScale(e);
  const vertical: number[] = [0, base, e.heightMm];
  // EBATT-807 (PRD S4-5, OD-5): one vertical span per run of contiguous occupied RU, not per slot boundary.
  // The RU scale and each slot's "U<lo>–U<hi>" label still identify every unit; a per-slot figure cannot
  // seat in 44.45 mm at 1:20 (6.30 pt of line against 6 pt of figure plus two tick reaches).
  for (const run of occupiedRuns(e)) vertical.push(ruY(e, run.lo), ruY(e, run.hi));
  for (const s of e.slots) {
    const y = ruY(e, s.startRu - 1);
    const top = ruY(e, s.startRu - 1 + s.ruHeight);
    const h = top - y;
    rects.push({ x: faceX, y, w: FACEPLATE_MM, h });
    const cells = moduleCells(e, s, y, h);
    rects.push(...cells.rects);
    hatches.push(...cells.hatches);
    labels.push({ at: { x: e.widthMm + LABEL_GAP_MM, y: y + h / 2 }, text: equipmentSlotLabel(s), anchor: "start" });
  }
  const bt = batteryTierEntities(e);
  rects.push(...bt.rects);
  labels.push(...bt.labels);
  vertical.push(...bt.ticks);
  labels.push({
    at: { x: e.widthMm / 2, y: e.heightMm + CAPTION_BAND_MM / 2 },
    text: `${e.profileName} — ${e.freeRu} of ${e.usableRu} RU free`, anchor: "middle",
  });
  if (e.wallMounted) {
    labels.push({ at: { x: e.widthMm / 2, y: -WALL_NOTE_BAND_MM / 2 }, text: equipmentWallMountNote(e), anchor: "middle" });
  }
  const dimLines = buildDimensionChains([
    { axis: "horizontal", baselineMm: 0, alongMm: 0, ticks: sortedUniqueTicks([0, e.widthMm]), startTier: 1 },
    { axis: "vertical", baselineMm: 0, alongMm: 0, ticks: sortedUniqueTicks(vertical), startTier: 1 },
  ]);
  const below = e.wallMounted ? WALL_NOTE_BAND_MM : 0;
  // 0 - below, not -below: a floor rack's extents start at +0, never -0.
  const bottom = 0 - below;
  return {
    ...toView(EQUIPMENT_FRONT_VIEW_ID, rects, polylines, dimLines, labels),
    hatches,
    // Explicit, not toView's rect/polyline bbox: the slot-label column (right), the caption (top) and
    // the wall note (below) sit outside the rects and would otherwise be clipped by fitToSheet.
    extentsMm: { x: 0, y: bottom, w: e.widthMm + LABEL_COLUMN_MM, h: e.heightMm + CAPTION_BAND_MM + below },
  };
}

/** Scene → wire payload. Null unless the scene came from the equipment bridge (SceneData.equipmentRack
 *  AND a kind:"equipmentRack" unit), the rackDrawingInputsFromScene contract. A slot without
 *  `moduleSlots` gets no module keys at all (not `undefined`), keeping the canonical JSON stable; so does
 *  an elevation without `batteryTiers` (EBATT-606). */
export function equipmentDrawingInputsFromScene(scene: SceneData): EquipmentDrawingInputs | null {
  const unit = scene.cabinets.find((c) => c.kind === "equipmentRack");
  if (!scene.equipmentRack || unit?.kind !== "equipmentRack") return null;
  const el = unit.elevation;
  const t = el.batteryTiers;
  return {
    profileName: el.profileName, widthMm: toMm(el.widthM), heightMm: toMm(el.heightM), plinthMm: toMm(el.plinthM),
    wallMounted: el.wallMounted, usableRu: el.usableRu, freeRu: el.freeRu, reviewStatus: el.reviewStatus,
    slots: el.slots.map((s): EquipmentSlotDrawing => ({
      startRu: s.startRu, ruHeight: s.ruHeight, componentType: s.componentType, label: s.label,
      modelNumber: s.modelNumber, reviewStatus: s.reviewStatus,
      ...(s.moduleSlots !== undefined ? { moduleSlots: s.moduleSlots, modulesFitted: s.modulesFitted ?? 0 } : {}),
    })),
    ...(t ? { batteryTiers: {
      blockWidthMm: toMm(t.batteryM.width), blockHeightMm: toMm(t.batteryM.height), gapMm: toMm(t.gapM),
      shelfMm: toMm(t.shelfThicknessM), tierPitchMm: toMm(t.tierPitchM), blocksAcross: t.blocksAcross, perTier: [...t.perTier],
    } } : {}),
  };
}

/** E-01 notes for an equipment design. Every line is always printed: the worst-of review status is
 *  never hidden, and this sheet shows derived rectifier sizing (fitted module positions), so the
 *  owner's rectifier design-aid ruling (2026-10-05) is quoted verbatim. */
export function equipmentSheetNotes(e: EquipmentDrawingInputs): string[] {
  return [
    `Equipment catalogue data review status (worst of all slots): ${e.reviewStatus} — verify against manufacturer datasheet before construction.`,
    `Slot heights, model data and module positions: ${INDICATIVE_ENVELOPE_LABEL} — catalogue data, confirm with the vendor.`,
    RECTIFIER_DESIGN_AID_NOTE,
    ...(e.wallMounted ? [`${equipmentWallMountNote(e)}; fixings and wall capacity by others.`] : []),
    `RU numbered bottom-up from 1; 1 RU = ${RU_MM} mm.`,
  ];
}
