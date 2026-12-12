/**
 * Design Studio clearance presets and the owner ruling of 2026-11-23 (plan item P09, PRD L(a)).
 * Millimetres. Every preset figure is a PRACTICE value, not a standard figure: the ruling requires
 * that caveat on every preset. The one grounded default is the 100 mm rear/side clearance
 * (HOPPECKE 7140203152 V1.4, Tab. 5-1, "Battery to wall 100 mm").
 *
 * EBATT-820 ships two owner-approved, warn-only advisories: an aisle below 600 mm (EN 50272-2:2001
 * cl. 10.4.1, ESCAPE_PATH_MIN_MM) and a between-blocks gap below 5 mm for VRLA batteries in an
 * enclosure (cl. 10.3.1, ENCLOSURE_VRLA_GAP_MIN_MM). AISLE_DEPTH_FACTOR, AISLE_HELP and
 * aisleWidthWarning keep the Hoppecke 1.5 × cell depth recommendation (Tab. 5-1, citing IEC
 * 62485-2) alongside the 600 mm minimum. The repository holds no standard text, so the two figures
 * are owner-approved inputs; no preset gained a sourced figure.
 *
 * Pure: no React and no client import, so a src/lib test can load it under vitest's node env.
 * `ClearancePresetKey` is re-derived in DesignFormPanel.tsx (where it always lived) so
 * src/lib/spatial/sector-presets.ts keeps its existing type-only import.
 */

/** The caveat every preset carries (owner ruling, 2026-11-23). */
export const CLEARANCE_PRACTICE_NOTE =
  "Practice value; confirm against the manufacturer's installation manual.";

/** The studio's default rear/side clearance, mm — Hoppecke Tab. 5-1 "Battery to wall 100 mm". */
export const STUDIO_DEFAULT_REAR_MM = 100;
export const STUDIO_DEFAULT_SIDE_MM = 100;

/** Citation shown with the rear/side default in the studio. */
export const REAR_SIDE_DEFAULT_HELP =
  'Default 100 mm — Hoppecke installation instructions Tab. 5-1: "Battery to wall 100 mm".';

export const CLEARANCE_PRESETS = {
  telecom_indoor: { label: "Telecom Indoor", rear: 25, side: 25, above_terminals: 280, between_blocks: 10, shelf_thickness: 10, note: CLEARANCE_PRACTICE_NOTE },
  utility_standard: { label: "Utility Substation", rear: 50, side: 50, above_terminals: 350, between_blocks: 15, shelf_thickness: 12, note: CLEARANCE_PRACTICE_NOTE },
  data_centre: { label: "Data Centre", rear: 50, side: 50, above_terminals: 300, between_blocks: 15, shelf_thickness: 10, note: CLEARANCE_PRACTICE_NOTE },
  outdoor_nema: { label: "Outdoor / NEMA", rear: 75, side: 75, above_terminals: 400, between_blocks: 25, shelf_thickness: 15, note: CLEARANCE_PRACTICE_NOTE },
  custom: { label: "Custom", rear: STUDIO_DEFAULT_REAR_MM, side: STUDIO_DEFAULT_SIDE_MM, above_terminals: 180, between_blocks: 10, shelf_thickness: 10, note: CLEARANCE_PRACTICE_NOTE },
} as const;

/** EBATT-820: EN 50272-2:2001 cl. 10.4.1 escape-path minimum, mm. Warn-only (OD-1). */
export const ESCAPE_PATH_MIN_MM = 600;

/** EBATT-820: EN 50272-2:2001 cl. 10.3.1 minimum between-blocks gap for VRLA batteries in an
 *  enclosure, mm. Rack and room layouts keep the practice-value note (OD-3). */
export const ENCLOSURE_VRLA_GAP_MIN_MM = 5;

/** Aisle width must be at least this multiple of the cell (battery) depth — Hoppecke Tab. 5-1,
 *  citing IEC 62485-2. A recommendation, not an enforced limit. */
export const AISLE_DEPTH_FACTOR = 1.5;

/** Shipped help line under the aisle field. Names every reading: the 600 mm EN 50272-2:2001
 *  cl. 10.4.1 escape-path minimum, Hoppecke's 1.5 × cell depth recommendation and EN Note 1's
 *  1.5 × cell width / 1,200 mm; Hoppecke's 500 mm reading stays unconfirmed. Nothing is enforced. */
export const AISLE_HELP =
  "EN 50272-2:2001 cl. 10.4.1 gives a 600 mm escape-path minimum. Hoppecke Tab. 5-1 recommends an aisle of at least " +
  "1.5 × cell depth (citing IEC 62485-2), and EN 50272-2:2001 Note 1 recommends 1.5 × cell width or 1,200 mm. " +
  "Hoppecke's 500 mm reading is unconfirmed. These are warnings only; nothing is enforced.";

/** True for the one chemistry the 5 mm figure is scoped to. `BATTERY_CHEMISTRIES`
 *  (src/lib/batteries/schemas.ts:10) holds "VRLA"; this module stays dependency-free,
 *  and the hand-off payload is untyped sessionStorage, so the check is tolerant. */
export function isVrlaChemistry(chemistry: string | null | undefined): boolean {
  return typeof chemistry === "string" && chemistry.trim().toUpperCase() === "VRLA";
}

/** Why the between-blocks gap is below its minimum, or null when it is not, cannot be
 *  judged, or the layout/chemistry is out of scope. Warn only: no caller enforces it. */
export function betweenBlocksWarning(
  gapMm: number | null,
  isVrla: boolean,
  isEnclosure: boolean,
): string | null {
  if (!isEnclosure || !isVrla) return null;
  if (gapMm === null || !Number.isFinite(gapMm)) return null;
  if (gapMm < 0) return null;
  if (gapMm >= ENCLOSURE_VRLA_GAP_MIN_MM) return null;
  return `Between-block gap ${gapMm} mm is below the ${ENCLOSURE_VRLA_GAP_MIN_MM} mm minimum for VRLA batteries in an enclosure (EN 50272-2:2001 cl. 10.3.1).`;
}

/** Why the aisle width is below a minimum, or null when it is not (or cannot be judged).
 *  Warn only: no caller enforces either figure. */
export function aisleWidthWarning(
  aisleWidthMm: number | null,
  cellDepthMm: number | null,
): string | null {
  if (aisleWidthMm === null || !Number.isFinite(aisleWidthMm) || aisleWidthMm < 0) return null;
  // EBATT-820 (amendment 9): the EN 50272-2:2001 cl. 10.4.1 escape-path minimum is absolute —
  // it must not depend on a cell depth being known.
  if (aisleWidthMm < ESCAPE_PATH_MIN_MM) {
    return `Aisle width ${aisleWidthMm} mm is below the ${ESCAPE_PATH_MIN_MM} mm escape-path minimum (EN 50272-2:2001 cl. 10.4.1).`;
  }
  // The 1.5 × recommendation still needs a usable cell depth.
  if (cellDepthMm === null || !Number.isFinite(cellDepthMm) || cellDepthMm <= 0) return null;
  const requiredMm = Math.round(cellDepthMm * AISLE_DEPTH_FACTOR * 10) / 10;
  if (aisleWidthMm >= requiredMm) return null;
  return `Aisle width ${aisleWidthMm} mm is below 1.5 × cell depth (${cellDepthMm} mm × 1.5 = ${requiredMm} mm).`;
}
