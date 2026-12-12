/**
 * Battery-chemistry label normalization for the IEEE 485 AI path
 * (EBATT-396 Sprint 2, #502).
 *
 * The IEEE 485 input template offers human labels — VRLA / VLA / LiFePO4 / NiCd
 * (input-templates.ts:42-52) — while the engine keys off IEEE485BatteryType
 * ("vrla" | "vla" | "lithium" | "nicad", shared/types.ts:95). `LiFePO4 -> lithium`
 * is not a casing change, so `.toLowerCase()` alone cannot do it. Until now the
 * model performed this mapping with no instruction to do so (spec §2.5).
 *
 * Follows the standalone-lookup precedent of mapBatteryTypeForH2
 * (src/lib/ventilation/ieee485-bridge.ts:37).
 *
 * Pure and client-safe: no `server-only` marker, no Node builtins.
 */
import type { IEEE485BatteryType } from "./types";

/** Accepted spellings, keyed by their case- and punctuation-stripped form. */
const BATTERY_TYPE_ALIASES: Record<string, IEEE485BatteryType> = {
  vrla: "vrla",
  agm: "vrla",
  sealedleadacid: "vrla",
  vla: "vla",
  flooded: "vla",
  ventedleadacid: "vla",
  lithium: "lithium",
  lifepo4: "lithium",
  liion: "lithium",
  lithiumion: "lithium",
  nicad: "nicad",
  nicd: "nicad",
  nickelcadmium: "nicad",
};

/** Canonical engine keys, for schema descriptions and error messages. */
export const SUPPORTED_BATTERY_TYPES = "vrla, vla, lithium, nicad";

/**
 * Map a user- or model-supplied chemistry label to an engine key.
 * Returns `null` for anything unrecognised; callers surface a tool error.
 */
export function normalizeBatteryType(raw: string): IEEE485BatteryType | null {
  const key = raw.toLowerCase().replace(/[\s_-]/g, "");
  return BATTERY_TYPE_ALIASES[key] ?? null;
}
