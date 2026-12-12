/**
 * DC-mode pure client core (EBATT-306 Sprint 4, spec §4.4) — form validation,
 * conservative-slot derivation, and the byte-pinned error strings, as
 * unit-testable functions before the generation hook consumes them. The
 * rack-mode.ts extraction precedent, second instantiation. The `FormState`
 * import is type-only — erased at compile time, no runtime cycle (the
 * rack-mode directional rule).
 */
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import { dcEnclosures } from "@/lib/3d/dc-scene-bridge";
import type { OptimizeBodyInput } from "./sector-wiring";
import type { SectorPresetId } from "@/lib/spatial/sector-presets";
import type { FormState } from "./DesignFormPanel";

export interface ValidatedDcInputs {
  roomLength: number;
  roomWidth: number;
  roomHeight: number;
}

export type DcDesignValidation =
  | { ok: true; inputs: ValidatedDcInputs }
  | { ok: false; error: string };

/** Exact user-facing string (asserted byte-exact in tests, the §4.2
 *  rack-mode convention). Exported — the hook consumes it. */
export const NO_DC_PAYLOAD_ERROR =
  "No DC system to place — use Send to Design Studio in the DC System Configurator.";

/** D1: generation-core's "All dimensions…" covers battery dims too —
 *  imprecise in a mode whose only dimension inputs are the room's. */
const DC_ROOM_DIMS_ERROR = "Room dimensions must be positive numbers.";

/** Room-dims-only gate: DC mode has no battery/cabinet inputs, so the base
 *  validateDesignForm is unusable here. Same parses as the base gate. */
export function validateDcDesignForm(form: FormState): DcDesignValidation {
  const roomLength = parseFloat(form.roomLength);
  const roomWidth = parseFloat(form.roomWidth);
  const roomHeight = parseFloat(form.roomHeight);
  if ([roomLength, roomWidth, roomHeight].some((v) => isNaN(v) || v <= 0)) {
    return { ok: false, error: DC_ROOM_DIMS_ERROR };
  }
  return { ok: true, inputs: { roomLength, roomWidth, roomHeight } };
}

/**
 * Conservative slot (spec §2.3): element-wise max over the present enclosures;
 * count = enclosure count (1–2); systemVoltage from the catalog row;
 * unitWeightKg omitted — dc_systems carries no weight columns (§2.8, the
 * EBATT-299 never-guess rule). Feeds the EXISTING buildOptimizeBody unchanged
 * (the deriveRackSpatialInputs pattern). Precondition: dcEnclosures(rec) is
 * non-empty (the hook guards the degenerate payload before calling, plan D2).
 */
export function deriveDcSpatialInputs(
  rec: DcRecommendOptionPayload,
  inputs: ValidatedDcInputs,
  sectorPreset: SectorPresetId,
): OptimizeBodyInput {
  const enclosures = dcEnclosures(rec);
  return {
    room: { length: inputs.roomLength, width: inputs.roomWidth, height: inputs.roomHeight },
    batteryWidth: Math.max(...enclosures.map((e) => e.widthMm)) / 1000,
    batteryDepth: Math.max(...enclosures.map((e) => e.depthMm)) / 1000,
    batteryHeight: Math.max(...enclosures.map((e) => e.heightMm)) / 1000,
    batteryCount: enclosures.length,
    systemVoltage: rec.system.batteryVoltage,
    sectorPreset,
    // No unitWeightKg: dc_systems carries no weight columns (§2.8).
  };
}

/** "DC enclosure slot 18.40 × 0.80 m does not fit a 5 × 4 m room — increase
 *  the room size." (§3 step 6): two-decimal slot dims, integer-trimmed room
 *  dims. Same non-empty-enclosures precondition as deriveDcSpatialInputs. */
export function dcInfeasibilityMessage(
  rec: DcRecommendOptionPayload,
  inputs: ValidatedDcInputs,
): string {
  const enclosures = dcEnclosures(rec);
  const slotWidth = (Math.max(...enclosures.map((e) => e.widthMm)) / 1000).toFixed(2);
  const slotDepth = (Math.max(...enclosures.map((e) => e.depthMm)) / 1000).toFixed(2);
  return (
    `DC enclosure slot ${slotWidth} × ${slotDepth} m does not fit a ` +
    `${String(inputs.roomLength)} × ${String(inputs.roomWidth)} m room — increase the room size.`
  );
}
