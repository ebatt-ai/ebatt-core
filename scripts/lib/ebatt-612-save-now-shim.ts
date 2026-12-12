/**
 * EBATT-612 §8.A generate capture (the probe pair's helper). RA-612b needs the run's
 * LayoutOptimizationResult, which the EBATT-608 shim discards (`setResult: noop`), so this is a
 * local copy of that shim's module-private withPreviewFetch / probeCtx
 * (scripts/lib/ebatt-608-generate-shim.ts:20-54) with a capturing setResult. The 608 shim is not
 * edited. Anonymous, no Origin, no Cookie, no retry.
 */
import { resolveTimeoutMs, withConnectionClose } from "./probe-fetch";
import { DEFAULT_CLEARANCES } from "../../src/lib/3d/cabinet-templates";
import { runEquipmentGeneratePath, type EquipmentGenerateContext } from "../../src/app/room-layout-3d/generate-paths/equipment-generate";
import type { FormState } from "../../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { PowerComponentInput } from "../../src/lib/components/types";
import type { SceneData } from "../../src/lib/3d/scene-types";
import type { ProjectContext, ProjectContextPatch } from "../../src/lib/project-context/types";
import type { LayoutOptimizationResult } from "../../src/lib/spatial/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);

/** What a run committed: scenes, results, error messages and the captured project patches. */
export interface CaptureSink {
  scenes: SceneData[];
  results: LayoutOptimizationResult[];
  errors: string[];
  patches: ProjectContextPatch[];
}

/** Copy of ebatt-608-generate-shim.ts:23-38: resolves the client's relative URLs against BASE_URL
 *  and forwards method/headers/body only. Restores the native fetch before returning. */
async function withPreviewFetch<T>(calls: [string, number][], run: () => Promise<T>): Promise<T> {
  const nativeFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const res = await nativeFetch(new URL(String(input), BASE_URL), {
      method: init?.method, headers: withConnectionClose(init?.headers), body: init?.body,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    calls.push([String(input), res.status]);
    return res;
  }) as typeof fetch;
  try {
    return await run();
  } finally {
    globalThis.fetch = nativeFetch;
  }
}

/** Copy of ebatt-608-generate-shim.ts:42-54's probeCtx, with setResult capturing into the sink.
 *  The optional EBATT-609 camera setters are omitted (absent ⇒ the commit leaves the camera alone). */
function captureCtx(form: Partial<FormState>, projectId: string, rows: PowerComponentInput[], sink: CaptureSink): EquipmentGenerateContext {
  const noop = (): void => undefined;
  // runEquipmentGeneratePath only tests `project` for truthiness (equipment-generate.ts:114).
  const project = { id: projectId } as unknown as ProjectContext;
  return {
    form: form as FormState, setError: (m) => { if (m) sink.errors.push(m); }, setLoading: noop, setRegenerating: noop,
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: (r) => { if (r) sink.results.push(r); },
    setSelectedIndex: noop, setAnonQuota: noop, setSceneData: (s) => { if (s) sink.scenes.push(s); }, onSceneCommitted: noop,
    project, patchContextDebounced: (p) => { sink.patches.push(p); }, currentClearances: DEFAULT_CLEARANCES, ventPorts: [],
    restoreConsumedRef: { current: false }, persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
    equipmentComponentsRef: { current: rows }, equipmentRebridgeRef: { current: null },
  };
}

/** One "manual" equipment run of `form` over `rows` against the preview, capturing its result too. */
export async function generateCapturing(
  form: Partial<FormState>, projectId: string, rows: PowerComponentInput[],
): Promise<[CaptureSink, [string, number][]]> {
  const calls: [string, number][] = [];
  const sink: CaptureSink = { scenes: [], results: [], errors: [], patches: [] };
  await withPreviewFetch(calls, () => runEquipmentGeneratePath(captureCtx(form, projectId, rows, sink), "manual", new AbortController(), 1));
  return [sink, calls];
}
