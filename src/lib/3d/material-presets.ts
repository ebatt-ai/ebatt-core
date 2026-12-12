/**
 * FR-301 material preset registry + merge rule (EBATT-308 Sprint 3, spec §4.2).
 *
 * Parameter-level presets only — zero binary assets (Decision 2). Presets
 * NEVER define `color`: semantic colors stay caller-owned (spec §2), e.g.
 * the compliance red/green on racks. The type-only fiber import erases at
 * compile, so this module has no runtime R3F dependency. Nothing consumes
 * it until Sprint 4 threads the seam through Block.tsx.
 */
import { type ThreeElements } from "@react-three/fiber";

import type { QualityMode } from "./quality-mode";

export type MaterialFamily =
  | "cabinetShell"
  | "rackFrame"
  | "shelf"
  | "battery"
  | "equipmentFrame"
  | "faceplate"
  | "equipmentBody"; // EBATT-597 (ADR-025)

/** FR-301 named presets. Values are starting points, tunable at spec review
 *  without contract change (spec §4.2). */
export const MATERIAL_PRESETS: Record<
  MaterialFamily,
  ThreeElements["meshStandardMaterial"]
> = {
  // powder-coat
  cabinetShell: { roughness: 0.55, metalness: 0.35, envMapIntensity: 0.9 },
  // galvanized
  rackFrame: { roughness: 0.35, metalness: 0.85, envMapIntensity: 1.1 },
  shelf: { roughness: 0.35, metalness: 0.85, envMapIntensity: 1.1 },
  // polycarbonate
  battery: {
    roughness: 0.25,
    metalness: 0.05,
    envMapIntensity: 0.7,
    opacity: 0.92,
  },
  // galvanized (= rackFrame)
  equipmentFrame: { roughness: 0.35, metalness: 0.85, envMapIntensity: 1.1 },
  // powder-coat (= cabinetShell)
  faceplate: { roughness: 0.55, metalness: 0.35, envMapIntensity: 0.9 },
  // powder-coat, matte (PRD v2 §4.4: roughness 0.7)
  equipmentBody: { roughness: 0.7, metalness: 0.35, envMapIntensity: 0.9 },
};

/**
 * The one merge rule (pure; unit-pinned):
 *  - mode "engineering" OR family undefined → returns callerProps UNCHANGED
 *    (referential identity — the Engineering-invariance contract).
 *  - mode "presentation" → { ...callerProps, ...MATERIAL_PRESETS[family] }.
 */
export function resolveMaterialProps(
  mode: QualityMode,
  family: MaterialFamily | undefined,
  callerProps: ThreeElements["meshStandardMaterial"] | undefined,
): ThreeElements["meshStandardMaterial"] | undefined {
  if (mode !== "presentation" || family === undefined) return callerProps;
  return { ...callerProps, ...MATERIAL_PRESETS[family] };
}
