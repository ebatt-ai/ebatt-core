/**
 * Browser-side reader for the persisted drawing compose input — EBATT-672 Sprint 3.
 *
 * `PackageUpgradeModal` calls `fetchDrawingComposeInput` before its render loop and hands the
 * result to `producePDFForDocType` for the tier-1 drawings, so the composed sheets render in the
 * browser. `null` means "use the legacy source-state resolver as before" — the function never
 * throws; a 404, any non-2xx, a body without a real compose input, or a thrown fetch all degrade
 * to `null`.
 *
 * A compose input must carry `systemData`, `room` and `electrical` (the keys
 * `producer-dispatch.ts`'s `isComposeDrawingSetInput` tests). A partial object would make the
 * dispatcher fall through to the LEGACY producer with the object spread as props, rendering a
 * wrong sheet instead of the resolver's.
 */
import { hasSnapshotImage, type ComposeDrawingSetInput } from '@/lib/drawings/sheet-composer';
import type { DocType } from '@/lib/doc-register/types';

/** The tier-1 drawings whose producer has a composed path (`producer-dispatch.ts`). */
export const COMPOSED_DRAWING_DOC_TYPES: ReadonlySet<DocType> = new Set<DocType>([
  'FLOOR',
  'ELEVATION_2D',
  'FLOOR3D',
]);

/**
 * EBATT-758 (DL-7, OD-2): true for a FLOOR3D draft that has no 3D snapshot to re-render. The composed set issues
 * no FLOOR3D sheet without one, and the legacy FloorPlan3DSnapshotPDF prints "No snapshot image supplied"
 * (src/components/3d/FloorPlan3DSnapshotPDF.tsx:84). The upgrade modal skips such a draft, so it is never issued at S3.
 */
export function skipsProRender(docType: DocType, composeInput: ComposeDrawingSetInput | null): boolean {
  return docType === 'FLOOR3D' && !(composeInput !== null && hasSnapshotImage(composeInput));
}

/**
 * Resolve the `sourceState` for one draft: the persisted compose input for a tier-1 drawing
 * when one was fetched, else the caller's legacy resolver result. `legacy` is a thunk so the
 * (throwing) resolver is never invoked for a composed drawing.
 */
export function pickSourceState(
  docType: DocType,
  composeInput: ComposeDrawingSetInput | null,
  legacy: () => unknown,
): unknown {
  return composeInput && COMPOSED_DRAWING_DOC_TYPES.has(docType) ? composeInput : legacy();
}

const REQUIRED_KEYS = ['systemData', 'room', 'electrical'] as const;

function isComposeInput(value: unknown): value is ComposeDrawingSetInput {
  if (typeof value !== 'object' || value === null) return false;
  return REQUIRED_KEYS.every((key) => key in value);
}

/**
 * GET the persisted compose input. Null on 404, any non-2xx, a body without `composeInput`, or a
 * thrown fetch — the caller then uses the legacy resolver. Never throws.
 */
export async function fetchDrawingComposeInput(
  projectId: string,
  fetchFn: typeof fetch = fetch,
): Promise<ComposeDrawingSetInput | null> {
  try {
    const res = await fetchFn(
      `/api/v1/projects/${encodeURIComponent(projectId)}/drawings/compose-input`,
      { credentials: 'include', cache: 'no-store' },
    );
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as
      | { result?: { composeInput?: unknown } }
      | null;
    const input = body?.result?.composeInput;
    return isComposeInput(input) ? input : null;
  } catch (error) {
    console.warn(
      JSON.stringify({
        event: 'drawing_compose_input_fetch_failed',
        projectId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return null;
  }
}
