/**
 * Persisted drawing compose input (EBATT-254 Sprint 1).
 *
 * The package-upgrade bundle re-renders the tier-1 drawings server-side at the
 * purchased (un-watermarked) status. It cannot reconstruct `ComposeDrawingSetInput`
 * — in particular the ~40-field `BatterySystemData` — from `ProjectContext`. So the
 * P07 drawings route persists the exact compose input to R2 at generation time
 * (best-effort), and a later sprint reads it back here to re-render.
 *
 * See SPEC.md §5 Sprint 1 and deviation D-1.
 */
import type { ComposeDrawingSetInput } from '@/lib/drawings/sheet-composer';
import type { R2Bucket } from '@/lib/cloudflare-types';

/** R2 key for the persisted drawing compose input (PROJECT_DOCS bucket). */
export function drawingInputKey(projectId: string, inputsHash: string): string {
  return `drawing-inputs/${projectId}/${inputsHash}.json`;
}

/**
 * Read back the exact `ComposeDrawingSetInput` persisted at generation time.
 * Returns `null` when the object is absent (older drawing sets, or a failed
 * best-effort write) or when its body is not valid JSON (a truncated/corrupt
 * write) — never throws on miss/corrupt so callers can degrade gracefully.
 */
export async function loadDrawingComposeInput(
  r2: R2Bucket,
  projectId: string,
  inputsHash: string,
): Promise<ComposeDrawingSetInput | null> {
  const object = await r2.get(drawingInputKey(projectId, inputsHash));
  if (!object) {
    return null;
  }
  try {
    const text = await object.text();
    return JSON.parse(text) as ComposeDrawingSetInput;
  } catch {
    // Truncated or otherwise corrupt body — degrade to null rather than throw.
    return null;
  }
}
