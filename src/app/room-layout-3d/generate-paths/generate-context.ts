/**
 * EBATT-593 Sprint 1 (DSC-P4): the explicit context the generate paths run
 * over. runRackGenerate and runDcGenerate were useCallback closures inside
 * useLayoutGeneration; their bodies move verbatim to rack-generate.ts and
 * dc-generate.ts and receive here what they closed over. Structural setter and
 * ref types (the EBATT-588 `{ readonly current }` precedent) keep this a plain
 * module with no React import. FormState is type-only (the rack-mode.ts
 * directional rule: never value-import DesignFormPanel).
 */
import type { DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { CabinetRow } from "@/lib/cabinets/types";
import type { RackConfigCandidate } from "@/lib/calculations/shared/rack-config-types";
import { RU_PRUNE_REASONS, type RuSlottingResult } from "@/lib/calculations/shared/ru-slotting-types";
import type { DcSendToStudioPayload } from "@/lib/dc-systems/send-to-studio";
import type { DcRecommendOptionPayload } from "@/lib/dc-systems/types";
import type { VentilationPort } from "@/lib/h2-visualization/types";
import type { ProjectContext, ProjectContextPatch } from "@/lib/project-context/types";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import type { UseWorkflowStateResult, WorkflowPageState } from "@/hooks/useWorkflowState";
import type { ValidatedDcInputs } from "../dc-mode";
import type { ValidatedRackInputs } from "../rack-mode";
import type { FormState } from "../DesignFormPanel";

// ── Moved verbatim from useLayoutGeneration.ts:57–89 (GenerationRunKind,
//    LayoutErrorCta, AnonQuotaState, readAnonQuota, SIGN_IN_CTA), each now
//    `export`ed. useLayoutGeneration re-exports the three types, so
//    RoomLayout3DClient.tsx:67 keeps its import unchanged. ──────────────────

export type GenerationRunKind = "manual" | "auto";

/** EBATT-386 Sprint 3: an optional call-to-action rendered beside an error. */
export interface LayoutErrorCta {
  href: string;
  label: string;
}

/** EBATT-386 Sprint 3: the live anonymous free-layout allowance, as reported by
 *  a metered response's quota headers. */
export interface AnonQuotaState {
  limit: number;
  remaining: number;
}

/**
 * EBATT-386 Sprint 3: read the anon quota headers a metered response carries.
 * Returns null for signed-in and API-key callers — they get no headers, which
 * is precisely how the client learns it is NOT anonymous. Header names are
 * matched case-insensitively by `Headers.get`, so the runtime's casing of
 * `X-Anon-Quota-Limit` (spatial/optimize/route.ts) does not matter.
 */
export function readAnonQuota(res: Response): AnonQuotaState | null {
  const limit = res.headers.get("X-Anon-Quota-Limit");
  const remaining = res.headers.get("X-Anon-Quota-Remaining");
  if (limit === null || remaining === null) return null;
  const l = Number(limit);
  const r = Number(remaining);
  return Number.isFinite(l) && Number.isFinite(r) ? { limit: l, remaining: r } : null;
}

/** EBATT-386 Sprint 3: the CTA attached to every "you need an account" error. */
export const SIGN_IN_CTA: LayoutErrorCta = { href: "/auth/login", label: "Sign in" };

type Ref<T> = { current: T };
type ReadRef<T> = { readonly current: T };

/** What every generate path needs: the form, the error channel, the in-flight flags. */
export interface GenerateContext {
  form: FormState;
  setError: (message: string | null, cta?: LayoutErrorCta | null) => void;
  setLoading: (loading: boolean) => void;
  setRegenerating: (regenerating: boolean) => void;
  manualInFlightRef: Ref<boolean>;
  runSeqRef: ReadRef<number>;
}

/** The commit block's inputs, for paths that bridge and commit a spatial result themselves. */
export interface CommitContext extends GenerateContext {
  setResult: (result: LayoutOptimizationResult | null) => void;
  setSelectedIndex: (index: number) => void;
  setAnonQuota: (quota: AnonQuotaState | null) => void;
  setSceneData: (scene: SceneData | null) => void;
  onSceneCommitted?: (scene: SceneData, kind: GenerationRunKind) => void;
  project: ProjectContext | null;
  patchContextDebounced: (patch: ProjectContextPatch) => void;
  wfState: WorkflowPageState | null;
  reportResult: UseWorkflowStateResult["reportResult"];
  wfReportedRef: Ref<boolean>;
  currentClearances: typeof DEFAULT_CLEARANCES;
  ventPorts: VentilationPort[];
  restoreConsumedRef: Ref<boolean>;
  persistedIndexRef: ReadRef<number | null | undefined>;
  selectedIndexRef: ReadRef<number>;
  /** EBATT-588 (#1361): the client's EBATT-541 reopen-redraw flag. */
  restoringRef?: ReadRef<boolean>;
  /** EBATT-588 Sprint 3: set by a manual commit made while the saved index is
   *  still unknown (project loading); the hook's late-restore effect applies the
   *  one-shot when the index arrives. Optional so hand-built test contexts compile. */
  lateRestoreArmedRef?: Ref<boolean>;
}

/** The refs the EBATT-296 one-shot restore reads and writes at a commit. */
export interface RestoreOneShotRefs {
  restoreConsumedRef: Ref<boolean>;
  persistedIndexRef: ReadRef<number | null | undefined>;
  restoringRef?: ReadRef<boolean>;
  lateRestoreArmedRef?: Ref<boolean>;
}

/**
 * EBATT-296 / EBATT-588: settle the one-shot after a commit has computed its
 * restoreIndex. An auto commit never consumes, and it disarms a pending late
 * restore, because the result on screen is no longer the manual one. The
 * reopen redraw (restoringRef) neither consumes nor arms. A manual commit
 * whose saved index is still unknown (undefined: the project is loading)
 * arms the late restore instead of consuming. Any other manual commit
 * consumes and disarms.
 */
export function settleRestoreOneShot(kind: GenerationRunKind, refs: RestoreOneShotRefs): void {
  const armed = refs.lateRestoreArmedRef;
  if (kind === "auto") {
    if (armed) armed.current = false;
    return;
  }
  if (refs.restoringRef?.current) return;
  if (refs.persistedIndexRef.current === undefined) {
    if (armed) armed.current = true;
    return;
  }
  refs.restoreConsumedRef.current = true;
  if (armed) armed.current = false;
}

/** The rack path's extra inputs: enumeration voltage, the open-frame catalogue and placement. */
export interface RackGenerateContext extends GenerateContext {
  computedSystemVoltage: number;
  rackFrames: CabinetRow[] | undefined;
  runRackPlacement: (
    config: RackConfigCandidate, frame: CabinetRow, inputs: ValidatedRackInputs,
    kind: GenerationRunKind, controller: AbortController, seq: number,
  ) => Promise<void>;
  setRackConfigs: (configs: RackConfigCandidate[] | null) => void;
  setRackConfigIndex: (index: number) => void;
  rackConfigIndexRef: ReadRef<number>;
  rackContextRef: Ref<{ config: RackConfigCandidate; frame: CabinetRow; inputs: ValidatedRackInputs } | null>;
}

/** The DC path's extra inputs: the held send payload and the re-bridge context. */
export interface DcGenerateContext extends CommitContext {
  dcSendRef: ReadRef<DcSendToStudioPayload | null>;
  dcContextRef: Ref<{ rec: DcRecommendOptionPayload; inputs: ValidatedDcInputs } | null>;
}

// ── New in Sprint 1, first consumed by Sprint 6's equipment path (§5 ledger:
//    Sprint 1 is the only sprint with line headroom). The inline copies in
//    runRackPlacement / rack-generate / dc-generate / runOptimize are NOT
//    rewritten to use these (pure move). ────────────────────────────────────

/** The 401 / anon-quota-429 copy a metered call shows, naming the tool that ran
 *  out (`noun`: "layouts", "rack elevations"). Null when `res` is neither: a 429
 *  without the quota header is not the anonymous limit (the EBATT-386 rule). */
export function accessFailure(res: Response, noun: string): { message: string; cta: LayoutErrorCta } | null {
  if (res.status === 401) return { message: "Sign in to generate a layout.", cta: SIGN_IN_CTA };
  const limit = res.status === 429 ? res.headers.get("X-Anon-Quota-Limit") : null;
  return limit ? { message: `You have used your ${limit} free ${noun}. Sign in to continue.`, cta: SIGN_IN_CTA } : null;
}

/** "0 feasible of 3 layouts (ru_overflow ×3)": P2 stats in canonical prune order
 *  (RU_PRUNE_REASONS; the rack-mode.ts formatPruneSummary precedent). */
export function formatRuPruneSummary(stats: RuSlottingResult["stats"]): string {
  const entries = RU_PRUNE_REASONS
    .filter((r) => typeof stats.pruned[r] === "number")
    .map((r) => `${r} ×${stats.pruned[r]}`)
    .join(", ");
  const head = `${stats.feasible} feasible of ${stats.evaluated} layouts`;
  return entries === "" ? head : `${head} (${entries})`;
}

const ISSUE_COPY: Record<string, string> = {
  unknown_component: "is not in this tenant's catalogue",
  wrong_component_class: "is used in the wrong role",
  component_incomplete: "is missing data the rack engine needs (u_height, module_slots, power_w or efficiency_pct)",
};

/** P2's 400 `error.details: { code, componentIds }` → a message naming the rows.
 *  Null for any other body, so the caller falls back to `error.message`. Own-key
 *  lookup only (an inherited key such as "toString" is not a code), and null for
 *  an empty or non-string id list. */
export function issueEnvelopeMessage(details: unknown): string | null {
  if (typeof details !== "object" || details === null) return null;
  const { code, componentIds } = details as { code?: unknown; componentIds?: unknown };
  if (typeof code !== "string" || !Object.prototype.hasOwnProperty.call(ISSUE_COPY, code)) return null;
  if (!Array.isArray(componentIds) || componentIds.length === 0) return null;
  if (!componentIds.every((id) => typeof id === "string")) return null;
  const rows = componentIds.length === 1 ? "Catalogue row" : "Catalogue rows";
  const verb = componentIds.length === 1 ? ISSUE_COPY[code] : ISSUE_COPY[code].replace(/^is /, "are ");
  return `${rows} ${componentIds.join(", ")} ${verb}.`;
}
