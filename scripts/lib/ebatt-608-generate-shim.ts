/**
 * EBATT-608 §8.A generate shim (the probe pair's helper, split out to keep
 * verify-ebatt-608-equipment-persist-runtime.ts under 300 lines). Runs the client's own
 * runEquipmentGeneratePath against a Workers preview: anonymous, no Origin, no Cookie, no retry.
 * EBATT-BUGFIX-1530: `clearances` (default DEFAULT_CLEARANCES, so existing callers are unchanged) is the
 * run's currentClearances, so a leg can redraw with the clearances a selection restored.
 * ENCLUI (EBATT-624): `extra` is spread last into the context (getSelectedCabinetTemplate, or capturing
 * setResult/setAnonQuota); {} keeps every existing caller unchanged.
 */
import { resolveTimeoutMs, withConnectionClose } from "./probe-fetch";
import { DEFAULT_CLEARANCES } from "../../src/lib/3d/cabinet-templates";
import { runEquipmentGeneratePath, type EquipmentGenerateContext } from "../../src/app/room-layout-3d/generate-paths/equipment-generate";
import type { FormState } from "../../src/app/room-layout-3d/DesignFormPanel"; // type-only, the equipment-mode.ts rule
import type { PowerComponentInput } from "../../src/lib/components/types";
import type { SceneData } from "../../src/lib/3d/scene-types";
import type { ProjectContext, ProjectContextPatch } from "../../src/lib/project-context/types";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:8788";
const TIMEOUT_MS = resolveTimeoutMs(process.env.PROBE_TIMEOUT_MS);

type Clearances = typeof DEFAULT_CLEARANCES;

/** What a run committed: scenes, error messages and the captured project patches. */
export interface Sink { scenes: SceneData[]; errors: string[]; patches: ProjectContextPatch[] }

/** Copied from verify-dsc-demo-polish.ts:95-114 (module-private there): resolves the client's
 *  relative URLs against BASE_URL and forwards method/headers/body only — no Origin, no Cookie,
 *  no retry. Restores the native fetch before returning. */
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

/** verify-dsc-demo-polish.ts:118-133's probeCtx, with the form passed in, a non-null project (so the
 *  run builds its save patch) and a patchContextDebounced that captures instead of sending. */
function probeCtx(
  form: Partial<FormState>, projectId: string, rows: PowerComponentInput[], sink: Sink, clearances: Clearances,
): EquipmentGenerateContext {
  const noop = (): void => undefined;
  // runEquipmentGeneratePath only tests `project` for truthiness (equipment-generate.ts:84).
  const project = { id: projectId } as unknown as ProjectContext;
  return {
    form: form as FormState, setError: (m) => { if (m) sink.errors.push(m); }, setLoading: noop, setRegenerating: noop,
    manualInFlightRef: { current: true }, runSeqRef: { current: 1 }, setResult: noop, setSelectedIndex: noop,
    setAnonQuota: noop, setSceneData: (s) => { if (s) sink.scenes.push(s); }, onSceneCommitted: noop,
    project, patchContextDebounced: (p) => { sink.patches.push(p); }, currentClearances: clearances, ventPorts: [],
    restoreConsumedRef: { current: false }, persistedIndexRef: { current: null }, selectedIndexRef: { current: 0 },
    equipmentComponentsRef: { current: rows }, equipmentRebridgeRef: { current: null },
  };
}

/** One "manual" equipment run of `form` over `rows` against the preview: what it committed, and each call with its status.
 *  `extra` (ENCLUI) is spread last into the context. */
export async function generate(
  form: Partial<FormState>, projectId: string, rows: PowerComponentInput[], clearances: Clearances = DEFAULT_CLEARANCES,
  extra: Partial<EquipmentGenerateContext> = {},
): Promise<[Sink, [string, number][]]> {
  const calls: [string, number][] = [];
  const sink: Sink = { scenes: [], errors: [], patches: [] };
  await withPreviewFetch(calls, () => runEquipmentGeneratePath({ ...probeCtx(form, projectId, rows, sink, clearances), ...extra }, "manual", new AbortController(), 1));
  return [sink, calls];
}
