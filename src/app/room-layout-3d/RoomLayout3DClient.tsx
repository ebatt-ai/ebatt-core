"use client";

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { AlertTriangle } from "lucide-react";
// EBATT-386 Sprint 3: `user` is populated for ANY authenticated visitor
// regardless of role (useAdminAuth's docblock blesses exactly this use), so it
// is the in-repo idiom for "is this visitor signed out?".
import { useAdminAuth } from "@/hooks/useAdminAuth";
// EBATT-386 Sprint 3: the pre-click note interpolates the server's allowance
// rather than hardcoding it, so the two cannot drift. Safe to import into a
// client component: anon-calc-quota.ts has no `server-only` import and its only
// import is a type-only D1Database, which is erased at build.
import { ANON_CALC_FREE_USES_BY_SCOPE } from "@/lib/quota/anon-calc-quota";
import { useWorkflowState } from "@/hooks/useWorkflowState";
import { mapWorkflowToRoomConfig } from "@/lib/project-workflow/spatial-bridge";
import { WorkflowProgressBar } from "@/components/workflow/WorkflowProgressBar";
import { sceneToRoomPlan } from "@/lib/3d/scene-to-room-plan";
import { sameVentPorts, ventilationFlowM3h } from "@/lib/ventilation/vent-port-labels";
import { UnsupportedRotationError } from "@/lib/3d/unit-front";
import type { RoomPlanInputs } from "@/lib/drawings/project-room-plan";
import { selectRepresentativeCabinet } from "@/lib/3d/representative-cabinet";
import { rackDrawingInputsFromScene } from "@/lib/drawings/project-rack";
import { equipmentDrawingInputsFromScene } from "@/lib/drawings/project-equipment-rack";
import type { BomVoltageWindow } from "@/lib/drawings/bom-rows";
import { localIssueDate } from "@/lib/drawings/issue-date";

import { type BatterySystemData } from "@/lib/3d/battery-system-schema";
import processBatterySystemData, {
  type UnprocessedBatterySystemData,
} from "@/lib/3d/process-battery-system";
import { data as optimalFixture } from "@/lib/3d/fixtures/optimal";
import { data as subOptimalFixture } from "@/lib/3d/fixtures/sub-optimal";
import { data as unworkableFixture } from "@/lib/3d/fixtures/unworkable";
import { type SceneData } from "@/lib/3d/spatial-bridge";
import { cabinetRowToTemplate, DEFAULT_CLEARANCES, type CabinetTemplate } from "@/lib/3d/cabinet-templates";
import { STUDIO_DEFAULT_REAR_MM, STUDIO_DEFAULT_SIDE_MM } from "@/lib/spatial/clearance-presets";
import type { CabinetRow } from "@/lib/cabinets/types";
import { getPresetByName, type CameraPreset } from "@/lib/3d/camera-presets";
import type { CameraType } from "@/components/3d/BatterySceneCanvas";
import { useProjectContext } from "@/hooks/useProjectContext";
import { patchSettled } from "@/contexts/ProjectContextProvider";
// EBATT-328 Sprint 5 — Design Studio save-to-project chip + shared attach modal.
// EBATT-612: with a layout drawn, the chip's attach also saves that layout to the
// picked project (onSaveClick below); with nothing drawn it only attaches.
// EBATT-549 (#1140): with a project, the chip reports this page's own layout
// save (in flight, landed, or failed), never the mere presence of a project.
import { SaveChip } from "@/components/projects/SaveChip";
import { createLazyPanel } from "./StudioLazyPanel";
import { usePendingSave } from "@/hooks/usePendingSave";
import { buildVentPortsPatch } from "@/lib/project-context/vent-ports-patch";
import { buildSafetyVentilationPatch } from "@/lib/project-context/safety-patch";
import { autoPlacePorts, clampVentPorts, resolveSeedRoom } from "@/lib/3d/vent-port-geometry";
import type { ConcentrationGrid, H2VisualizationResult, VentilationPort } from "@/lib/h2-visualization/types";
import type { VentilationDesignResult } from "@/lib/ventilation/types";
import type { PlacementMode } from "./VentPortPanel";
import { formReducer, type FormHistory } from "@/lib/3d/form-reducer";
import {
  applyOverridesToScene,
  EMPTY_OVERRIDES,
  type PlacementOverrideEntry,
  type PlacementOverrides,
} from "@/lib/3d/placement-overrides";
import { placementOverridesSchema, studioSelectionSchema } from "@/lib/project-context/schemas";
import type { ProjectContextPatch } from "@/lib/project-context/types";
import DesignFormPanel, { INITIAL_FORM, scrollErrorIntoView, type FormState } from "./DesignFormPanel";
import { StudioOutputsSection, StudioSidebarTabs, type StudioSidebarTab } from "./StudioSidebar";
import { getNextStepFor } from "@/lib/wizard/recommendations";
import { useLayoutGeneration, type GenerationRunKind } from "./useLayoutGeneration";
import { useEquipmentCatalogue } from "./use-equipment-catalogue";
import { useDesignLifeWarning } from "./use-design-life-warning";
import { resolveChargerEnvelope } from "./charger-envelope";
import { equipmentPrefillFromDcResult } from "./dc-equipment-prefill";
import { readAutoUpdatePref, validateDesignForm, writeAutoUpdatePref } from "./generation-core";
import { validateRackDesignForm } from "./rack-mode";
import { dcSendFromProject } from "@/lib/dc-systems/send-to-studio";
import { matchRevision } from "@/lib/dc-systems/match-requirement";
import StandardSystemMatchesCard from "./StandardSystemMatchesCard";
// EBATT-331 Sprint 2 — one-shot IEEE 485 → Design Studio battery handoff (reader side).
import {
  readBatterySendPayload,
  batterySendFormFields,
  type BatterySendToStudioPayload,
} from "@/lib/batteries/send-to-studio";
import { use3DHydration, type HydratedBatteryIdentity } from "./use3DHydration";
import {
  buildSaveNowPatch, equipmentRedrawDecision, samePlacements, type StudioCatalogIds,
} from "./studio-selection";
import { redrawDecision } from "./redraw-notice";
import { useStudioDistribution } from "./use-studio-distribution";
import { studioDrawingElectrical } from "./studio-drawing-electrical";
import { useWalkthroughView } from "./useWalkthroughView";

const BatterySceneCanvas = dynamic(
  () => import("@/components/3d/BatterySceneCanvas"),
  { ssr: false },
);
const SafetyVentilationPanel = dynamic(() => import("./SafetyVentilationPanel"), { ssr: false });
// EBATT-631 A5: the BOM renders only once a layout exists (not first paint), so it loads lazily to keep A1's
// eager cap. BomPanel does not lazy-load internally. The bom-outputs wrapper stays eager; the drawings panel
// loads through StudioLazyPanel like the other panels that are not in the first view (EBATT-989).
const BomPanel = dynamic(() => import("@/components/3d/BomPanel"), { ssr: false });
// DISTSWUI (EBATT-631, amendment A1): the tab, its editors, the SLD preview and the catalogue hook stay out of the eager graph.
const DistributionTab = dynamic(
  () => import("./distribution/DistributionTab").then((m) => m.DistributionTab), { ssr: false },
);
// EBATT-989: the attach dialog only renders once the save chip opens it, so its
// chunk loads on demand; a named export needs the explicit default mapping.
const LazyAttachToProjectModal = createLazyPanel(
  async () => ({
    default: (await import("@/components/projects/AttachToProjectModal")).AttachToProjectModal,
  }),
  "project picker",
);
// EBATT-989 Sprint 2: the remaining panels that the first view never shows.
const LazyNextStepCard = createLazyPanel(
  () => import("@/components/wizard/NextStepCard"),
  "next step",
);
const LazyDrawingsPanel = createLazyPanel(
  () => import("@/components/3d/DrawingsPanel"),
  "drawings",
);
const LazyLayoutResultsPanel = createLazyPanel(
  () => import("./LayoutResultsPanel"),
  "layout results",
);
const LazyVentPortPanel = createLazyPanel(
  () => import("./VentPortPanel"),
  "ventilation ports",
);

type FixtureKey = "optimal" | "sub-optimal" | "unworkable";

const fixtures: Record<FixtureKey, BatterySystemData> = {
  optimal: optimalFixture,
  "sub-optimal": subOptimalFixture,
  unworkable: unworkableFixture,
};

const fixtureLabels: Record<FixtureKey, string> = {
  optimal: "Optimal (4 batteries, 2x2 shelves)",
  "sub-optimal": "Sub-optimal (4 batteries, 4x1 width)",
  unworkable: "Unworkable (negative remaining space)",
};

type ViewMode = "fixtures" | "design";

/** EBATT-549 (#1140): a save this page made, and the project it went to. */
type PageSave = { projectId: string; state: "saving" | "saved" | "failed" };

/** EBATT-541: a failed or empty catalog fetch still settles hydration. */
const EMPTY_CATALOG: StudioCatalogIds = { enclosed: [], rackFrames: [] };

/** EBATT-767 (OD-3): the drawings' room plan, or the typed rotation error's message to show in its place.
 *  Any other error is not ours to interpret and propagates. */
function drawingRoomOf(scene: SceneData, systemVoltage: number, flowM3h: number | null): { room: RoomPlanInputs } | { error: string } {
  try {
    const room = sceneToRoomPlan(scene, systemVoltage);
    return { room: flowM3h === null ? room : { ...room, ventilationFlowM3h: flowM3h } };
  } catch (err: unknown) {
    if (err instanceof UnsupportedRotationError) return { error: err.message };
    throw err;
  }
}

/**
 * EBATT-255 Sprint 1: deep-link props for the /design-studio route. Additive and
 * fully backward-compatible — the default `{}` means a no-arg
 * `RoomLayout3DClient()` call behaves exactly as before this sprint.
 */
export interface DesignStudioInitialState {
  /** "plan" → orthographic plan camera preset on first mount (legacy /room-layout deep link). */
  initialView?: "plan";
  /**
   * "safety" → Safety sidebar tab on first mount (legacy /h2-zones deep link).
   * "drawings" → scroll-focus the Outputs/Drawings area once a layout exists
   * (EBATT-322 S3). sidebarTab stays "design" for "drawings" — drawings live in
   * Outputs, not a sidebar tab.
   */
  initialPanel?: "safety" | "drawings";
  /** EBATT-599: the server-decided Equipment segment gate (design-studio/page.tsx). Absent ⇒ dark. */
  equipmentModeEnabled?: boolean;
}

export default function RoomLayout3DClient(
  props: DesignStudioInitialState = {},
): React.ReactElement {
  const {
    project, status: projectStatus, patchContext, patchContextDebounced, advanceStage, activate,
  } = useProjectContext();
  // EBATT-686 A5: the matches card's refetch key — the six-field revision, never `updatedAt`. The
  // `location` guard keeps a pre-hydration (partial) project from throwing; hydrate always sets it.
  const matchesRevision = useMemo(() => (project?.location ? matchRevision(project) : ""), [project]);
  const ventilationFlow = ventilationFlowM3h(project?.ventilationResult ?? null);

  // EBATT-328 Sprint 5 — save-to-project chip orchestration. `pending.requestSave`
  // opens the shared attach modal when no project is active, and
  // AttachToProjectModal.activate(id) sets the provider's project. EBATT-612: the
  // drawn layout is saved by explicit project id in onSaveClick (below the
  // generation hook). Do NOT add a post-attach patchContext effect here — that
  // would reopen the Sprint-3 B1 stale-active-project-closure hazard.
  const pending = usePendingSave();
  // EBATT-612: the save-now patch built at click time; while set, the attach-time
  // restore (use3DHydration, the overrides hydrate/persist) is held.
  const saveNowRef = useRef<ProjectContextPatch | null>(null);
  // DISTSWUI (EBATT-631): the DC distribution topology, outside FormState; carried at patchLayout and onSaveClick.
  const dist = useStudioDistribution({ project, patchContextDebounced, holdRef: saveNowRef });
  const queueWithTopology = dist.queue;

  const [mode, setMode] = useState<ViewMode>("design");
  // EBATT-251 Sprint 4: nested sidebar tab within the Design (mode !== "fixtures")
  // view. Distinct from the `mode` Design/Demo-Fixtures toggle above.
  // EBATT-255 Sprint 1: seed from initialPanel deep-link (undefined → "design", unchanged).
  const [sidebarTab, setSidebarTab] = useState<StudioSidebarTab>(
    props.initialPanel === "safety" ? "safety" : "design",
  );
  const [selectedFixture, setSelectedFixture] = useState<FixtureKey>("optimal");
  // EBATT-270 Sprint 3: read-only battery identity surfaced from project hydration.
  const [hydratedBattery, setHydratedBattery] = useState<HydratedBatteryIdentity | null>(null);
  const [history, dispatch] = useReducer(formReducer, {
    past: [],
    present: { form: INITIAL_FORM, overrides: EMPTY_OVERRIDES },
  } as FormHistory);
  const form = history.present.form;
  const overrides = history.present.overrides;
  const canUndo = history.past.length > 0;

  // Wrapper preserving React.Dispatch<React.SetStateAction<FormState>> API for DesignFormPanel
  const setForm = useCallback<React.Dispatch<React.SetStateAction<FormState>>>((action) => {
    if (typeof action === "function") {
      dispatch({ type: "SET_FN", updater: action });
    } else {
      dispatch({ type: "SET", state: action });
    }
  }, []);
  // EBATT-593 Sprint 3 (D7): the catalogue loads on first entry to equipment mode, never at mount.
  const equipmentCatalogue = useEquipmentCatalogue(form.designMode === "equipment");

  // EBATT-684 (ADR-055 decision 2): the held DC system comes from the project's persisted
  // escalation; the sessionStorage bridge is retired. use3DHydration's restore effect writes a
  // saved designMode, but never over a held "dc".
  const [dcClearedFor, setDcClearedFor] = useState<string | null>(null);
  const dcCleared = project !== null && dcClearedFor === project.id;
  const dcSend = useMemo(() => (dcCleared ? null : dcSendFromProject(project)), [dcCleared, project]);
  const dcHeld = dcSend !== null && form.designMode === "dc";
  const dcAppliedRef = useRef<number | null>(null);
  useEffect(() => {
    if (dcSend === null || dcAppliedRef.current === dcSend.savedAt) return;
    dcAppliedRef.current = dcSend.savedAt; // once per escalation
    const saved = studioSelectionSchema.safeParse(project?.studioSelection).data?.designMode;
    if (saved !== undefined && saved !== "dc") return; // a later save in another mode wins
    // Sprint 4 (§4.8): pre-fill Equipment from the stored productRefs; a saved equipment form wins.
    setForm((prev) => ({
      ...prev,
      designMode: "dc",
      ...(prev.equipment === undefined
        ? equipmentPrefillFromDcResult(project?.dcSystemResult ?? null,
            { hasSelectedBattery: project?.selectedBattery?.batteryId != null }) ?? {}
        : {}),
    }));
    setMode("design");
  }, [dcSend, project?.studioSelection, project?.dcSystemResult, project?.selectedBattery?.batteryId, setForm]);

  // A3: Clear persists — the PATCH also nulls the origin columns, ending the escalation.
  const handleClearDcSystem = useCallback((): void => {
    setDcClearedFor(project?.id ?? null);
    setForm((prev) => ({ ...prev, designMode: "cabinet" }));
    if (project?.dcOrigin) void patchContext({ dcSystemResult: null });
  }, [project?.id, project?.dcOrigin, patchContext, setForm]);

  // Ctrl+Z undo handler — only intercepts when NOT focused on input/textarea/select
  useEffect(() => {
    const handler = (e: KeyboardEvent): void => {
      if (!canUndo) return;
      if (e.key !== "z" || !(e.ctrlKey || e.metaKey) || e.shiftKey) return;
      const tag = document.activeElement?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
      e.preventDefault();
      dispatch({ type: "UNDO" });
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [canUndo]);
  const [cabinets, setCabinets] = useState<CabinetRow[]>([]);
  // EBATT-301 Sprint 4: open-frame rows for the rack-family select (shipped
  // dark; Sprint 5 flipped RACK_MODE_ENABLED on. The partition runs live).
  const [rackFrames, setRackFrames] = useState<CabinetRow[]>([]);
  // EBATT-541: null until the catalog fetch settles (success or failure). That
  // is when use3DHydration applies the saved room and studio selection.
  const [catalog, setCatalog] = useState<StudioCatalogIds | null>(null);
  const [sceneData, setSceneData] = useState<SceneData | null>(null);
  useEffect(() => {
    setSceneData((s) => (s === null || s.ventilationFlowM3h === (ventilationFlow ?? undefined) ? s : { ...s, ventilationFlowM3h: ventilationFlow ?? undefined }));
  }, [sceneData, ventilationFlow]);
  // EBATT-255 Sprint 1: seed camera from initialView deep-link. initialView === "plan"
  // opens the orthographic plan preset; undefined keeps the prior "perspective"/null default.
  const [cameraType, setCameraType] = useState<CameraType>(
    props.initialView === "plan" ? "orthographic" : "perspective",
  );
  const [activePreset, setActivePreset] = useState<CameraPreset | null>(
    props.initialView === "plan" ? getPresetByName("plan") ?? null : null,
  );

  // EBATT-294 Sprint 3: Auto-update toggle. The pref is read in a mount effect
  // rather than a lazy initializer so the SSR pass and the first client render
  // agree — avoids a hydration mismatch on the switch markup.
  const [autoUpdate, setAutoUpdate] = useState(false);
  useEffect(() => { setAutoUpdate(readAutoUpdatePref()); }, []);
  // outputsScene: the last APPLIED layout (manual generate, candidate switch,
  // or explicit "Refresh outputs") — what the BOM renders. outputsStale marks
  // an auto run whose canvas has drifted from it. The DrawingsPanel deliberately
  // stays on live sceneData (spec §2.6 asymmetry).
  const [outputsScene, setOutputsScene] = useState<SceneData | null>(null);
  const [outputsStale, setOutputsStale] = useState(false);

  const handleSceneCommitted = useCallback((scene: SceneData, kind: GenerationRunKind): void => {
    if (kind === "manual") {
      setOutputsScene(scene);
      setOutputsStale(false);
    } else {
      setOutputsStale(true); // outputsScene deliberately untouched
    }
  }, []);

  const handleAutoUpdateToggle = useCallback((): void => {
    setAutoUpdate((prev) => {
      const next = !prev;
      // StrictMode double-invokes the updater — writing the same value twice
      // is idempotent, harmless (spec §4.3).
      writeAutoUpdatePref(next);
      return next;
    });
  }, []);

  const handleRefreshOutputs = useCallback((): void => {
    setOutputsScene(sceneData);
    setOutputsStale(false);
  }, [sceneData]);

  // EBATT-247 Sprint 5: vent-port state + armed placement mode.
  const [ventPorts, setVentPorts] = useState<VentilationPort[]>([]);
  const [placementMode, setPlacementMode] = useState<PlacementMode>(null);
  const seededRef = useRef(false);
  // EBATT-813 (D1): "the ports are still the untouched default" — every edit, add, remove and
  // Auto-place runs through commitPorts, so one flag covers them all.
  const portsTouchedRef = useRef(false);

  // EBATT-311 Sprint 4: walk-through view state (spec §4.6). Entry disarms
  // the vent-port placement mode via onBeforeEnter (spec §4.4).
  const disarmPlacement = useCallback((): void => setPlacementMode(null), []);
  const { walkthroughActive, toggleWalkthrough, exitWalkthrough } = useWalkthroughView({
    cameraType,
    activePreset,
    setCameraType,
    setActivePreset,
    onBeforeEnter: disarmPlacement,
  });

  const stage9Stale = project?.stageStatuses?.[9] === "stale";

  // Workflow state integration (EBATT-051 Sprint 3)
  const { state: wfState, reportResult } = useWorkflowState('3d');
  const [workflowPrePopulated, setWorkflowPrePopulated] = useState(false);
  const wfPopulatedRef = useRef(false);

  // Pre-populate form fields from workflow state
  useEffect(() => {
    // EBATT-206 Sprint 2: ProjectContext wins over legacy hydration sources.
    if (project) return;
    if (!wfState || wfPopulatedRef.current) return;
    // Don't override saved room config (?room= takes priority)
    if (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('room')) return;

    const mapped = mapWorkflowToRoomConfig(wfState);
    if (!mapped) return;

    wfPopulatedRef.current = true;
    setForm((prev) => ({ ...prev, ...mapped }));
    setWorkflowPrePopulated(true);
    setMode('design');
    // setForm is useCallback-stable — included for exhaustive-deps only.
  }, [wfState, project, setForm]);

  // Fetch cabinet catalog on mount.
  // EBATT-301 Sprint 4 (§4.6): fetch the FULL catalog and partition.
  // Partition preserves today's dropdown semantics exactly: the enclosed
  // list is what the previous default-filtered fetch returned
  // (listCabinets openFrame=false, queries.ts L22).
  useEffect(() => {
    fetch("/api/v1/cabinets?is_open_frame=all")
      .then((res) => res.ok ? res.json() : Promise.reject())
      .then((data) => {
        if (data.success && data.result?.cabinets) {
          const rows = data.result.cabinets as CabinetRow[];
          const enclosed = rows.filter((r) => r.is_open_frame !== 1);
          const frames = rows.filter((r) => r.is_open_frame === 1);
          setCabinets(enclosed);
          setRackFrames(frames);
          // Auto-select first enclosed cabinet if none selected
          if (enclosed.length > 0) {
            setForm((prev) => (prev.cabinetId ? prev : { ...prev, cabinetId: enclosed[0].id }));
          }
          setCatalog({ enclosed: enclosed.map((r) => r.id), rackFrames: frames.map((r) => r.id) });
        } else {
          setCatalog(EMPTY_CATALOG);
        }
      })
      .catch((err) => {
        // EBATT-386 Sprint 3: this failure is SWALLOWED and there is NO fallback.
        // The auto-select above needs the very list that just failed, so on
        // failure the cabinet dropdown stays empty and cabinet mode cannot
        // generate. The previous comment claimed a "fallback to auto-select"
        // that does not exist. Logged so the failure is diagnosable rather than
        // invisible (structured console.warn is this repo's logging idiom).
        console.warn(JSON.stringify({
          event: "cabinet_catalog_fetch_failed",
          error: err instanceof Error ? err.message : String(err),
        }));
        setCatalog(EMPTY_CATALOG);
      });
    // setForm is useCallback-stable — included for exhaustive-deps only.
  }, [setForm]);

  // EBATT-253 Sprint 5: PC-hydration + URL/sessionStorage prefill effects
  // extracted into use3DHydration (PC > URL > sessionStorage precedence preserved).
  // Client tests stub use3DHydration as () => {} (client-backcompat pattern), so
  // the result is read falsy-tolerantly, like `regenerating` / `errorCta`.
  const hydration = use3DHydration({
    project, form, setForm, setMode, setHydratedBattery, catalog, holdRestoreRef: saveNowRef,
  });
  const studioRestored = hydration?.studioRestored === true;

  // EBATT-331 Sprint 2: one-shot IEEE 485 → Design Studio battery handoff (reader).
  // PLACEMENT IS LOAD-BEARING: this block MUST follow the use3DHydration() call
  // above so the fire-once re-assert effect below is registered AFTER
  // use3DHydration's ProjectContext effect and therefore runs after it in any
  // shared commit. Unlike the DC bridge (which only writes designMode:"dc", a
  // value use3DHydration's EBATT-541 restore never overwrites), the battery handoff writes
  // batteryWidth/Depth/Height/NominalVoltage/Count — the SAME fields
  // use3DHydration fills from a project's battery snapshot (use3DHydration.ts
  // L110–113). Because ProjectContextProvider hydrates `project` asynchronously
  // (null → activate() network fetch), a fresh /design-studio arrival for a user
  // with an active project resolves `project` in a LATER commit, so the mount-only
  // reader would be silently overwritten by hydration while the chip still claims
  // the IEEE 485 battery (a correctness bug + claim↔effect-parity violation). The
  // fire-once re-assert closes that race; an explicit handoff must win over passive
  // project hydration.
  const [batterySend, setBatterySend] = useState<BatterySendToStudioPayload | null>(null);
  const batterySendRef = useRef<BatterySendToStudioPayload | null>(null);
  const batterySendReassertedRef = useRef(false);

  // Mount-only read-once: apply the handoff's battery-dim fields + switch to design.
  useEffect(() => {
    const payload = readBatterySendPayload();
    if (!payload) return;
    batterySendRef.current = payload;
    setBatterySend(payload);
    setForm((prev) => ({ ...prev, ...batterySendFormFields(payload) }));
    setMode("design");
    // setForm/setMode are stable; the key is read-once-removed on read.
  }, [setForm, setMode]);

  // Fire-once re-assert: the FIRST time the async project resolves (null→project),
  // re-apply the handoff's battery-dim fields so use3DHydration's PC-effect (which
  // writes the SAME fields from the project's battery snapshot, in a LATER commit)
  // cannot overwrite an explicit IEEE 485 handoff. Registered after use3DHydration →
  // runs after its PC-effect in that commit. The batterySendReassertedRef latch fires
  // this exactly once, so a user's own later edits and autosave-driven project patches
  // are untouched. Only battery-dim fields are re-applied (functional update) — room
  // dims and every other hydrated field are preserved.
  useEffect(() => {
    const payload = batterySendRef.current;
    if (!payload || batterySendReassertedRef.current) return;
    if (!project) return; // wait for the async project to land
    batterySendReassertedRef.current = true;
    setForm((prev) => ({ ...prev, ...batterySendFormFields(payload) }));
  }, [project, setForm]);

  const handleClearBatterySend = useCallback((): void => {
    batterySendRef.current = null;
    setBatterySend(null);
  }, []);

  // EBATT-223 Sprint 3: when an active project enters stage <9 with at least
  // one cabinet placement, advance to stage 9. Idempotency comes from the
  // provider's Math.max early-return — re-renders trigger no extra fetches.
  useEffect(() => {
    if (!project) return;
    const placementsLen = Array.isArray(project.cabinetPlacements)
      ? project.cabinetPlacements.length
      : 0;
    if (placementsLen >= 1 && project.stage < 9) {
      void advanceStage(9);
    }
  }, [project, advanceStage]);

  const updateField = useCallback((field: keyof FormState, value: string | number): void => {
    setForm((prev) => ({ ...prev, [field]: value }));
  }, [setForm]);

  // EBATT-813 (D1): seed from the room the form shows (the panel defaults to 5 × 4 m), not a
  // fixed 10 × 8 m room the user never sees. Saved dimensions are the fallback only.
  const projectRoomDims = project?.roomDimensions ?? null;
  const seedRoom = useMemo(
    () => resolveSeedRoom(
      { roomLength: form.roomLength, roomWidth: form.roomWidth, roomHeight: form.roomHeight },
      projectRoomDims,
    ),
    [form.roomLength, form.roomWidth, form.roomHeight, projectRoomDims],
  );

  // EBATT-813 (D1): persisted ports win and are never reseeded over. With nothing saved, the default
  // seed follows the shown room until the user touches the ports.
  useEffect(() => {
    if (!project) return;
    const persisted = (project.ventPorts as VentilationPort[]) ?? [];
    if (persisted.length) {
      // A1: shown exactly as stored — never clamped on load. On the render where `project` first
      // arrives the form still holds INITIAL_FORM (5 × 4 m) while the saved room may be larger
      // (use3DHydration writes the saved room in its own effect), so clamping here would damage a
      // correctly saved port. The next commit clamps (commitPorts); the drawings boundary already
      // clamps (Sprint 1).
      if (!seededRef.current) {
        seededRef.current = true;
        setVentPorts(persisted);
      }
      return;
    }
    // A2: nothing persisted and the default untouched → follow the shown room.
    if (portsTouchedRef.current) return;
    seededRef.current = true;
    const seeded = clampVentPorts(autoPlacePorts(seedRoom, "port"), seedRoom);
    setVentPorts((prev) => (sameVentPorts(prev, seeded) ? prev : seeded));
  }, [project, seedRoom]);

  // EBATT-247 Sprint 5: persist (debounced) + mirror into the scene on every
  // port change. Stage reads ports from sceneData.ventPorts, so the mirror is
  // what makes markers (and wall-pick id generation) track the panel state.
  // EBATT-813 (D1): every commit is clamped against the scene's room (or the seed room before a
  // scene exists), so a typed or placed offset can never leave the wall the panel shows.
  const commitPorts = useCallback((next: VentilationPort[]): void => {
    portsTouchedRef.current = true;
    const room = sceneData?.room ?? seedRoom;
    const clamped = clampVentPorts(next, room);
    setVentPorts(clamped);
    setSceneData((s) => (s ? { ...s, ventPorts: clamped } : s));
    if (project) {
      patchContextDebounced(buildVentPortsPatch({
        ventPorts: clamped,
        priorStage: project.stage,
      }));
    }
  }, [project, patchContextDebounced, sceneData, seedRoom]);

  // EBATT-251 Sprint 4: mirror the transient H2 grid into the scene the same way
  // commitPorts mirrors ports — this is what makes the Sprint-1 floor overlay paint.
  const handleH2Grid = useCallback((grid: ConcentrationGrid | null): void => {
    setSceneData((s) => (s ? { ...s, h2Grid: grid ?? undefined } : s));
  }, []);

  // EBATT-251 Sprint 4: explicit Save. EBATT-549 (#1140): the panel shows "saved" only when
  // this resolves, so a save that did not reach the project rejects with the reason.
  const handleSafetySave = useCallback(
    async (
      h2: H2VisualizationResult | null,
      vent: VentilationDesignResult | null,
    ): Promise<void> => {
      if (!project) throw new Error("Attach a project to save.");
      const saved = await patchSettled(
        patchContext,
        buildSafetyVentilationPatch({
          h2ZoneResult: h2,
          ventilationResult: vent,
          priorStage: project.stage,
        }),
      );
      if (!saved) throw new Error("Not saved to the project. Please try again.");
      await advanceStage(9);
    },
    [project, patchContext, advanceStage],
  );

  const handleArmPlacement = useCallback((type: Exclude<PlacementMode, null>): void => {
    // Re-clicking the armed button disarms (matches the panel's aria-pressed affordance).
    setPlacementMode((prev) => (prev === type ? null : type));
  }, []);

  const handleAutoPlace = useCallback((): void => {
    commitPorts(autoPlacePorts(sceneData?.room ?? seedRoom, "port"));
  }, [sceneData, seedRoom, commitPorts]);

  const handleWallPick = useCallback((port: VentilationPort): void => {
    setPlacementMode(null);
    commitPorts([...ventPorts, port]);
  }, [ventPorts, commitPorts]);

  const handleUpdatePort = useCallback(
    (id: string, patch: Partial<Pick<VentilationPort, "offset" | "heightM" | "airflow">>): void => {
      commitPorts(ventPorts.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    },
    [ventPorts, commitPorts],
  );

  const handleDeletePort = useCallback((id: string): void => {
    commitPorts(ventPorts.filter((p) => p.id !== id));
  }, [ventPorts, commitPorts]);

  /** Clearances derived from form state with fallback to defaults. */
  const currentClearances = useMemo(() => ({
    rear: parseFloat(form.rearClearance) || STUDIO_DEFAULT_REAR_MM,
    side: parseFloat(form.sideClearance) || STUDIO_DEFAULT_SIDE_MM,
    above_terminals: parseFloat(form.terminalClearance) || DEFAULT_CLEARANCES.above_terminals,
    between_blocks: parseFloat(form.betweenBlocks) || DEFAULT_CLEARANCES.between_blocks,
    shelf_thickness: parseFloat(form.shelfThickness) || DEFAULT_CLEARANCES.shelf_thickness,
    between_cabinets: DEFAULT_CLEARANCES.between_cabinets,
  }), [form.rearClearance, form.sideClearance, form.terminalClearance, form.betweenBlocks, form.shelfThickness]);

  /**
   * EBATT-405 Sprint 3: the project's accepted DC system (`dcSystemResult`,
   * migration 0070) resolved to a real charger enclosure envelope. Null when
   * the project has none, is not loaded, or the snapshot fails the resolver's
   * slice validation — in which case cabinet mode keeps today's clone exactly.
   * Memoised on the raw snapshot so a stable project does not hand the
   * generation hook a fresh object every render.
   */
  const chargerEnvelope = useMemo(
    () => resolveChargerEnvelope(project?.dcSystemResult ?? null),
    [project?.dcSystemResult],
  );

  /** Build a CabinetTemplate from custom form fields. */
  const customCabinetTemplate = useMemo((): CabinetTemplate | null => {
    const w = parseFloat(form.customCabinetWidth);
    const d = parseFloat(form.customCabinetDepth);
    const h = parseFloat(form.customCabinetHeight);
    const wt = parseFloat(form.customWallThickness);
    const comp = parseInt(form.customCompartments, 10) || 1;
    if ([w, d, h, wt].some((v) => isNaN(v) || v <= 0)) return null;
    return {
      name: `Custom (${w}×${d}×${h})`,
      type: h >= 1000 ? "floor_standing" : "wall_mount",
      width: w, depth: d, height: h, wall_thickness: wt,
      compartments: comp,
    };
  }, [form.customCabinetWidth, form.customCabinetDepth, form.customCabinetHeight, form.customWallThickness, form.customCompartments]);

  /** CabinetTemplate derived from selected D1 cabinet or custom dimensions for LayoutPreview. */
  const effectiveCabinet = useMemo(() => {
    if (form.cabinetMode === "custom") return customCabinetTemplate;
    const cab = cabinets.find((c) => c.id === form.cabinetId);
    return cab ? cabinetRowToTemplate(cab) : null;
  }, [form.cabinetMode, cabinets, form.cabinetId, customCabinetTemplate]);

  /** Battery dimensions for LayoutPreview, or null if invalid. */
  const batteryDims = useMemo(() => {
    const w = parseFloat(form.batteryWidth);
    const h = parseFloat(form.batteryHeight);
    const d = parseFloat(form.batteryDepth);
    if (isNaN(w) || isNaN(h) || isNaN(d) || w <= 0 || h <= 0 || d <= 0) return null;
    return { width: w, height: h, depth: d };
  }, [form.batteryWidth, form.batteryHeight, form.batteryDepth]);

  /** System voltage computed from batteryCount × nominalVoltage. */
  const computedSystemVoltage = useMemo(() => {
    const count = parseInt(form.batteryCount, 10) || 0;
    const nomV = parseFloat(form.batteryNominalVoltage) || 0;
    return Math.round(count * nomV);
  }, [form.batteryCount, form.batteryNominalVoltage]);

  // EBATT-309: the single derivation point (§2.3). Overrides reapply by rackId
  // (dead ids prune silently, §2.4); compliance recomputes client-side. When no
  // override matches, applyOverridesToScene returns sceneData by reference —
  // the un-dragged studio renders byte-identical scenes.
  const effectiveScene = useMemo(
    () => (sceneData ? applyOverridesToScene(sceneData, overrides, computedSystemVoltage) : null),
    [sceneData, overrides, computedSystemVoltage],
  );

  // EBATT-322 Sprint 3: focus the Outputs/Drawings area when deep-linked via
  // ?panel=drawings. Guarded one-shot — fires once, the first time the drawings
  // block is actually mounted (which needs a generated layout). No layout yet →
  // drawingsRef.current is null → safe no-op. effectiveScene is the re-trigger
  // dependency: when a layout is generated it flips non-null, the block mounts,
  // this effect re-runs, and the one-shot scroll fires.
  const drawingsRef = useRef<HTMLDivElement | null>(null);
  const didScrollToDrawingsRef = useRef(false);
  useEffect(() => {
    if (props.initialPanel !== "drawings") return;
    if (didScrollToDrawingsRef.current) return;
    const el = drawingsRef.current;
    if (!el) return; // drawings block not mounted (no layout yet) → safe no-op
    didScrollToDrawingsRef.current = true;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [props.initialPanel, effectiveScene]);

  const handlePlacementCommit = useCallback(
    (rackId: string, entry: PlacementOverrideEntry): void => {
      dispatch({ type: "SET_OVERRIDES", overrides: { ...overrides, [rackId]: entry } });
    },
    [overrides],
  );

  const handleResetPlacements = useCallback((): void => {
    dispatch({ type: "SET_OVERRIDES", overrides: EMPTY_OVERRIDES });
  }, []);

  const overridesHydratedRef = useRef(false);
  const lastPatchedOverridesRef = useRef<PlacementOverrides>(EMPTY_OVERRIDES);

  // EBATT-309: persist on every overrides change — drag commit, undo, reset —
  // via the commitPorts debounced-patch pattern. Identity compare: EMPTY_OVERRIDES
  // is the reducer's initial object, so mount never fires a patch.
  // Declared BEFORE the hydration effect (plan D1) — same-commit ordering;
  // hydration's pre-arm must not race a stale-closure persist run.
  useEffect(() => {
    if (!project) return;
    if (lastPatchedOverridesRef.current === overrides) return;
    // EBATT-612: on the project's first arrival the save-now patch carries the overrides.
    if (saveNowRef.current && !overridesHydratedRef.current) { lastPatchedOverridesRef.current = overrides; return; }
    lastPatchedOverridesRef.current = overrides;
    patchContextDebounced({
      placementOverrides:
        Object.keys(overrides).length > 0 ? { version: 1, entries: overrides } : null,
    });
  }, [overrides, project, patchContextDebounced]);

  // EBATT-309: one-shot hydration (EBATT-296 restoreConsumedRef pattern).
  // Pre-arms the persist ref BEFORE dispatch so hydration never echoes a PATCH.
  useEffect(() => {
    if (overridesHydratedRef.current || !project) return;
    overridesHydratedRef.current = true;
    if (saveNowRef.current) return; // EBATT-612: the screen's overrides win
    const parsed = placementOverridesSchema.safeParse(project.placementOverrides);
    if (!parsed.success) return; // NULL column / legacy / malformed ⇒ no overrides
    lastPatchedOverridesRef.current = parsed.data.entries;
    dispatch({ type: "HYDRATE_OVERRIDES", overrides: parsed.data.entries });
  }, [project]);

  // EBATT-612: release the save-now hold in the commit after the dialog closes. Declared
  // after every gated effect (use3DHydration, the overrides persist/hydrate), so the commit
  // that first carries the attached project runs them while the hold is still set.
  const [holdRelease, setHoldRelease] = useState(0);
  useEffect(() => {
    if (holdRelease > 0) saveNowRef.current = null;
  }, [holdRelease]);

  /** Returns CabinetTemplate from selected D1 cabinet or custom dims, or undefined for auto-select fallback. */
  const getSelectedCabinetTemplate = useCallback((): CabinetTemplate | undefined => {
    if (form.cabinetMode === "custom") return customCabinetTemplate ?? undefined;
    const cab = cabinets.find((c) => c.id === form.cabinetId);
    return cab ? cabinetRowToTemplate(cab) : undefined;
  }, [form.cabinetMode, cabinets, form.cabinetId, customCabinetTemplate]);

  const getSelectedCabinet = useCallback((): CabinetRow | null => {
    if (form.cabinetMode === "custom") return null;
    return cabinets.find((c) => c.id === form.cabinetId) ?? null;
  }, [form.cabinetMode, cabinets, form.cabinetId]);

  // EBATT-541 (P09, #1131): a reopen redraws the saved layout by running the
  // generate path once on the restored inputs. The optimizer is deterministic and
  // the EBATT-296 index restore picks the saved candidate, so the redraw is the
  // saved layout whenever the inputs match; samePlacements checks that. The run
  // writes nothing: its commit's patch is captured here, never sent.
  const restoringRef = useRef(false);
  const restoredPlacementsRef = useRef<unknown>(null);
  const [restoreDiffers, setRestoreDiffers] = useState(false);
  // EBATT-608 / EBATT-817: why the saved layout was not redrawn (redrawDecision's notice, shown in every mode).
  const [restoreBlocked, setRestoreBlocked] = useState<string | null>(null);
  // EBATT-549 (#1140): this page's own layout save — the chip reports it, never Boolean(project).
  const [layoutSave, setLayoutSave] = useState<PageSave | null>(null);
  const patchLayout = useCallback((patch: ProjectContextPatch): void => {
    if (restoringRef.current) {
      restoredPlacementsRef.current = patch.cabinetPlacements ?? null;
      return;
    }
    if (patch.cabinetPlacements) { setRestoreDiffers(false); setRestoreBlocked(null); } // the user's own layout is being saved
    // EBATT-549: useLayoutGeneration patches only with a project (useLayoutGeneration.ts:409,694,984,1184).
    const projectId = project?.id ?? "";
    setLayoutSave({ projectId, state: "saving" });
    queueWithTopology(patch, (ok) => setLayoutSave({ projectId, state: ok ? "saved" : "failed" }));
  }, [project?.id, queueWithTopology]);
  const layoutSaveHere = layoutSave && layoutSave.projectId === project?.id ? layoutSave.state : null;
  // EBATT-652 (#1656, D2): a landed save of a battery below the project's design life warns; it never blocks.
  const lifeWarning = useDesignLifeWarning(layoutSaveHere === "saved", project, form.batteryId);

  // EBATT-605: useLayoutGeneration restored (scene) or cleared (null) the design on
  // a segment switch. A switch writes nothing to the project (spec §2.3 D2): the
  // overrides swap is pre-armed like hydration (no PATCH), and the save chip and the
  // redraw notice, which described the outgoing design, are reset. A restore has
  // already synced the BOM through onSceneCommitted; a clear empties it.
  const handleModeSwitched = useCallback(
    (scene: SceneData | null, nextOverrides: PlacementOverrides | null): void => {
      if (!scene) {
        setOutputsScene(null);
        setOutputsStale(false);
      }
      setLayoutSave(null);
      setRestoreDiffers(false);
      if (nextOverrides) {
        lastPatchedOverridesRef.current = nextOverrides;
        dispatch({ type: "HYDRATE_OVERRIDES", overrides: nextOverrides });
      }
    },
    [],
  );

  // EBATT-588 Sprint 3 (#1361): the saved candidate index is UNKNOWN (undefined)
  // while the project loads, so a Generate that commits first does not spend the
  // EBATT-296 one-shot (the hook restores it late). "idle" + a ?projectId= URL is
  // the first render, before the provider's mount effect starts the load. A
  // status of undefined (test mocks) or "error" is not pending: null = known.
  const projectPending =
    projectStatus === "loading"
    || (projectStatus === "idle" && project === null && typeof window !== "undefined"
      && new URLSearchParams(window.location.search).has("projectId"));

  // EBATT-253 Sprint 5: layout generation (handleGenerate / handleResyncTopology /
  // handleCandidateSwitch + their result/selectedIndex/loading/error state)
  // extracted into useLayoutGeneration. Shared scene/camera state stays here and
  // is threaded in via setters.
  const {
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
    // EBATT-386 Sprint 3: both may be `undefined` under the EBATT-255 back-compat
    // hook mock (client-backcompat.test.tsx returns 7 keys) — falsy-tolerant use
    // only, exactly like `regenerating` below.
    errorCta,
    anonQuota,
  } = useLayoutGeneration({
    form,
    project,
    patchContextDebounced: patchLayout, // EBATT-541: drops the restore run's patch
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
    onSceneCommitted: handleSceneCommitted,
    // EBATT-296: seed the one-shot restore of the persisted candidate choice
    // (undefined while the project loads — EBATT-588 Sprint 3).
    persistedCandidateIndex: projectPending ? undefined : project?.selectedCandidateIndex ?? null,
    // EBATT-301 Sprint 5 (P10): open-frame rows for the rack generate path.
    rackFrames,
    // EBATT-593 Sprint 6: the equipment catalogue rows (read through a ref in the hook).
    equipmentComponents: equipmentCatalogue.components,
    // EBATT-684: the held DC system, derived from the project above.
    dcSend,
    // EBATT-405 Sprint 3: real charger enclosure dims for the CHG-1 slot.
    chargerEnvelope,
    // EBATT-588 (#1361): the same flag stops the restore run consuming the
    // EBATT-296 one-shot, so the first Generate after a reopen keeps the saved card.
    restoringRef,
    // EBATT-605: the live overrides (read at switch time) and the switch callback.
    placementOverrides: overrides,
    onModeSwitched: handleModeSwitched,
  });

  // EBATT-612: "Save to a project" writes the layout on screen to the project the dialog
  // resolves. The patch is built from this click's render (what is drawn) and sent by
  // explicit id, the B1-safe persistToProject pattern (BatterySearchClient.tsx:423-450): in
  // the tick after attach, patchContext still closes over the null project. activate() then
  // refreshes the provider's copy. Nothing drawn: attach only (EBATT-549).
  const onSaveClick = (): void => {
    const patch = dist.carry(buildSaveNowPatch(
      { result: mode === "design" ? result : null, selectedIndex }, form, currentClearances, overrides,
    ));
    saveNowRef.current = patch; // holds the attach-time restore (use3DHydration, overrides)
    pending.requestSave(async (projectId) => {
      if (!patch) return;
      const saving: PageSave = { projectId, state: "saving" };
      setLayoutSave(saving);
      const ok = await fetch(`/api/v1/projects/${encodeURIComponent(projectId)}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(patch),
      }).then(
        async (res) => res.ok && ((await res.json().catch(() => null)) as { success?: boolean } | null)?.success === true,
        () => false, // a thrown request is a failed save (EBATT-549)
      );
      if (ok) await activate(projectId).catch(() => undefined); // stored either way
      // Only this save's own "saving" settles: a newer page save keeps its state.
      setLayoutSave((s) => (s === saving ? { projectId, state: ok ? "saved" : "failed" } : s));
    });
  };
  const closeAttach = (): void => {
    setHoldRelease((n) => n + 1); // Cancel, or the end of pick(): later activations hydrate as before
    pending.cancelAttach();
  };

  // EBATT-541: a layout saved from a DC system needs the held DC system to redraw.
  const savedDcLayout =
    project != null && !dcSend
    && Array.isArray(project.cabinetPlacements) && project.cabinetPlacements.length > 0
    && studioSelectionSchema.safeParse(project.studioSelection).data?.designMode === "dc";

  const restoreStartedRef = useRef(false);
  useEffect(() => {
    if (!studioRestored || restoreStartedRef.current || !project) return;
    // EBATT-608: a layout saved in equipment mode waits for the catalogue the restored mode loads.
    const equipmentRedraw = equipmentRedrawDecision(project.studioSelection, form, equipmentCatalogue);
    if (equipmentRedraw?.kind === "wait") return;
    restoreStartedRef.current = true; // evaluated once per mount, once the inputs can be checked
    const saved = project.cabinetPlacements;
    const inputsOk = equipmentRedraw ? equipmentRedraw.kind === "run"
      : form.designMode === "cabinet" ? validateDesignForm(form).ok
        : form.designMode === "rack" ? validateRackDesignForm(form).ok
          : false;
    const hasWorkflowParam = new URLSearchParams(window.location.search).has("workflow");
    // EBATT-817: the skip reasons, their order and their sentences live in redrawDecision (./redraw-notice.ts).
    if (!Array.isArray(saved) || saved.length === 0) return; // nothing saved: nothing to explain
    const decision = redrawDecision({
      savedDcLayout, dcHeld, batteryHandoff: Boolean(batterySend),
      workflow: Boolean(wfState) || hasWorkflowParam, alreadyDrawn: result != null,
      inputsChecked: equipmentRedraw != null ? form.designMode === "equipment" : form.designMode === "cabinet" || form.designMode === "rack",
      inputsValid: inputsOk,
      equipmentNotice: equipmentRedraw?.kind === "blocked" ? equipmentRedraw.notice : null,
    });
    if (!decision.run) {
      if (decision.notice !== null) setRestoreBlocked(decision.notice);
      return;
    }
    restoringRef.current = true;
    restoredPlacementsRef.current = null;
    // Promise.resolve: client tests stub handleGenerate with a bare vi.fn().
    void Promise.resolve(handleGenerate()).finally(() => {
      restoringRef.current = false;
      const recomputed = restoredPlacementsRef.current;
      if (recomputed === null) return; // aborted by a Generate click, failed, or no candidate
      setRestoreDiffers(!samePlacements(saved, recomputed));
      // The manual prelude reset the camera; keep the ?view=plan deep link.
      if (props.initialView === "plan") {
        setCameraType("orthographic");
        setActivePreset(getPresetByName("plan") ?? null);
      }
    });
  }, [studioRestored, project, form, savedDcLayout, dcHeld, batterySend, wfState, handleGenerate,
      props.initialView, result, equipmentCatalogue]);

  // EBATT-386 Sprint 3: tell a signed-out visitor how many free layouts remain
  // BEFORE they click Generate. Role is irrelevant here — only signed-in vs not.
  // `loading` is excluded so a signed-in visitor never flashes the anon copy.
  const { state: authState, user: authUser } = useAdminAuth();
  const isAnonymous = authState !== "loading" && authUser === null;
  const anonFreeUsesNote: string | null = !isAnonymous
    ? null
    : anonQuota
      ? `${anonQuota.remaining} of ${anonQuota.limit} free layouts left. Sign in for unlimited.`
      : `Free for ${ANON_CALC_FREE_USES_BY_SCOPE.spatial} layouts.`;

  const handlePresetSelect = useCallback(
    (preset: CameraPreset): void => {
      // EBATT-311: explicit new-view intent supersedes restore (spec §3 step 6).
      if (walkthroughActive) exitWalkthrough(false);
      setActivePreset(preset);
      const newType: CameraType = preset.orthographic ? "orthographic" : "perspective";
      setCameraType(newType);
    },
    [walkthroughActive, exitWalkthrough],
  );

  const processedFixtureData = mode === "fixtures"
    ? processBatterySystemData(fixtures[selectedFixture] as unknown as UnprocessedBatterySystemData)
    : undefined;

  // EBATT-441 Sprint 7. `ieee485Result` is typed `unknown` on the project context;
  // narrow with the established ad-hoc all-optional cast idiom
  // (calculator-hydrate.ts:309, :387-389, :517-519). Since Sprint 4 the persisted
  // blob carries `voltageWindow` verbatim (hydrate.ts:33, :192). Every field is
  // optional and guarded, so a shape mismatch or a pre-Sprint-4 project yields
  // `undefined` → today's exact "by vendor" output, never a wrong number.
  const bomVoltageWindow = ((): BomVoltageWindow | undefined => {
    const vw = (
      project?.ieee485Result as {
        voltageWindow?: {
          basis?: { cells?: number };
          inputs?: { endOfDischargeVoltage?: number; equalizeVoltage?: number | null };
        } | null;
      } | null | undefined
    )?.voltageWindow;
    const eodv = vw?.inputs?.endOfDischargeVoltage;
    const cells = vw?.basis?.cells;
    if (eodv == null || cells == null) return undefined;
    return { eodvVpc: eodv, equalizeVpc: vw?.inputs?.equalizeVoltage ?? null, cells };
  })();

  // EBATT-767 (OD-3): the drawings block's gate, so sceneToRoomPlan runs exactly when it did inline. Not memoised:
  // DrawingsPanel's `room` identity follows each render, as before.
  const drawingRoom = mode === "design" && effectiveScene && effectiveScene.cabinets.length > 0 && project
    ? drawingRoomOf(effectiveScene, computedSystemVoltage, ventilationFlow) : null;

  return (
    <div className="min-h-screen bg-slate-950 text-white">
      {/* Workflow progress bar (EBATT-051 Sprint 6 — replaces Sprint 3 inline bar) */}
      {wfState?.workflowId && (
        <WorkflowProgressBar workflowId={wfState.workflowId} />
      )}

      <div className="px-4 py-4 border-b border-slate-800">
        <div className="max-w-7xl mx-auto flex items-center justify-between flex-wrap gap-4">
          <h1 className="text-xl font-bold">3D Battery Room</h1>
          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={() => setMode("design")}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                mode === "design"
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              Design Room
            </button>
            <button
              onClick={() => setMode("fixtures")}
              className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${
                mode === "fixtures"
                  ? "bg-emerald-600 text-white"
                  : "bg-slate-800 text-slate-400 hover:text-slate-200"
              }`}
            >
              Demo Fixtures
            </button>
            {canUndo && (
              <span className="text-xs text-slate-500 ml-2">Ctrl+Z to undo</span>
            )}
            {/* EBATT-549 (#1140): the chip reports this page's own layout save. With a
                project and no save yet there is nothing to report, so no chip. */}
            {(!project || layoutSaveHere === "saving" || layoutSaveHere === "saved") && (
              <SaveChip
                saved={layoutSaveHere === "saved"}
                saving={layoutSaveHere === "saving"}
                projectName={project?.name ?? null}
                projectId={project?.id ?? null}
                saveLabel="Attach a project to save"
                onSave={onSaveClick}
                testId="studio-save-chip"
              />
            )}
            {project && layoutSaveHere === "failed" && (
              <span role="alert" data-testid="studio-save-failed" className="text-xs text-red-400">
                Layout not saved to {project.name || "the project"}. Generate it again to retry.
              </span>
            )}
            {lifeWarning && (
              <span role="status" data-testid="studio-design-life-warning" className="text-xs text-amber-400">
                {lifeWarning}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* EBATT-331 Sprint 2 — arrival confirmation chip for a battery handed off
          from the IEEE 485 sizing calculator. Guarded on the design view so it is
          visible on arrival; Dismiss clears the chip without altering the form. */}
      {batterySend && mode === "design" && (
        <div className="px-4 pt-3">
          <div className="max-w-7xl mx-auto">
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200">
              <span>
                Battery from IEEE 485 sizing: {batterySend.battery.model} ·{" "}
                {batterySend.battery.count} blocks
              </span>
              <button
                onClick={handleClearBatterySend}
                className="text-emerald-300/70 hover:text-emerald-200"
              >
                Dismiss
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-col lg:flex-row">
        {/* Side panel */}
        <div className="w-full lg:w-80 lg:min-w-[320px] border-b lg:border-b-0 lg:border-r border-slate-800 p-4 space-y-4 overflow-y-auto lg:max-h-[calc(100vh-130px)]">
          {mode === "fixtures" ? (
            <div>
              <label htmlFor="fixture-select" className="block text-xs text-slate-400 mb-1">
                Fixture
              </label>
              <select
                id="fixture-select"
                value={selectedFixture}
                onChange={(e) => setSelectedFixture(e.target.value as FixtureKey)}
                className="w-full bg-slate-800 border border-slate-600 text-slate-200 rounded-lg px-3 py-2 text-sm min-h-[44px] focus:ring-2 focus:ring-violet-500 focus:border-violet-500"
              >
                {(Object.keys(fixtures) as FixtureKey[]).map((key) => (
                  <option key={key} value={key}>{fixtureLabels[key]}</option>
                ))}
              </select>
            </div>
          ) : (
            <>
              {/* EBATT-251/628: the sidebar tab rail, one button per StudioSidebar.tsx STUDIO_SIDEBAR_TABS entry. Only
                  present when mode !== "fixtures"; distinct from the `mode` toggle. */}
              <StudioSidebarTabs tab={sidebarTab} onTab={setSidebarTab} />

              {sidebarTab === "safety" ? (
                sceneData && (
                  <SafetyVentilationPanel
                    room={sceneData.room}
                    ports={ventPorts}
                    scene={effectiveScene ?? sceneData}
                    h2VentResult={project?.h2VentResult ?? null}
                    temperatureRangeC={project?.temperatureRangeC ?? null}
                    onH2Grid={handleH2Grid}
                    onSave={handleSafetySave}
                  />
                )
              ) : sidebarTab === "design" ? (
              <>
              <DesignFormPanel
                form={form}
                updateField={updateField}
                setForm={setForm}
                hydratedBattery={hydratedBattery}
                cabinets={cabinets}
                getSelectedCabinet={getSelectedCabinet}
                effectiveCabinet={effectiveCabinet}
                batteryDims={batteryDims}
                currentClearances={currentClearances}
                computedSystemVoltage={computedSystemVoltage}
                loading={loading}
                handleGenerate={handleGenerate}
                workflowPrePopulated={workflowPrePopulated}
                rackFrames={rackFrames}
                rackConfigs={rackConfigs}
                rackConfigIndex={rackConfigIndex}
                onRackConfigSwitch={handleRackConfigSwitch}
                dcSend={dcSend}
                onClearDcSystem={handleClearDcSystem}
                anonFreeUsesNote={anonFreeUsesNote}
                equipmentCatalogue={equipmentCatalogue}
                equipmentModeEnabled={props.equipmentModeEnabled}
                cabinetCataloguePending={catalog === null}
              />

              {/* EBATT-294 Sprint 3: Auto-update toggle (default OFF, persisted
                  per-browser via localStorage). Drives the hook's debounced,
                  camera-preserving auto-regenerate path. `regenerating` may be
                  undefined under the EBATT-255 back-compat mock — falsy-tolerant
                  use only. */}
              <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <span id="auto-update-label" className="text-sm font-medium text-slate-200">
                    Auto-update
                  </span>
                  <div className="flex items-center gap-2">
                    {regenerating && (
                      <span className="text-xs text-slate-400">Updating layout…</span>
                    )}
                    <button
                      type="button"
                      role="switch"
                      aria-checked={autoUpdate}
                      aria-labelledby="auto-update-label"
                      onClick={handleAutoUpdateToggle}
                      className={`relative h-6 w-11 shrink-0 rounded-full transition-colors ${
                        autoUpdate ? "bg-emerald-600" : "bg-slate-700"
                      }`}
                    >
                      <span
                        className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white transition-transform ${
                          autoUpdate ? "translate-x-5" : "translate-x-0"
                        }`}
                      />
                    </button>
                  </div>
                </div>
                <p className="mt-1 text-xs text-slate-500">
                  Regenerate on input changes (keeps camera)
                </p>
              </div>

              {/* EBATT-247 Sprint 5: vent-port editing. Gated on a generated
                  scene (F5.C) — placement and auto-place act on the scene room,
                  and the journey lists the panel after Generate Layout. */}
              {sceneData && (
                <LazyVentPortPanel
                  ports={ventPorts}
                  placementMode={placementMode}
                  onArm={handleArmPlacement}
                  onAutoPlace={handleAutoPlace}
                  onUpdate={handleUpdatePort}
                  onDelete={handleDeletePort}
                  ventilationFlowM3h={ventilationFlow}
                />
              )}

              {/* EBATT-248 Sprint 5: stage-9 staleness banner */}
              {stage9Stale && (
                <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3 text-sm text-amber-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <div>
                    <p>Sizing or battery selection changed — re-sync topology.</p>
                    <button
                      onClick={handleResyncTopology}
                      disabled={loading}
                      className="mt-2 rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-500 disabled:opacity-50 transition-colors"
                    >
                      Re-sync topology
                    </button>
                  </div>
                </div>
              )}

              {error && (
                <div key={error} role="alert" ref={scrollErrorIntoView} className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  {/* EBATT-386 Sprint 3: the bare <span>{error}</span> is kept so
                      existing assertions on error text are unaffected; the CTA is
                      appended only when the hook supplied one. */}
                  <div>
                    <span>{error}</span>
                    {errorCta && (
                      <Link
                        href={errorCta.href}
                        className="ml-2 underline underline-offset-2 font-medium text-red-200 hover:text-white transition-colors"
                      >
                        {errorCta.label}
                      </Link>
                    )}
                  </div>
                </div>
              )}

              {sceneData?.batteryOverflow && (
                <div className="rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-300 flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" />
                  <div>
                    <p className="font-medium">
                      Only {sceneData.batteryOverflow.placed} of {sceneData.batteryOverflow.requested} batteries shown — room too small for {sceneData.batteryOverflow.requested} racks with {sceneData.cabinets.some((c) => c.enclosed) ? "front working space" : "IEEE 484 clearances"}.
                    </p>
                    <p className="mt-1 text-red-300/80">
                      {sceneData.cabinets.length} rack positions fit ({sceneData.batteryOverflow.maxPerCabinet} per cabinet × {sceneData.cabinets.length} racks = {sceneData.batteryOverflow.maxPerCabinet * sceneData.cabinets.length} max).
                      Increase room dimensions or reduce battery count to {sceneData.batteryOverflow.placed}.
                    </p>
                  </div>
                </div>
              )}

              {/* EBATT-253 Sprint 5: candidate/results sidebar extracted into
                  LayoutResultsPanel (returns null until a result is available).
                  EBATT-989 A3: it is lazy, so it must not mount on first view —
                  `loading` stays in the gate so a manual Generate does not unmount
                  an open "Show all" list while the new result is pending. */}
              <StudioOutputsSection>
                {(loading || result !== null) && (
                  <LazyLayoutResultsPanel
                    result={result}
                    selectedIndex={selectedIndex}
                    onCandidateSwitch={handleCandidateSwitch}
                    room={sceneData?.room ?? null}
                    roomAnalysisHidden={sceneData?.equipmentRack !== undefined}
                  />
                )}
              </StudioOutputsSection>
              </>
              ) : <DistributionTab dist={dist} />}
            </>
          )}
        </div>

        {/* 3D Canvas */}
        {/* EBATT-558 (#1237): min-w-0 + overflow-hidden keep the canvas column inside the viewport. */}
        <div className="flex-1 min-w-0 flex flex-col" style={{ height: "calc(100vh - 130px)" }}>
          {/* EBATT-309: manual-placements chip (E2E DOM hook). Gated on design
              mode — the column is shared with Demo Fixtures, where "manually
              positioned" would claim an effect the fixture scene doesn't have. */}
          {mode === "design" && Object.keys(overrides).length > 0 && (
            <div
              data-testid="manual-placements-chip"
              className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-sky-500/20 bg-sky-500/5 px-3 py-2 text-xs text-sky-300"
            >
              <span>
                {Object.keys(overrides).length} unit(s) manually positioned — drag to adjust, Ctrl+Z to undo.
              </span>
              <button
                onClick={handleResetPlacements}
                className="shrink-0 rounded bg-sky-600 px-2 py-1 font-medium text-white hover:bg-sky-500 transition-colors"
              >
                Reset positions
              </button>
            </div>
          )}
          {mode === "design" && restoreDiffers && (
            <div
              data-testid="restore-differs-notice"
              className="mb-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-300"
            >
              This layout was recomputed from the saved inputs and differs from the layout saved on the project.
              It has not been saved. Click Generate Layout to save it.
            </div>
          )}
          {mode === "design" && restoreBlocked && (
            <div
              data-testid="restore-blocked-notice" role="status"
              className="mb-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-300"
            >
              {restoreBlocked}
            </div>
          )}
          <div className="min-h-0 flex-1 overflow-hidden">
          {mode === "fixtures" ? (
            <BatterySceneCanvas
              data={processedFixtureData}
              cameraType={cameraType}
              activePreset={activePreset}
              onPresetSelect={handlePresetSelect}
            />
          ) : effectiveScene ? (
            <BatterySceneCanvas
              sceneData={effectiveScene}
              cameraType={cameraType}
              activePreset={activePreset}
              onPresetSelect={handlePresetSelect}
              placementMode={placementMode}
              onWallPick={handleWallPick}
              systemVoltage={computedSystemVoltage}
              onPlacementCommit={handlePlacementCommit}
              walkthroughActive={walkthroughActive}
              onToggleWalkthrough={toggleWalkthrough}
              // D6: inline wrapper — WalkthroughControls' zero-arg onExit() must
              // never forward a truthy first arg into the restore parameter.
              onWalkthroughExit={() => exitWalkthrough()}
              dxfProjectId={project?.id ?? null}
            />
          ) : (
            <div className="h-full flex items-center justify-center bg-slate-900/50 text-slate-500 text-sm">
              {restoreBlocked
                ? "No layout is drawn yet."
                : <>Enter room and battery dimensions, then click &quot;Generate Layout&quot;</>}
            </div>
          )}
          </div>
        </div>
      </div>

      {/* Bill of Materials — renders below canvas when design data available.
          EBATT-294 Sprint 3: frozen at the last APPLIED layout (outputsScene);
          auto runs flag staleness via the chip instead of churning the table.
          Gate equivalence: every path that un-nulls sceneData also fires
          onSceneCommitted, so the BOM appears exactly when it did before; a
          segment switch that clears the design empties it (EBATT-605). */}
      {mode === "design" && outputsScene && (
        <div data-testid="bom-outputs" className="mt-4 px-4">
          {outputsStale && (
            <div className="mb-2 flex items-center justify-between gap-2 rounded-lg border border-amber-500/20 bg-amber-500/5 px-3 py-2 text-xs text-amber-300">
              <span>Layout changed — BOM below and any generated drawings reflect the last applied layout.</span>
              <button
                onClick={handleRefreshOutputs}
                className="shrink-0 rounded bg-amber-600 px-2 py-1 font-medium text-white hover:bg-amber-500 transition-colors"
              >
                Refresh outputs
              </button>
            </div>
          )}
          <BomPanel
            sceneData={outputsScene}
            weightPerBatteryKg={project?.selectedBattery?.snapshot?.weightKg ?? null}
            extraLines={dist.bomLines} projectId={project?.id ?? null}
            batteryId={form.batteryId ?? null}
          />
        </div>
      )}

      {/* EBATT-686 §4.7: published standard systems that match this design. */}
      {mode === "design" && project && (
        <div className="mt-4 px-4">
          <StandardSystemMatchesCard projectId={project.id} revision={matchesRevision} />
        </div>
      )}

      {/* Drawings (F2) — compile the P07 sheet set once a layout + project exist.
          Persists FLOOR / ELEVATION_2D to the doc register at S0 (EBATT-758: no FLOOR3D without a snapshot). */}
      {mode === "design" && effectiveScene && effectiveScene.cabinets.length > 0 && project && drawingRoom && (
        <div ref={drawingsRef} className="mt-4 px-4">
          {"error" in drawingRoom ? (
            <p role="alert" data-testid="drawings-rotation-error" className="text-sm text-red-400">
              {drawingRoom.error}
            </p>
          ) : (
            <LazyDrawingsPanel
              projectId={project.id}
              /* EBATT-405: the battery cabinet, not `cabinets[0]` — slot 0 is the
                 charger enclosure (empty battery layout, vendor dims) once an
                 envelope applies, and these sheets are persisted to the doc
                 register. Non-null: the guard above requires a non-empty scene. */
              systemData={
                (selectRepresentativeCabinet(effectiveScene.cabinets) ??
                  effectiveScene.cabinets[0]).data
              }
              room={drawingRoom.room}
              electrical={studioDrawingElectrical(project, bomVoltageWindow)}
              distribution={dist.effective}
              // EBATT-755 (OD-4): the calendar date in this browser's zone, YYYY-MM-DD — never an ISO instant.
              issueDate={localIssueDate(new Date())}
              // EBATT-302: rack-mode scenes carry the mm-domain rack payload into
              // the compose body; the converter returns null for cabinet scenes,
              // and the panel omits the field entirely (omit-never-null, §4.6).
              rack={rackDrawingInputsFromScene(effectiveScene)}
              // EBATT-599: equipment-rack scenes carry the mm-domain elevation; null otherwise (panel omits it).
              equipment={equipmentDrawingInputsFromScene(effectiveScene)}
            />
          )}
        </div>
      )}

      {/* EBATT-223 Sprint 3: NextStepCard once project is at stage ≥9 with placements. */}
      {project &&
        project.stage >= 9 &&
        Array.isArray(project.cabinetPlacements) &&
        project.cabinetPlacements.length >= 1
        ? (() => {
            const next = getNextStepFor(
              project.id,
              project.stage,
              project.ieee485Result != null,
              project.h2VentResult != null,
              project.selectedBattery?.batteryId != null,
              true,
              project.h2ZoneResult != null,
            );
            return next ? (
              <div className="mt-4 px-4">
                <LazyNextStepCard
                  projectId={project.id}
                  fromStage={project.stage}
                  recommendedNext={next.recommendedNext}
                  alsoOption={next.alsoOption}
                />
              </div>
            ) : null;
          })()
        : null}

      {/* EBATT-328 Sprint 5 — shared attach-to-project modal. attachOpen-guarded
          mount (mirrors Sprint 4 H2): AttachToProjectModal calls the throwing
          useProjectContext() and reads listProjects/activate; guarding on
          attachOpen keeps the existing provider-lean full-render studio tests
          from mounting it. In production the provider is always present.
          EBATT-989: the modal is mounted lazily, so its chunk loads on demand. */}
      {pending.attachOpen && (
        <LazyAttachToProjectModal
          open={pending.attachOpen}
          onClose={closeAttach}
          onAttached={pending.resolveAttach}
          confirmReplace={saveNowRef.current !== null} // EBATT-616: set by onSaveClick before the dialog opens
        />
      )}
    </div>
  );
}
