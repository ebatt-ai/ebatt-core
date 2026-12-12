/**
 * IEEE 485 sizing → Design Studio one-shot payload bridge (EBATT-331 Sprint 1,
 * spec §4.1–4.3) — a second instantiation of the proven EBATT-306 DC bridge
 * (`src/lib/dc-systems/send-to-studio.ts`) under a DISTINCT storage key, so the
 * two read-once readers never consume each other's payload. Carries a selected
 * battery's geometry (dims, block count, nominal voltage) from the calculator
 * into the studio's cabinet-placement mode.
 *
 * Client-safe: imports only TYPES from the battery schemas plus one numeric
 * constant — nothing from the 3D layer — so this module ships in the calculator
 * chunk and stays off the WebGL path (spec §4.1/§7, mirroring the DC bridge's
 * stated constraint).
 */
import type { PickerBattery } from "@/lib/batteries/schemas";
import type { SelectionResult } from "@/lib/batteries/selection-schemas";
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";

/** SessionStorage key for the IEEE 485 → Design Studio bridge (the battery bridge's own key; the
 *  DC bridge this once ran beside was retired by EBATT-684 Sprint 3). */
export const BATTERY_SEND_STORAGE_KEY = "ebatt:battery-system-send";

/** The battery bridge's own 30-minute read-once expiry. */
export const BATTERY_SEND_TTL_MS = 30 * 60 * 1000;

/** Resolved geometry the studio consumes. All numbers are finite (validated). */
export interface BatterySendData {
  battery: {
    /** BATTID (J7): the catalogue row id when PickerBattery.id is a number; absent for a user battery. */
    id?: string;
    model: string;
    manufacturer: string;
    chemistry: string;
    capacityAh: number;
    widthMm: number; // ← dimensions.width_mm
    depthMm: number; // ← dimensions.length_mm
    heightMm: number; // ← dimensions.height_mm
    nominalVoltageV: number; // ← nominal_voltage
    count: number; // resolved block count (see buildBatterySendPayload)
  };
  systemVoltageV: number;
}

export interface BatterySendToStudioPayload extends BatterySendData {
  version: 1;
  savedAt: number;
}

/** Locate the ranked entry for this catalog battery, if the selection engine
 *  ranked it (recommendation or an alternative). PickerBattery.id is
 *  number|string; the engine returns numeric BatteryRow.id, so a string id
 *  (user battery) never matches — falls through to series derivation. */
function matchRankedCount(
  battery: PickerBattery,
  selection: SelectionResult | null,
): number | null {
  if (selection === null || typeof battery.id !== "number") return null;
  const ranked = [selection.recommendation, ...selection.alternatives].find(
    (r) => r !== null && r.battery.id === battery.id,
  );
  return ranked ? ranked.configuration.totalUnits : null;
}

/** Build the geometry payload from calculator state. Count precedence:
 *  (1) engine totalUnits when this battery was ranked; else
 *  (2) series-string count round(systemVoltage / nominalVoltage);
 *  clamped to [1, MAX_DESIGN_BATTERY_COUNT]. nominalVoltage ≤ 0 → count 1. */
export function buildBatterySendPayload(
  battery: PickerBattery,
  systemVoltageV: number,
  selection: SelectionResult | null,
): BatterySendData {
  const nominalVoltageV = battery.nominal_voltage;
  const ranked = matchRankedCount(battery, selection);
  const rawCount =
    ranked ??
    (nominalVoltageV > 0 ? Math.round(systemVoltageV / nominalVoltageV) : 1);
  return {
    battery: {
      ...(typeof battery.id === "number" ? { id: String(battery.id) } : {}),
      model: battery.model_name,
      manufacturer: battery.manufacturer,
      chemistry: battery.chemistry,
      capacityAh: battery.nominal_capacity_ah,
      widthMm: battery.dimensions.width_mm,
      depthMm: battery.dimensions.length_mm,
      heightMm: battery.dimensions.height_mm,
      nominalVoltageV,
      count: Math.min(MAX_DESIGN_BATTERY_COUNT, Math.max(1, rawCount)),
    },
    systemVoltageV,
  };
}

/** Write the one-shot payload. Returns false (never throws) when
 *  sessionStorage is unavailable — the caller still navigates. */
export function writeBatterySendPayload(data: BatterySendData): boolean {
  try {
    const payload: BatterySendToStudioPayload = {
      version: 1,
      savedAt: Date.now(),
      ...data,
    };
    sessionStorage.setItem(BATTERY_SEND_STORAGE_KEY, JSON.stringify(payload));
    return true;
  } catch {
    return false; // sessionStorage unavailable / quota exceeded — never throws
  }
}

/** Read-once: removes the key on EVERY outcome (hit, expired, malformed).
 *  Returns null unless version === 1, savedAt is fresh, and the five numeric
 *  battery fields are finite. `nowMs` injectable for tests. */
export function readBatterySendPayload(
  nowMs: number = Date.now(),
): BatterySendToStudioPayload | null {
  try {
    const raw = sessionStorage.getItem(BATTERY_SEND_STORAGE_KEY);
    if (raw === null) return null;
    sessionStorage.removeItem(BATTERY_SEND_STORAGE_KEY); // read-once, every outcome
    const data = JSON.parse(raw) as BatterySendToStudioPayload;
    if (data.version !== 1) return null;
    if (typeof data.savedAt !== "number" || nowMs - data.savedAt > BATTERY_SEND_TTL_MS) return null;
    const b = data.battery;
    const nums = [b?.widthMm, b?.depthMm, b?.heightMm, b?.nominalVoltageV, b?.count];
    if (nums.some((v) => typeof v !== "number" || !Number.isFinite(v))) return null;
    return data;
  } catch {
    return null; // sessionStorage unavailable / malformed JSON
  }
}

/** Plain-string form patch for the studio reader effect. Returns only the
 *  battery fields + designMode + the voltage's catalogue provenance (EBATT-634)
 *  + the battery identity (BATTID, EBATT-635) so the effect can `{...prev, ...patch}` without importing FormState (keeps
 *  this module app-layer-free). */
export function batterySendFormFields(payload: BatterySendToStudioPayload): {
  designMode: "cabinet";
  batteryWidth: string;
  batteryDepth: string;
  batteryHeight: string;
  batteryCount: string;
  batteryNominalVoltage: string;
  /** EBATT-634: the hand-off names a battery, so its block voltage is that battery's data. Structurally the
   *  "catalog" member of FormState's BlockVoltageSource (this module stays app-layer-free, :9-12). */
  batteryVoltageSource: { kind: "catalog"; catalogV: number };
  /** BATTID (D3): the hand-off names a battery; an absent id clears a previous one (the hand-off replaces it). */
  batteryId: string | undefined;
  batteryModel: string;
  batteryManufacturer: string;
  /** EBATT-820: the hand-off's chemistry, for the enclosure gap warning. */
  batteryChemistry: string | undefined;
} {
  const b = payload.battery;
  return {
    designMode: "cabinet",
    batteryWidth: String(b.widthMm),
    batteryDepth: String(b.depthMm),
    batteryHeight: String(b.heightMm),
    batteryCount: String(b.count),
    batteryNominalVoltage: String(b.nominalVoltageV),
    batteryVoltageSource: { kind: "catalog", catalogV: b.nominalVoltageV },
    batteryId: typeof b.id === "string" ? b.id : undefined, // BATTID: sessionStorage is untyped input (D-S2-1)
    batteryModel: b.model,
    batteryManufacturer: b.manufacturer,
    batteryChemistry: b.chemistry || undefined, // EBATT-820: sessionStorage is untyped input
  };
}
