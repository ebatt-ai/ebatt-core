// Pure helpers for the generate/auto-regenerate split (EBATT-294).
// Extracted per the sector-wiring.ts precedent: unit-testable without
// rendering the R3F client or mocking fetch.
import { MAX_DESIGN_BATTERY_COUNT } from "@/lib/spatial/constants";
import type { FormState } from "./DesignFormPanel";

/** Debounce for the auto-regenerate effect. Sits above the ProjectContext
 *  write-back debounce (500 ms) and inside the plan's 500–800 ms band. */
export const AUTO_UPDATE_DEBOUNCE_MS = 600;

/** localStorage key for the Auto-update toggle (naming per calc-gate.ts). */
export const AUTO_UPDATE_STORAGE_KEY = "ebatt_studio_auto_update";

export interface ValidatedDesignInputs {
  roomLength: number;
  roomWidth: number;
  roomHeight: number;
  batteryWidthMm: number;
  batteryDepthMm: number;
  batteryHeightMm: number;
  batteryCount: number;
}

export type DesignFormValidation =
  | { ok: true; inputs: ValidatedDesignInputs }
  | { ok: false; error: string };

/**
 * The exact validation currently inlined in handleGenerate
 * (useLayoutGeneration.ts L91–110), extracted verbatim — same parses,
 * same bounds, same user-facing error strings.
 */
export function validateDesignForm(form: FormState): DesignFormValidation {
  const roomLength = parseFloat(form.roomLength);
  const roomWidth = parseFloat(form.roomWidth);
  const roomHeight = parseFloat(form.roomHeight);
  const batteryWidthMm = parseFloat(form.batteryWidth);
  const batteryDepthMm = parseFloat(form.batteryDepth);
  const batteryHeightMm = parseFloat(form.batteryHeight);
  const batteryCount = parseInt(form.batteryCount, 10);

  if ([roomLength, roomWidth, roomHeight, batteryWidthMm, batteryDepthMm, batteryHeightMm].some(
    (v) => isNaN(v) || v <= 0,
  )) {
    return { ok: false, error: "All dimensions must be positive numbers." };
  }
  if (isNaN(batteryCount) || batteryCount < 1 || batteryCount > MAX_DESIGN_BATTERY_COUNT) {
    return { ok: false, error: `Battery count must be between 1 and ${MAX_DESIGN_BATTERY_COUNT}.` };
  }
  return {
    ok: true,
    inputs: { roomLength, roomWidth, roomHeight, batteryWidthMm, batteryDepthMm, batteryHeightMm, batteryCount },
  };
}

/** Read the persisted toggle. Missing key or unavailable localStorage → false (default OFF). */
export function readAutoUpdatePref(): boolean {
  try {
    return localStorage.getItem(AUTO_UPDATE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Persist the toggle; silently degrades to session-only when localStorage is unavailable. */
export function writeAutoUpdatePref(on: boolean): void {
  try {
    localStorage.setItem(AUTO_UPDATE_STORAGE_KEY, on ? "1" : "0");
  } catch {
    /* private browsing etc. — toggle still works for the session */
  }
}

/**
 * EBATT-296: clamp a persisted candidate index against a fresh candidate list.
 * null/undefined input, non-integer, negative, or an empty list → null
 * (caller falls back to best-candidate semantics).
 */
export function clampCandidateIndex(
  persisted: number | null | undefined,
  candidateCount: number,
): number | null {
  if (persisted == null || candidateCount <= 0) return null;
  if (!Number.isInteger(persisted) || persisted < 0) return null;
  return Math.min(persisted, candidateCount - 1);
}
