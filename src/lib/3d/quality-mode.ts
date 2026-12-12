/**
 * Quality-mode type + persistence (EBATT-308 Sprint 3, spec §4.1).
 *
 * Pure module — no React, no R3F. The read/write helpers follow the
 * generation-core.ts localStorage pattern verbatim (bare `localStorage`
 * identifier inside try/catch: absorbs unavailable storage AND the
 * SSR/node ReferenceError). Nothing consumes this module until Sprint 5
 * wires it into BatterySceneCanvas state.
 */

export type QualityMode = "engineering" | "presentation";

/** Naming per generation-core.ts AUTO_UPDATE_STORAGE_KEY ("ebatt_studio_*"). */
export const QUALITY_MODE_STORAGE_KEY = "ebatt_studio_quality_mode";

export const DEFAULT_QUALITY_MODE: QualityMode = "engineering";

/** Missing key, unknown value, or unavailable localStorage → "engineering".
 *  The stored representation is the literal mode string; only an exact
 *  "presentation" match reads back as presentation. */
export function readQualityModePref(): QualityMode {
  try {
    return localStorage.getItem(QUALITY_MODE_STORAGE_KEY) === "presentation"
      ? "presentation"
      : DEFAULT_QUALITY_MODE;
  } catch {
    return DEFAULT_QUALITY_MODE;
  }
}

/** Persist; silently session-only when localStorage is unavailable
 *  (mirrors writeAutoUpdatePref, generation-core.ts L66–72). */
export function writeQualityModePref(mode: QualityMode): void {
  try {
    localStorage.setItem(QUALITY_MODE_STORAGE_KEY, mode);
  } catch {
    /* private browsing etc. — mode still works for the session */
  }
}
