"use client";

// EBATT-253 Sprint 5: layout-generation hook extracted from RoomLayout3DClient.
// Owns the generation-only state (result/selectedIndex/loading/error/resyncPending
// + the workflow-report guard ref) and exposes the three handlers. Behavior is
// preserved 1:1 with the previously-inlined code — the closure inputs the
// handlers captured are threaded in explicitly as params (the shared sceneData /
// camera state stays owned by the client and is mutated via the passed setters).
//
// EBATT-294 Sprint 1: generation split into runOptimize("manual" | "auto").
// Manual keeps today's reset-and-reframe semantics byte-for-byte; auto is a
// debounced, AbortController-cancelled, latest-wins background refresh that
// never touches the three camera-reset vectors (scene-nulling, activePreset,
// cameraType) — see spec §2.1/§4.2. All interface additions are optional
// (EBATT-255 back-compat guard).

import { useCallback, useEffect, useRef, useState } from "react";

import { computeLayout } from "@/lib/3d/layout-calculator";
import { bridgeCandidateToScene, type SceneData } from "@/lib/3d/spatial-bridge";
import { sceneBatteryModel } from "@/lib/3d/bom-lines";
import type { PlacementOverrides } from "@/lib/3d/placement-overrides";
import { bridgeRackCandidateToScene } from "@/lib/3d/rack-scene-bridge";
import { bridgeDcCandidateToScene } from "@/lib/3d/dc-scene-bridge";
import { type DEFAULT_CLEARANCES, type CabinetTemplate } from "@/lib/3d/cabinet-templates";
import type { CabinetRow } from "@/lib/cabinets/types";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import type { CameraPreset } from "@/lib/3d/camera-presets";
import type { CameraType } from "@/components/3d/BatterySceneCanvas";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import type { ProjectContext, ProjectContextPatch } from "@/lib/project-context/types";
import type { VentilationPort } from "@/lib/h2-visualization/types";
import type { WorkflowPageState, UseWorkflowStateResult } from "@/hooks/useWorkflowState";
import { formatSpatialResultSummary } from "@/lib/project-workflow/spatial-bridge";
import { hydrateRoomLayout3DFromProject } from "@/lib/project-context/calculator-hydrate";
import { applyChargerEnvelope, applyChargerRole, buildOptimizeBody, chargerInclusiveCount } from "./sector-wiring";
import type { ChargerEnvelope } from "./charger-envelope";
import { AUTO_UPDATE_DEBOUNCE_MS, clampCandidateIndex, validateDesignForm } from "./generation-core";
import { deriveRackSpatialInputs, validateRackDesignForm, type DesignMode, type ValidatedRackInputs } from "./rack-mode";
import { modeInputsKey, planModeSwitch, stashModeSlot, type ModeSceneCache } from "./mode-scene-cache";
import { validateDcDesignForm, type ValidatedDcInputs } from "./dc-mode";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import { type FormState } from "./DesignFormPanel";
import { buildStudioSelection } from "./studio-selection";
import { SIGN_IN_CTA, readAnonQuota, settleRestoreOneShot, type AnonQuotaState, type GenerationRunKind, type LayoutErrorCta } from "./generate-paths/generate-context";
import { runRackGeneratePath } from "./generate-paths/rack-generate";
import { runDcGeneratePath } from "./generate-paths/dc-generate";
import { runEquipmentGeneratePath, type EquipmentRebridge } from "./generate-paths/equipment-generate";
import type { PowerComponentInput } from "@/lib/components/types";

// EBATT-593 Sprint 1: these types moved to generate-paths/generate-context.ts;
// re-exported so RoomLayout3DClient.tsx and the tests keep their imports.
export type { AnonQuotaState, GenerationRunKind, LayoutErrorCta } from "./generate-paths/generate-context";

/**
 * EBATT-405 Sprint 3: apply the real charger envelope to a freshly bridged
 * cabinet-mode scene, at BOTH commit sites (generate `:893`, candidate switch
 * `:1094`), so CHG-1 survives a candidate switch at true dims exactly as the
 * `applyChargerRole` tag already does.
 *
 * Returns the scene unchanged — the byte-identical Sprint-2 fallback — when
 * there is no accepted DC system (`envelope == null`) OR when no cabinet
 * template is selected. The template guard is load-bearing, not defensive:
 * `applyChargerEnvelope` needs it to recompute the receiving cabinets'
 * layouts, and without one the scene was bridged with `undefined` too, so
 * there is no geometry to redistribute against. Failing closed here keeps the
 * clone (which carries no vendor copy ⇒ claim↔effect parity holds) instead of
 * guessing a template.
 *
 * `battery` and `clearances` are the SAME values handed to
 * `bridgeCandidateToScene` at each call site — passing anything else would
 * make the redistribution disagree with the distribution it is undoing.
 */
function withChargerEnvelope(
  scene: SceneData,
  envelope: ChargerEnvelope | null,
  cabinetTemplate: CabinetTemplate | undefined,
  battery: { width: number; height: number; depth: number },
  clearances: typeof DEFAULT_CLEARANCES,
): SceneData {
  if (envelope === null || !cabinetTemplate) return scene;
  return applyChargerEnvelope(scene, envelope, { cabinetTemplate, battery, clearances });
}

interface UseLayoutGenerationParams {
  form: FormState;
  project: ProjectContext | null;
  patchContextDebounced: (patch: ProjectContextPatch) => void;
  setForm: React.Dispatch<React.SetStateAction<FormState>>;
  computedSystemVoltage: number;
  getSelectedCabinet: () => CabinetRow | null;
  getSelectedCabinetTemplate: () => CabinetTemplate | undefined;
  currentClearances: typeof DEFAULT_CLEARANCES;
  wfState: WorkflowPageState | null;
  reportResult: UseWorkflowStateResult["reportResult"];
  ventPorts: VentilationPort[];
  setSceneData: React.Dispatch<React.SetStateAction<SceneData | null>>;
  setActivePreset: React.Dispatch<React.SetStateAction<CameraPreset | null>>;
  setCameraType: React.Dispatch<React.SetStateAction<CameraType>>;
  /** EBATT-294: enables the debounced auto-regenerate effect. Default false. */
  autoUpdate?: boolean;
  /** EBATT-294: fired after every scene commit (generate success OR candidate
   *  switch) so the client can sync/freeze the output panels. Candidate
   *  switches report kind "manual" (a deliberate user action), or a cache
   *  restore on a segment switch (EBATT-605). */
  onSceneCommitted?: (scene: SceneData, kind: GenerationRunKind) => void;
  /** EBATT-296: project.selectedCandidateIndex. `null` = known, no saved
   *  choice. `undefined` (or omitted) = not known yet, because the project is
   *  still loading (EBATT-588 Sprint 3). A manual commit then neither restores
   *  nor consumes the one-shot, and the late-restore effect applies it when the
   *  index arrives. Read through a ref inside the commit paths, as before. */
  persistedCandidateIndex?: number | null | undefined;
  /** EBATT-301: open-frame catalog rows (client-partitioned). Absent/[] ⇒
   *  rack mode unavailable (generate surfaces a clear error). */
  rackFrames?: CabinetRow[];
  /** EBATT-306: the held one-shot DC send payload (client mount-read lands in
   *  Sprint 5 — no caller passes it this sprint). Absent/null ⇒ a dc-mode
   *  generate surfaces NO_DC_PAYLOAD_ERROR. */
  dcSend?: DcSendToStudioPayload | null;
  /** EBATT-405 Sprint 3: the project's accepted DC system resolved to a real
   *  charger enclosure envelope (`resolveChargerEnvelope`), or null when the
   *  project has none. Absent/null ⇒ cabinet mode keeps today's clone exactly.
   *  Read through a ref inside the commit paths (the `dcSendRef` pattern) so it
   *  adds no useCallback dep churn. */
  chargerEnvelope?: ChargerEnvelope | null;
  /** EBATT-588 (#1361): the client's EBATT-541 reopen-redraw flag
   *  (RoomLayout3DClient.tsx restoringRef). A manual commit made while it is
   *  true belongs to the redraw: the client drops that commit's patch, so the
   *  commit does NOT consume the EBATT-296 one-shot either, and the user's
   *  first Generate after a reopen still lands on the saved index. Read at
   *  commit time, the same instant patchLayout reads it. Absent ⇒ every
   *  manual commit consumes (pre-EBATT-588 behaviour). */
  restoringRef?: { readonly current: boolean };
  /** EBATT-593 Sprint 6: the tenant's power_components rows (useEquipmentCatalogue).
   *  Read through a ref (the dcSendRef pattern), so no useCallback dep churn.
   *  Absent/[] ⇒ an equipment Generate shows the no-module error, zero fetches. */
  equipmentComponents?: readonly PowerComponentInput[];
  /** EBATT-605: the client's live placement overrides (history.present.overrides),
   *  read at switch time. Absent ⇒ overrides are never attributed to a mode. */
  placementOverrides?: PlacementOverrides;
  /** EBATT-605: fired once per design-mode switch, after the hook restored the
   *  incoming mode's cached scene (non-null) or cleared the design (null).
   *  `overrides` is the incoming mode's set, or null: leave the live set alone. */
  onModeSwitched?: (scene: SceneData | null, overrides: PlacementOverrides | null) => void;
}

interface UseLayoutGenerationResult {
  result: LayoutOptimizationResult | null;
  selectedIndex: number;
  loading: boolean;
  error: string | null;
  handleGenerate: () => Promise<void>;
  handleResyncTopology: () => void;
  handleCandidateSwitch: (index: number) => void;
  /** EBATT-294: true while an auto (background) regenerate is in flight.
   *  Deliberately separate from `loading` so the Generate button never
   *  disables during auto runs (manual always wins). */
  regenerating: boolean;
  /** EBATT-301: ranked configs after family filter; null outside rack mode. */
  rackConfigs: RackConfigCandidate[] | null;
  /** EBATT-301: index into rackConfigs of the placed configuration. */
  rackConfigIndex: number;
  /** EBATT-301: re-place with another configuration (no re-enumeration).
   *  Camera-preserving (auto-run semantics). */
  handleRackConfigSwitch: (index: number) => void;
  /** EBATT-386 Sprint 3: link to render beside `error`, or null. Lives in the
   *  same state as `error` so it can never outlive the message it belongs to. */
  errorCta: LayoutErrorCta | null;
  /** EBATT-386 Sprint 3: the anonymous free-layout allowance last reported by a
   *  metered `spatial/optimize` response. Stays null for signed-in callers. */
  anonQuota: AnonQuotaState | null;
}

export function useLayoutGeneration({
  form,
  project,
  patchContextDebounced,
  setForm,
  computedSystemVoltage,
  getSelectedCabinet,
  getSelectedCabinetTemplate,
  currentClearances,
  wfState,
  reportResult,
  ventPorts,
  setSceneData,
  setActivePreset,
  setCameraType,
  autoUpdate,
  onSceneCommitted: onSceneCommittedProp,
  persistedCandidateIndex,
  rackFrames,
  dcSend,
  chargerEnvelope,
  restoringRef,
  equipmentComponents,
  placementOverrides,
  onModeSwitched,
}: UseLayoutGenerationParams): UseLayoutGenerationResult {
  const [result, setResult] = useState<LayoutOptimizationResult | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [loading, setLoading] = useState(false);
  // EBATT-386 Sprint 3: message + optional CTA held in ONE state so the CTA
  // cannot outlive the message it belongs to. `setError` keeps its single-string
  // signature, so all 22 pre-existing call sites are unchanged and every one of
  // them clears the CTA by omitting the second argument.
  const [errorState, setErrorState] = useState<
    { message: string; cta: LayoutErrorCta | null } | null
  >(null);
  const error = errorState?.message ?? null;
  const errorCta = errorState?.cta ?? null;
  const setError = useCallback(
    (message: string | null, cta: LayoutErrorCta | null = null): void => {
      setErrorState(message === null ? null : { message, cta });
    },
    [],
  );

  // EBATT-386 Sprint 3: live anon allowance, updated from any spatial/optimize
  // response that carries the quota headers (200, 400 and 429 all carry them).
  const [anonQuota, setAnonQuota] = useState<AnonQuotaState | null>(null);

  // EBATT-294: auto-run in-flight flag, separate from `loading` (manual).
  const [regenerating, setRegenerating] = useState(false);

  // EBATT-248 Sprint 5: topology staleness. resyncPending defers generation
  // by one render so handleGenerate closes over the refreshed form.
  const [resyncPending, setResyncPending] = useState(false);

  const wfReportedRef = useRef(false);

  // EBATT-294: request discipline (spec §4.2).
  const abortRef = useRef<AbortController | null>(null); // single-flight, latest-wins
  const runSeqRef = useRef(0); // stale-commit guard
  const manualInFlightRef = useRef(false); // auto never preempts manual
  const selectedIndexRef = useRef(0); // selection-preserve without dep churn
  const hasResultRef = useRef(false); // auto gate without dep churn
  selectedIndexRef.current = selectedIndex;
  hasResultRef.current = result !== null;

  // EBATT-296: persisted candidate index at mount, read through a ref so the
  // commit block sees the latest value without adding a useCallback dep.
  const persistedIndexRef = useRef<number | null | undefined>(persistedCandidateIndex);
  persistedIndexRef.current = persistedCandidateIndex;
  const restoreConsumedRef = useRef(false); // one-shot per mount (§2.3)
  const lateRestoreArmedRef = useRef(false); // EBATT-588 Sprint 3: a pre-load manual commit awaits the index

  // EBATT-301 Sprint 5 (P7): rack generate-path state. rackConfigs holds the
  // ranked, family-filtered enumeration (null outside rack mode); the context
  // ref stores what the re-bridge (candidate switch) and re-place (config
  // switch) paths need without new useCallback dep churn.
  const [rackConfigs, setRackConfigs] = useState<RackConfigCandidate[] | null>(null);
  const [rackConfigIndex, setRackConfigIndex] = useState(0);
  const rackConfigIndexRef = useRef(0); // selection-preserve without dep churn (selectedIndexRef pattern)
  rackConfigIndexRef.current = rackConfigIndex;
  const rackContextRef = useRef<{
    config: RackConfigCandidate;
    frame: CabinetRow;
    inputs: ValidatedRackInputs;
  } | null>(null);

  // EBATT-306 Sprint 4: dc generate-path state. The payload is read through a
  // ref (the persistedIndexRef pattern above) so the auto-gate and
  // runDcGenerate see the latest value without new effect/callback deps; the
  // context ref stores what the candidate-switch re-bridge needs.
  const dcSendRef = useRef<DcSendToStudioPayload | null>(dcSend ?? null);
  dcSendRef.current = dcSend ?? null;
  const dcContextRef = useRef<{
    rec: DcRecommendOptionPayload;
    inputs: ValidatedDcInputs;
  } | null>(null);

  // EBATT-593 Sprint 6: equipment rows through a ref (the dcSendRef pattern) and
  // the candidate-switch re-bridge set by the last equipment commit.
  const equipmentComponentsRef = useRef<readonly PowerComponentInput[]>(equipmentComponents ?? []);
  equipmentComponentsRef.current = equipmentComponents ?? [];
  const equipmentRebridgeRef = useRef<EquipmentRebridge | null>(null); // rackContextRef analogue

  // EBATT-405 Sprint 3: the resolved charger envelope, read through a ref (the
  // dcSendRef/persistedIndexRef pattern above) so both commit paths see the
  // latest accepted DC system without adding a useCallback dep — the
  // EBATT-294 §2.5 effect-dependency discipline stays untouched, and a
  // freshly-resolved object identity per render cannot churn runOptimize.
  const chargerEnvelopeRef = useRef<ChargerEnvelope | null>(chargerEnvelope ?? null);
  chargerEnvelopeRef.current = chargerEnvelope ?? null;

  // EBATT-605: the per-design-mode session cache (mode-scene-cache.ts).
  const modeCacheRef = useRef<ModeSceneCache>({});
  const lastCommitRef = useRef<{ mode: DesignMode; scene: SceneData; inputsKey: string } | null>(null);
  const overridesOwnerRef = useRef<DesignMode | null>(null); // whose scene the live overrides belong to
  const seenOverridesRef = useRef<PlacementOverrides | undefined>(placementOverrides); // previous render's set
  const prevModeRef = useRef(form.designMode);
  const autoModeRef = useRef(form.designMode);
  const keyFor = useCallback((f: FormState): string => modeInputsKey(f, f.designMode, {
    chargerEnvelope: chargerEnvelopeRef.current, dcSendSavedAt: dcSendRef.current?.savedAt ?? null,
  }), []);

  // Wraps the client's callback at every existing commit site (no call site edits).
  // The closure's `form` is the run's own form, so the key is the inputs that drew it.
  const onSceneCommitted = useCallback((scene: SceneData, kind: GenerationRunKind): void => {
    lastCommitRef.current = { mode: form.designMode, scene, inputsKey: keyFor(form) };
    overridesOwnerRef.current = form.designMode;
    onSceneCommittedProp?.(scene, kind);
  }, [form, keyFor, onSceneCommittedProp]);

  // EBATT-301 Sprint 5 (P3): placement + commit for a chosen rack config —
  // POST /api/v1/spatial/optimize with rack-footprint-derived inputs, then the
  // cabinet commit path transcribed from runOptimize with exactly three
  // divergences: (a) the bridge is bridgeRackCandidateToScene; (b)
  // applyChargerRole is skipped (the charger checkbox is hidden in rack mode —
  // a stale form.includeCharger === true must not tag a rack CHG-1); (c) no
  // charger-inclusive count (the body's batteryCount is config.racksNeeded via
  // deriveRackSpatialInputs). Runs under the CALLER's AbortController/seq;
  // throws propagate to the caller's H2/H3 catch/finally copy.
  const runRackPlacement = useCallback(async (
    config: RackConfigCandidate,
    frame: CabinetRow,
    inputs: ValidatedRackInputs,
    kind: GenerationRunKind,
    controller: AbortController,
    seq: number,
  ): Promise<void> => {
    const res = await fetch("/api/v1/spatial/optimize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(buildOptimizeBody(
        deriveRackSpatialInputs(config, frame, inputs, computedSystemVoltage, form.sectorPreset),
      )),
      signal: controller.signal,
    });
    if (seq !== runSeqRef.current) return; // superseded while in flight

    // EBATT-386 Sprint 3: the route attaches the quota headers to success,
    // validation-failure AND 429 responses, so read them before branching.
    const quota = readAnonQuota(res);
    if (quota) setAnonQuota(quota);

    if (res.status === 401) {
      // EBATT-386 Sprint 3: a visitor who was never signed in has no expired
      // session. The 401 body cannot distinguish never-signed-in from expired,
      // so we do NOT invent that distinction (spec §Sprint 3 item 1).
      setError("Sign in to generate a layout.", SIGN_IN_CTA);
      return;
    }
    if (res.status === 429) {
      // N comes from the response, never from a constant — that is what makes
      // X-Anon-Quota-Limit true per scope. A 429 with no quota header is NOT
      // the anonymous free-layout limit, so fall through to the generic error
      // rather than claiming a cause we cannot evidence.
      const limit = res.headers.get("X-Anon-Quota-Limit");
      if (limit) {
        setError(`You have used your ${limit} free layouts. Sign in to continue.`, SIGN_IN_CTA);
        return;
      }
    }
    if (!res.ok) {
      const data = await res.json().catch(() => null);
      throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
    }

    const data = await res.json();
    if (seq !== runSeqRef.current) return; // superseded while parsing

    if (!data.success || !data.result) {
      throw new Error(data.error?.message ?? "No layout result returned");
    }

    const optimResult = data.result as LayoutOptimizationResult;
    // Auto success clears a previous run's error (manual cleared it in the
    // prelude — skip the redundant commit there, spec §4.2 contract).
    if (kind === "auto") setError(null);
    setResult(optimResult);

    if (optimResult.candidates.length > 0) {
      // EBATT-296: one-shot restore of the persisted choice on the first
      // successful manual commit; consumed regardless of whether it applied —
      // except by the client's reopen redraw, whose commit is never saved
      // (EBATT-588), and a commit made before the project has loaded arms the
      // late restore instead (EBATT-588 Sprint 3).
      const restoreIndex =
        kind === "manual" && !restoreConsumedRef.current
          ? clampCandidateIndex(persistedIndexRef.current, optimResult.candidates.length)
          : null;
      settleRestoreOneShot(kind, { restoreConsumedRef, persistedIndexRef, restoringRef, lateRestoreArmedRef });

      const keepIndex = kind === "auto"
        ? Math.min(selectedIndexRef.current, optimResult.candidates.length - 1)
        : restoreIndex ?? 0;
      const chosenCandidate = kind === "auto" || restoreIndex != null
        ? optimResult.candidates[keepIndex]
        : (optimResult.bestCandidate ?? optimResult.candidates[0]);
      const scene = bridgeRackCandidateToScene(
        chosenCandidate,
        { length: inputs.roomLength, width: inputs.roomWidth, height: inputs.roomHeight },
        { width: inputs.batteryWidthMm, height: inputs.batteryHeightMm, depth: inputs.batteryDepthMm },
        inputs.batteryCount,
        optimResult.roomAnalysis,
        config,
        frame,
        currentClearances,
      );
      if (kind === "auto" || restoreIndex != null) setSelectedIndex(keepIndex);
      // EBATT-247 Sprint 5 (R1): merge current ports (P3b: no charger role).
      // BATTID: the run's battery model (J1).
      const committedScene: SceneData = { ...scene, ventPorts, ...sceneBatteryModel(form.batteryModel) };
      setSceneData(committedScene);
      onSceneCommitted?.(committedScene, kind);

      // EBATT-206 Sprint 2: persist to ProjectContext — patch byte-identical
      // in SHAPE to the cabinet path (§2.3: untiered positions, one per rack).
      // EBATT-550 (D5): no stageStatuses. This cabinetPlacements write re-stamps the
      // server's layout basis, which clears a stale layout (EBATT-545).
      if (project) {
        const patch: ProjectContextPatch = {
          roomDimensions: {
            lengthM: inputs.roomLength,
            widthM: inputs.roomWidth,
            heightM: inputs.roomHeight,
          },
          cabinetPlacements: chosenCandidate.positions ?? [],
          sectorPreset: form.sectorPreset,
          selectedCandidateIndex: keepIndex,
          // EBATT-541: the studio inputs behind this layout, restored on reopen.
          studioSelection: buildStudioSelection(form, currentClearances),
        };
        patchContextDebounced(patch);
      }
    }

    // Report result to workflow if active (EBATT-051 Sprint 3)
    if (wfState && !wfReportedRef.current) {
      wfReportedRef.current = true;
      reportResult({
        result: optimResult as unknown as Record<string, unknown>,
        resultSummary: formatSpatialResultSummary(optimResult as unknown as Record<string, unknown>),
      });
    }
  }, [form, computedSystemVoltage, currentClearances, ventPorts, setSceneData, onSceneCommitted, project, patchContextDebounced, wfState, reportResult, restoringRef, setError]); // setError: EBATT-386 stable useCallback([]) — listed to satisfy exhaustive-deps; identity never changes; restoringRef: EBATT-588 stable useRef object — listed to satisfy exhaustive-deps; identity never changes

  // EBATT-593 Sprint 1: body moved verbatim to generate-paths/rack-generate.ts.
  const runRackGenerate = useCallback(
    (kind: GenerationRunKind, controller: AbortController, seq: number): Promise<void> =>
      runRackGeneratePath({
        form, computedSystemVoltage, rackFrames, runRackPlacement, setError, setLoading,
        setRegenerating, manualInFlightRef, runSeqRef, setRackConfigs, setRackConfigIndex,
        rackConfigIndexRef, rackContextRef,
      }, kind, controller, seq),
    [form, computedSystemVoltage, rackFrames, runRackPlacement, setError],
  ); // setError: EBATT-386 stable useCallback([]) — listed to satisfy exhaustive-deps; identity never changes

  // EBATT-593 Sprint 1: body moved verbatim to generate-paths/dc-generate.ts.
  const runDcGenerate = useCallback(
    (kind: GenerationRunKind, controller: AbortController, seq: number): Promise<void> =>
      runDcGeneratePath({
        form, setError, setLoading, setRegenerating, manualInFlightRef, runSeqRef, dcSendRef,
        setAnonQuota, setResult, restoreConsumedRef, persistedIndexRef, restoringRef, lateRestoreArmedRef,
        selectedIndexRef, setSelectedIndex, dcContextRef, currentClearances, ventPorts,
        setSceneData, onSceneCommitted, project, patchContextDebounced, wfState, wfReportedRef,
        reportResult,
      }, kind, controller, seq),
    [form, currentClearances, ventPorts, setSceneData, onSceneCommitted, project, patchContextDebounced, wfState, reportResult, restoringRef, setError],
  ); // setError: EBATT-386 stable useCallback([]) — listed to satisfy exhaustive-deps; identity never changes; restoringRef: EBATT-588 stable useRef object — listed to satisfy exhaustive-deps; identity never changes

  // EBATT-593 Sprint 6: the equipment path (generate-paths/equipment-generate.ts).
  const runEquipmentGenerate = useCallback(
    (kind: GenerationRunKind, controller: AbortController, seq: number): Promise<void> =>
      runEquipmentGeneratePath({
        form, setError, setLoading, setRegenerating, manualInFlightRef, runSeqRef, setResult, setSelectedIndex,
        setAnonQuota, setSceneData, onSceneCommitted, project, patchContextDebounced, currentClearances,
        ventPorts, restoreConsumedRef, persistedIndexRef, selectedIndexRef, restoringRef, lateRestoreArmedRef,
        equipmentComponentsRef, equipmentRebridgeRef, setActivePreset, setCameraType, getSelectedCabinetTemplate, rackFrames,
      }, kind, controller, seq),
    [form, currentClearances, ventPorts, setSceneData, onSceneCommitted, project, patchContextDebounced, restoringRef, setError, setActivePreset, setCameraType, getSelectedCabinetTemplate, rackFrames],
  ); // setError: EBATT-386 stable useCallback([]) — listed to satisfy exhaustive-deps; identity never changes; restoringRef: EBATT-588 stable useRef object — listed to satisfy exhaustive-deps; identity never changes

  const runOptimize = useCallback(async (kind: GenerationRunKind): Promise<void> => {
    if (kind === "manual") {
      // Today's reset-and-reframe prelude, byte-for-byte (spec H4).
      setError(null);
      setLoading(true);
      setResult(null);
      setSceneData(null);
      setSelectedIndex(0);
      setActivePreset(null);
      setCameraType("perspective");
      manualInFlightRef.current = true;
      // Manual preempts anything in flight (aborted below). An aborted auto
      // run's seq-guarded finally never clears its own flag, so clear it here.
      setRegenerating(false);
    } else {
      // Auto prelude: nothing cleared — the old scene stays on screen until
      // the new one commits (camera preservation by construction, spec §2.1).
      setRegenerating(true);
    }

    // Latest wins: kill any in-flight run and invalidate its pending commits.
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;

    // EBATT-593: every run invalidates the equipment re-bridge context; the
    // equipment path sets it again on commit (the D7 mode-entry rule, fourth mode).
    equipmentRebridgeRef.current = null;
    if (form.designMode === "equipment") {
      rackContextRef.current = null;
      setRackConfigs(null);
      dcContextRef.current = null;
      await runEquipmentGenerate(kind, controller, seq);
      return;
    }

    // EBATT-301 Sprint 5 (P1): rack mode takes its own generate path after the
    // shared abort/latest-wins prelude; everything below the branch stays
    // cabinet-only and byte-identical (the EBATT-294/296 frozen reuse surface).
    if (form.designMode === "rack") {
      dcContextRef.current = null;
      await runRackGenerate(kind, controller, seq);
      return;
    }
    // EBATT-306 Sprint 4 (D7): every mode entry invalidates the other two
    // modes' re-bridge contexts.
    if (form.designMode === "dc") {
      rackContextRef.current = null;
      setRackConfigs(null);
      await runDcGenerate(kind, controller, seq);
      return;
    }
    // Cabinet run: leaving rack/dc mode invalidates their re-bridge contexts (P4).
    rackContextRef.current = null;
    setRackConfigs(null);
    dcContextRef.current = null;

    const validation = validateDesignForm(form);
    if (!validation.ok) {
      setError(validation.error);
      if (kind === "manual") {
        setLoading(false);
        manualInFlightRef.current = false;
      } else {
        setRegenerating(false);
      }
      return;
    }
    const {
      roomLength,
      roomWidth,
      roomHeight,
      batteryWidthMm,
      batteryDepthMm,
      batteryHeightMm,
      batteryCount,
    } = validation.inputs;

    // Use cabinet footprint for rack placement if a cabinet is selected or custom dims provided
    const selectedCab = getSelectedCabinet();
    const cabTemplate = getSelectedCabinetTemplate();
    const rackWidthM = selectedCab ? selectedCab.width_mm / 1000
      : cabTemplate ? cabTemplate.width / 1000
      : batteryWidthMm / 1000;
    const rackDepthM = selectedCab ? selectedCab.depth_mm / 1000
      : cabTemplate ? cabTemplate.depth / 1000
      : batteryDepthMm / 1000;

    // BUG-FIX-21: compute how many cabinets are actually needed
    // EBATT-299: indicative per-unit weight for floor loading. Weight comes from
    // the picker/hydration carrier field; unknown ⇒ omit — never guess (PRD §10).
    // Enclosed cabinets carry no own-steel weight in the catalog (frame_weight_kg
    // is P01's open-frame field, null for enclosed rows) — the figure omits
    // enclosure steel for them; the "indicative" framing covers this (same
    // posture as the BOM line, bom-rows.ts).
    const parsedWeight = parseFloat(form.batteryWeightKg);
    const batteryWeightKg =
      Number.isFinite(parsedWeight) && parsedWeight > 0 ? parsedWeight : null;
    const cabinetTemplate = getSelectedCabinetTemplate();
    let racksToPlace = batteryCount;
    let blocksPerCabinet = 1;
    if (cabinetTemplate) {
      const layoutResult = computeLayout({
        cabinet: cabinetTemplate,
        battery: { width: batteryWidthMm, height: batteryHeightMm, depth: batteryDepthMm },
        totalBatteryCount: batteryCount,
        clearances: currentClearances,
      });
      racksToPlace = layoutResult.cabinetsRequired;
      blocksPerCabinet = layoutResult.blocksPerCabinet;
    }
    const computedUnitWeight =
      batteryWeightKg != null
        ? batteryWeightKg * Math.min(blocksPerCabinet, batteryCount) +
          (selectedCab?.frame_weight_kg ?? 0)
        : null;
    // P1 range guard: only send a weight the schema accepts (0 < w ≤ 50 000).
    // blocksPerCabinet can be 0 (battery doesn't fit cabinet) → computed 0 would
    // 400 the whole generate against unitWeightKg's .positive() — omit instead.
    const unitWeightKg =
      computedUnitWeight != null && computedUnitWeight > 0 && computedUnitWeight <= 50_000
        ? computedUnitWeight
        : undefined;

    // EBATT-253 Sprint 4: when the charger toggle is on, ask the optimizer for
    // one extra cabinet (position 0 is tagged CHG-1 post-bridge). chargerInclusiveCount
    // clamps to the engine's MAX_DESIGN_BATTERY_COUNT cap so racks==MAX_DESIGN_BATTERY_COUNT
    // + charger never sends an out-of-range body.
    const racksWithCharger = chargerInclusiveCount(racksToPlace, form.includeCharger);

    try {
      const res = await fetch("/api/v1/spatial/optimize", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        cache: "no-store",
        body: JSON.stringify(buildOptimizeBody({
          room: { length: roomLength, width: roomWidth, height: roomHeight },
          batteryWidth: rackWidthM,
          batteryDepth: rackDepthM,
          batteryHeight: batteryHeightMm / 1000,
          batteryCount: racksWithCharger,
          systemVoltage: computedSystemVoltage,
          // EBATT-253 Sprint 2: send the chosen sector preset's scoring weights
          // (previously omitted → every layout ran the engine 0.4/0.3/0.3 default).
          sectorPreset: form.sectorPreset,
          // EBATT-299: indicative per-unit weight (kg) for floor loading;
          // undefined ⇒ key omitted from the JSON body.
          unitWeightKg,
          enclosed: true, // EBATT-632 (C1): cabinet-mode units are enclosed cabinets, CHG-1 included (ADR-043)
        })),
        signal: controller.signal,
      });
      if (seq !== runSeqRef.current) return; // superseded while in flight

      // EBATT-386 Sprint 3: the route attaches the quota headers to success,
      // validation-failure AND 429 responses, so read them before branching.
      const quota = readAnonQuota(res);
      if (quota) setAnonQuota(quota);

      if (res.status === 401) {
        // EBATT-386 Sprint 3: a visitor who was never signed in has no expired
        // session. The 401 body cannot distinguish never-signed-in from
        // expired, so we do NOT invent that distinction (spec §Sprint 3 item 1).
        setError("Sign in to generate a layout.", SIGN_IN_CTA);
        return;
      }
      if (res.status === 429) {
        // N comes from the response, never from a constant. A 429 with no quota
        // header is NOT the anonymous free-layout limit, so fall through to the
        // generic error rather than claiming a cause we cannot evidence.
        const limit = res.headers.get("X-Anon-Quota-Limit");
        if (limit) {
          setError(`You have used your ${limit} free layouts. Sign in to continue.`, SIGN_IN_CTA);
          return;
        }
      }
      if (!res.ok) {
        const data = await res.json().catch(() => null);
        throw new Error(data?.error?.message ?? `Request failed (${res.status})`);
      }

      const data = await res.json();
      if (seq !== runSeqRef.current) return; // superseded while parsing

      if (!data.success || !data.result) {
        throw new Error(data.error?.message ?? "No layout result returned");
      }

      const optimResult = data.result as LayoutOptimizationResult;
      // Auto success clears a previous run's error (manual cleared it in the
      // prelude — skip the redundant commit there, spec §4.2 contract).
      if (kind === "auto") setError(null);
      setResult(optimResult);

      if (optimResult.candidates.length > 0) {
        // EBATT-296: one-shot restore of the persisted choice on the first
        // successful manual commit; consumed regardless of whether it applied —
        // except by the client's reopen redraw, whose commit is never saved
        // (EBATT-588), and a commit made before the project has loaded arms the
        // late restore instead (EBATT-588 Sprint 3).
        const restoreIndex =
          kind === "manual" && !restoreConsumedRef.current
            ? clampCandidateIndex(persistedIndexRef.current, optimResult.candidates.length)
            : null;
        settleRestoreOneShot(kind, { restoreConsumedRef, persistedIndexRef, restoringRef, lateRestoreArmedRef });

        // Manual keeps today's bestCandidate pick (selection was reset to 0 in
        // the prelude) unless a persisted index is being restored; auto preserves
        // the user's selection, clamped to the new candidate count (spec §4.2).
        const keepIndex = kind === "auto"
          ? Math.min(selectedIndexRef.current, optimResult.candidates.length - 1)
          : restoreIndex ?? 0;
        const chosenCandidate = kind === "auto" || restoreIndex != null
          ? optimResult.candidates[keepIndex]
          : (optimResult.bestCandidate ?? optimResult.candidates[0]);
        const cabinetTemplate = getSelectedCabinetTemplate();
        const scene = bridgeCandidateToScene(
          chosenCandidate,
          { length: roomLength, width: roomWidth, height: roomHeight },
          { width: batteryWidthMm, height: batteryHeightMm, depth: batteryDepthMm },
          batteryCount,
          optimResult.roomAnalysis,
          cabinetTemplate,
          currentClearances,
        );
        if (kind === "auto" || restoreIndex != null) setSelectedIndex(keepIndex);
        // EBATT-247 Sprint 5 (R1): a freshly bridged scene has no ventPorts —
        // merge the current ports or markers vanish on regenerate.
        // EBATT-253 Sprint 4: tag cabinet 0 as the charger (CHG-1) when toggled.
        // EBATT-405 Sprint 3: then render that slot at the accepted DC system's
        // REAL enclosure dims, battery-empty, redistributing its batteries into
        // the remaining cabinets. No accepted system ⇒ identity (today's clone).
        const committedScene: SceneData = {
          ...withChargerEnvelope(
            applyChargerRole(scene, form.includeCharger),
            chargerEnvelopeRef.current,
            cabinetTemplate,
            { width: batteryWidthMm, height: batteryHeightMm, depth: batteryDepthMm },
            currentClearances,
          ),
          ventPorts,
          ...sceneBatteryModel(form.batteryModel),
        };
        setSceneData(committedScene);
        onSceneCommitted?.(committedScene, kind);

        // EBATT-206 Sprint 2: persist to ProjectContext (write-back).
        if (project) {
          const patch: ProjectContextPatch = {
            roomDimensions: {
              lengthM: roomLength,
              widthM: roomWidth,
              heightM: roomHeight,
            },
            cabinetPlacements: chosenCandidate.positions ?? [],
            // EBATT-253 Sprint 2: persist the chosen sector preset so it
            // round-trips on the next project load.
            sectorPreset: form.sectorPreset,
            // EBATT-296: persist which ranked candidate is selected so it
            // round-trips on the first post-load generate (§2.3).
            selectedCandidateIndex: keepIndex,
            // EBATT-541: the studio inputs behind this layout, restored on reopen.
            studioSelection: buildStudioSelection(form, currentClearances),
          };
          patchContextDebounced(patch);
        }
      }

      // Report result to workflow if active (EBATT-051 Sprint 3)
      if (wfState && !wfReportedRef.current) {
        wfReportedRef.current = true;
        reportResult({
          result: optimResult as unknown as Record<string, unknown>,
          resultSummary: formatSpatialResultSummary(optimResult as unknown as Record<string, unknown>),
        });
      }
    } catch (err) {
      // Aborted runs are expected (latest-wins) — never surface as errors.
      // Detect by name, not instanceof: fetch aborts reject with a DOMException
      // whose message would otherwise leak into the error state (spec H3).
      if (typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError") {
        return;
      }
      if (seq !== runSeqRef.current) return; // superseded — drop stale error
      setError(err instanceof Error ? err.message : "Failed to generate layout");
    } finally {
      // Only the latest run may clear the in-flight flags: an aborted run's
      // finally lands after its successor set them (spec H2).
      if (seq === runSeqRef.current) {
        if (kind === "manual") {
          setLoading(false);
          manualInFlightRef.current = false;
        } else {
          setRegenerating(false);
        }
      }
    }
  }, [form, computedSystemVoltage, getSelectedCabinet, getSelectedCabinetTemplate, currentClearances, wfState, reportResult, project, patchContextDebounced, ventPorts, setSceneData, setActivePreset, setCameraType, onSceneCommitted, runRackGenerate, runDcGenerate, runEquipmentGenerate, restoringRef, setError]); // setError: EBATT-386 stable useCallback([]) — listed to satisfy exhaustive-deps; identity never changes; restoringRef: EBATT-588 stable useRef object — listed to satisfy exhaustive-deps; identity never changes

  // EBATT-294: latest-callback ref. The auto effect invokes through this ref so
  // its dependency list stays [form, autoUpdate] — putting runOptimize (whose
  // identity churns with `project` on every write-back) in the effect deps
  // would re-arm the timer after every auto success: an infinite ~1 Hz
  // optimize loop (spec §2.5 / H1).
  const runOptimizeRef = useRef(runOptimize);
  runOptimizeRef.current = runOptimize;

  const handleGenerate = useCallback((): Promise<void> => runOptimize("manual"), [runOptimize]);

  // EBATT-605: the segment switch. Stash the outgoing mode's design and overrides,
  // then restore the incoming mode's design iff it was drawn from the inputs the
  // form holds now (zero fetches), else clear to the empty state (spec §2.3).
  useEffect(() => {
    const outgoingOverrides = seenOverridesRef.current;
    seenOverridesRef.current = placementOverrides;
    const prev = prevModeRef.current;
    const next = form.designMode;
    if (prev === next) return;
    prevModeRef.current = next;

    abortRef.current?.abort(); // D1: a run started in the old mode never paints the new one
    runSeqRef.current += 1;
    manualInFlightRef.current = false;
    setLoading(false);
    setRegenerating(false);
    setError(null);
    lateRestoreArmedRef.current = false; // D6: a saved index belongs to its own mode's layout

    const owned = overridesOwnerRef.current === prev && outgoingOverrides !== undefined;
    const last = lastCommitRef.current;
    modeCacheRef.current = stashModeSlot(modeCacheRef.current, prev, {
      scene: result && last?.mode === prev
        ? {
            result, sceneData: last.scene, selectedIndex, inputsKey: last.inputsKey,
            rebridge: {
              rack: rackContextRef.current, rackConfigs, rackConfigIndex,
              dc: dcContextRef.current, equipment: equipmentRebridgeRef.current,
            },
          }
        : null,
      overrides: owned ? outgoingOverrides : null,
    });

    const plan = planModeSwitch(modeCacheRef.current, next, keyFor(form), owned);
    const entry = plan.kind === "restore" ? plan.entry : null;
    rackContextRef.current = entry?.rebridge.rack ?? null;
    dcContextRef.current = entry?.rebridge.dc ?? null;
    equipmentRebridgeRef.current = entry?.rebridge.equipment ?? null;
    setRackConfigs(entry?.rebridge.rackConfigs ?? null);
    setRackConfigIndex(entry?.rebridge.rackConfigIndex ?? 0);
    setResult(entry?.result ?? null);
    setSelectedIndex(entry?.selectedIndex ?? 0);
    const scene: SceneData | null = entry ? { ...entry.sceneData, ventPorts } : null; // live ports (R1)
    setSceneData(scene);
    lastCommitRef.current = entry ? { mode: next, scene: entry.sceneData, inputsKey: entry.inputsKey } : null;
    if (owned) overridesOwnerRef.current = next;
    if (scene) onSceneCommittedProp?.(scene, "manual"); // BOM follows a restore (H6: deliberate action)
    onModeSwitched?.(scene, plan.overrides);
  }, [form, placementOverrides, result, selectedIndex, rackConfigs, rackConfigIndex, ventPorts, keyFor,
      setSceneData, onSceneCommittedProp, onModeSwitched, setError]); // setError: EBATT-386 stable useCallback([]) — listed to satisfy exhaustive-deps; identity never changes

  // EBATT-294: the debounced auto-regenerate effect. Dependency list is
  // EXACTLY [form, autoUpdate] — see §2.5 / H1 above.
  useEffect(() => {
    // EBATT-605 (D5): a segment switch is not an input edit; the switch effect
    // above restored or cleared the design, so there is nothing to refresh.
    const modeChanged = autoModeRef.current !== form.designMode;
    autoModeRef.current = form.designMode;
    if (!autoUpdate || modeChanged) return;
    if (!hasResultRef.current) return; // only refresh an existing layout
    // EBATT-301 Sprint 5 (P8): the gate is mode-aware — in rack mode a weight
    // field mid-edit must not enter the rack branch and setError while typing.
    // EBATT-306 Sprint 4 (D8): dc additionally requires a held payload —
    // dcSendRef is a ref read, NOT a dep (the §2.5/H1 rule).
    const gateOk = form.designMode === "equipment"
      ? false // EBATT-593 (D8): no auto-regenerate; each run spends two anonymous uses
      : form.designMode === "rack"
      ? validateRackDesignForm(form).ok
      : form.designMode === "dc"
        ? dcSendRef.current != null && validateDcDesignForm(form).ok
        : validateDesignForm(form).ok;
    if (!gateOk) return; // silent gate — no error churn while typing
    const t = setTimeout(() => {
      if (manualInFlightRef.current) return; // never abort a manual run
      void runOptimizeRef.current("auto");
    }, AUTO_UPDATE_DEBOUNCE_MS);
    return () => clearTimeout(t);
  }, [form, autoUpdate]);

  // EBATT-248 Sprint 5: re-sync topology. Re-derives the block-count hint
  // from the (changed) ProjectContext, refreshes the form, and flags a
  // deferred generation. handleGenerate's signature stays unchanged — the
  // resyncPending effect fires it on the render after the form update lands.
  const handleResyncTopology = useCallback((): void => {
    if (!project) return;
    const h = hydrateRoomLayout3DFromProject(project, {
      roomLengthM: null,
      roomWidthM: null,
      roomHeightM: null,
      batteryId: null,
      cabinetPlacements: [],
      terminalClearanceMm: 180,
      layoutArtifacts: {},
      batteryCountHint: null,
      // EBATT-270: battery model/dimension/voltage defaults (unused here; only
      // batteryCountHint is read at this resync site).
      batteryWidthMm: null,
      batteryDepthMm: null,
      batteryHeightMm: null,
      batteryNominalVoltageV: null,
      batteryModel: null,
      batteryManufacturer: null,
      batteryChemistry: null,
      batteryCapacityAh: null,
      batteryWeightKg: null,
    });
    const hint = h.batteryCountHint;
    if (hint != null) {
      setForm((prev) => ({ ...prev, batteryCount: String(hint) }));
    }
    setResyncPending(true);
  }, [project, setForm]);

  useEffect(() => {
    if (!resyncPending) return;
    setResyncPending(false);
    void handleGenerate();
  }, [resyncPending, handleGenerate]);

  const handleCandidateSwitch = useCallback(
    (index: number): void => {
      if (!result) return;
      // EBATT-588 Sprint 3: a deliberate pick before the project loads wins over a
      // late restore; the one-shot stays unconsumed for the next Generate (EBATT-296).
      lateRestoreArmedRef.current = false;
      setSelectedIndex(index);
      // EBATT-296: setActivePreset(null) / setCameraType("perspective") removed —
      // a candidate switch preserves the camera by construction (spec §2.1). The
      // scene is never nulled on this path, so no other reset vector exists.

      const candidate = result.candidates[index];
      if (!candidate) return;

      const roomLength = parseFloat(form.roomLength);
      const roomWidth = parseFloat(form.roomWidth);
      const roomHeight = parseFloat(form.roomHeight);
      const batteryCount = parseInt(form.batteryCount, 10);
      const cabinetTemplate = getSelectedCabinetTemplate();

      // EBATT-301 Sprint 5 (P5): a rack result re-bridges with the stored rack
      // context (tier-aware bridge; no charger role — the checkbox is hidden in
      // rack mode). Cabinet results run the pre-existing path unchanged. Zero
      // fetches either way. Live-form dims convention shared by both branches.
      const rackCtx = rackContextRef.current;
      const dcCtx = dcContextRef.current;
      const eqRebridge = equipmentRebridgeRef.current; // EBATT-593 Sprint 6 (D15)
      let committedScene: SceneData;
      if (eqRebridge) {
        committedScene = { ...eqRebridge(candidate, { length: roomLength, width: roomWidth, height: roomHeight }, result.roomAnalysis), ventPorts, ...sceneBatteryModel(form.batteryModel) };
      } else if (rackCtx) {
        const scene = bridgeRackCandidateToScene(
          candidate,
          { length: roomLength, width: roomWidth, height: roomHeight },
          {
            width: parseFloat(form.batteryWidth),
            height: parseFloat(form.batteryHeight),
            depth: parseFloat(form.batteryDepth),
          },
          batteryCount,
          result.roomAnalysis,
          rackCtx.config,
          rackCtx.frame,
          currentClearances,
        );
        committedScene = { ...scene, ventPorts, ...sceneBatteryModel(form.batteryModel) };
      } else if (dcCtx) {
        // EBATT-306 Sprint 4: a dc result re-bridges with the stored context
        // (roles come from the bridge; no charger toggle). Zero fetches; the
        // live-form room-dims convention shared with both existing branches.
        const scene = bridgeDcCandidateToScene(
          candidate,
          { length: roomLength, width: roomWidth, height: roomHeight },
          dcCtx.rec,
          result.roomAnalysis,
          currentClearances,
        );
        committedScene = { ...scene, ventPorts };
      } else {
        const scene = bridgeCandidateToScene(
          candidate,
          { length: roomLength, width: roomWidth, height: roomHeight },
          {
            width: parseFloat(form.batteryWidth),
            height: parseFloat(form.batteryHeight),
            depth: parseFloat(form.batteryDepth),
          },
          batteryCount,
          result.roomAnalysis,
          cabinetTemplate,
          currentClearances,
        );
        // EBATT-247 Sprint 5 (R1): merge current ports into the rebridged scene.
        // EBATT-253 Sprint 4: re-apply the charger role so CHG-1 survives a switch.
        // EBATT-405 Sprint 3: and re-apply the envelope, so the true-dims,
        // battery-empty CHG-1 survives the switch too rather than reverting to
        // the clone on the second candidate.
        committedScene = {
          ...withChargerEnvelope(
            applyChargerRole(scene, form.includeCharger),
            chargerEnvelopeRef.current,
            cabinetTemplate,
            {
              width: parseFloat(form.batteryWidth),
              height: parseFloat(form.batteryHeight),
              depth: parseFloat(form.batteryDepth),
            },
            currentClearances,
          ),
          ventPorts,
          ...sceneBatteryModel(form.batteryModel),
        };
      }
      setSceneData(committedScene);
      // EBATT-294: a candidate switch is a deliberate user action — report it
      // as a manual commit so the client can sync the output panels (spec H6).
      onSceneCommitted?.(committedScene, "manual");

      // EBATT-206 Sprint 2: persist candidate switch to ProjectContext.
      if (project) {
        patchContextDebounced({
          roomDimensions: {
            lengthM: Number.isFinite(roomLength) ? roomLength : null,
            widthM: Number.isFinite(roomWidth) ? roomWidth : null,
            heightM: Number.isFinite(roomHeight) ? roomHeight : null,
          },
          cabinetPlacements: candidate.positions ?? [],
          // EBATT-296: persist the chosen candidate index on switch.
          selectedCandidateIndex: index,
          // EBATT-541: the studio inputs behind this layout, restored on reopen.
          studioSelection: buildStudioSelection(form, currentClearances),
        });
      }
    },
    // EBATT-296: setActivePreset/setCameraType dropped from the deps — the reset
    // calls were removed above, so they are no longer referenced in this callback.
    [result, form, getSelectedCabinetTemplate, currentClearances, project, patchContextDebounced, ventPorts, setSceneData, onSceneCommitted],
  );

  // EBATT-588 Sprint 3 (#1361): a manual Generate that committed before the
  // project loaded could not restore the saved card. When the index arrives,
  // apply the one-shot to the result on screen: a client-side switch with zero
  // optimize POSTs, persisted by handleCandidateSwitch's own patch. The armed
  // flag, not "unconsumed + result exists", is the trigger: the EBATT-541 reopen
  // redraw also leaves the one-shot unconsumed with a result on screen, and
  // must keep it for the user's first Generate (Sprint 1).
  useEffect(() => {
    if (persistedCandidateIndex === undefined || !lateRestoreArmedRef.current || !result) return;
    lateRestoreArmedRef.current = false;
    if (restoreConsumedRef.current) return;
    restoreConsumedRef.current = true;
    const idx = clampCandidateIndex(persistedCandidateIndex, result.candidates.length);
    if (idx != null && idx !== selectedIndexRef.current) handleCandidateSwitch(idx);
  }, [persistedCandidateIndex, result, handleCandidateSwitch]);

  // EBATT-301 Sprint 5 (P6): re-place with another enumerated configuration —
  // one spatial POST, zero rack-engine POSTs. Camera preserved by construction
  // (never calls setActivePreset/setCameraType). Auto-run semantics with
  // latest-wins: a config switch is a deliberate user action and may abort an
  // in-flight AUTO run — never a manual one (guard below). The frame is
  // re-looked-up for the NEW config — families differ across configs, so the
  // current context's frame cannot be reused.
  const handleRackConfigSwitch = useCallback((index: number): void => {
    // Never abort a manual run (same invariant as the auto effect above):
    // preempting one bumps runSeqRef, so the manual run's seq-guarded finally
    // can no longer clear loading/manualInFlightRef — a dead Generate button
    // and blocked auto-update that only a reload recovers.
    if (manualInFlightRef.current) return;
    const ctx = rackContextRef.current;
    if (!ctx || !rackConfigs) return;
    const config = rackConfigs[index];
    if (!config) return;
    const frame = (rackFrames ?? []).find((r) => r.id === config.frameId);
    if (!frame) {
      setError("Rack family no longer in catalog — regenerate.");
      return;
    }
    setRackConfigIndex(index);
    rackContextRef.current = { config, frame, inputs: ctx.inputs };

    // Auto prelude semantics (runOptimize L140–150): nothing cleared, the old
    // scene stays on screen until the new placement commits; latest wins.
    setRegenerating(true);
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const seq = ++runSeqRef.current;

    void (async (): Promise<void> => {
      try {
        await runRackPlacement(config, frame, ctx.inputs, "auto", controller, seq);
      } catch (err) {
        // H3: abort detected by name; stale errors dropped by seq.
        if (typeof err === "object" && err !== null && (err as { name?: unknown }).name === "AbortError") {
          return;
        }
        if (seq !== runSeqRef.current) return; // superseded — drop stale error
        setError(err instanceof Error ? err.message : "Failed to generate layout");
      } finally {
        // H2: only the latest run may clear its in-flight flag.
        if (seq === runSeqRef.current) {
          setRegenerating(false);
        }
      }
    })();
  }, [rackConfigs, rackFrames, runRackPlacement, setError]); // setError: EBATT-386 stable useCallback([]) — listed to satisfy exhaustive-deps; identity never changes

  return {
    result,
    selectedIndex,
    loading,
    error,
    handleGenerate,
    handleResyncTopology,
    handleCandidateSwitch,
    regenerating,
    rackConfigs,
    rackConfigIndex,
    handleRackConfigSwitch,
    errorCta,
    anonQuota,
  };
}
