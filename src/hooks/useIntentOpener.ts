"use client";

/**
 * useIntentOpener — EBATT-222 Sprint 2 (FR-wiz-1/2).
 *
 * Reads the `?intent=` deep-link param, normalises it against the intent enum
 * (unknown / missing → `resume`), and resolves the matching starter prompt from
 * the Sprint-1 registry (`@/lib/ai/intents`). The hook is intentionally
 * decision-free about WHETHER to fire the opener: that gate needs the active
 * thread + auth + message state which live in `useBatteryAssistantState`, so
 * the caller decides. This hook only resolves the opener and owns the
 * fire-once latch (a ref, mirroring the `hasRehydratedRef` pattern at
 * useBatteryAssistantState.ts:207) so the synthetic landing is armed exactly
 * once per mount even under React Strict Mode's double-invoke.
 *
 * `intent === 'resume'` resolves to the empty opener (blank addendum/opener)
 * and the caller never fires it — the EBATT-221 ResumeBanner owns that surface.
 */
import { useCallback, useRef } from "react";
import { useSearchParams } from "next/navigation";
import {
  getStarterPrompt,
  parseIntent,
  type Intent,
  type StarterPrompt,
} from "@/lib/ai/intents";

export interface IntentOpener {
  /** Normalised intent (always a known intent; falls back to `resume`). */
  intent: Intent;
  /** Resolved starter prompt for `intent` (empty strings for `resume`). */
  opener: StarterPrompt;
  /** True once the opener has been consumed for this mount. */
  hasFired: () => boolean;
  /** Latch the opener as fired exactly once (idempotent). */
  fire: () => void;
}

export function useIntentOpener(): IntentOpener {
  const searchParams = useSearchParams();
  const intent = parseIntent(searchParams.get("intent"));
  const opener = getStarterPrompt(intent);

  // Ref-backed latch — survives re-renders, resets only on remount, and is
  // immune to StrictMode double-invoke (a ref write is idempotent).
  const firedRef = useRef(false);
  const hasFired = useCallback(() => firedRef.current, []);
  const fire = useCallback(() => {
    firedRef.current = true;
  }, []);

  return { intent, opener, hasFired, fire };
}
