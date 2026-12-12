import { bridgeDcCandidateToScene, dcEnclosures } from "@/lib/3d/dc-scene-bridge";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { ProjectContextPatch } from "@/lib/project-context/types";
import { formatSpatialResultSummary } from "@/lib/project-workflow/spatial-bridge";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import { buildOptimizeBody } from "../sector-wiring";
import { clampCandidateIndex } from "../generation-core";
import { NO_DC_PAYLOAD_ERROR, dcInfeasibilityMessage, deriveDcSpatialInputs, validateDcDesignForm } from "../dc-mode";
import { buildStudioSelection } from "../studio-selection";
import { SIGN_IN_CTA, readAnonQuota, settleRestoreOneShot, type DcGenerateContext, type GenerationRunKind } from "./generate-context";

/**
 * EBATT-306 Sprint 4: the dc generate path — one POST /api/v1/spatial/optimize
 * with the conservative-slot body (spec §2.3), then the commit block. Called
 * from runOptimize AFTER the shared abort/latest-wins prelude, so it owns its
 * own try/catch/finally copying the cabinet path's H2/H3 discipline verbatim
 * (the parity-locked-duplication precedent above). ONE function — dc has
 * exactly one fetch and no config list (D6). NO applyChargerRole: roles
 * come from the bridge (spec §4.4 item 3).
 */
export async function runDcGeneratePath(
  ctx: DcGenerateContext,
  kind: GenerationRunKind,
  controller: AbortController,
  seq: number,
): Promise<void> {
  const {
    form, setError, setLoading, setRegenerating, manualInFlightRef, runSeqRef, dcSendRef,
    setAnonQuota, setResult, restoreConsumedRef, persistedIndexRef,
    selectedIndexRef, setSelectedIndex, dcContextRef, currentClearances, ventPorts,
    setSceneData, onSceneCommitted, project, patchContextDebounced, wfState, wfReportedRef,
    reportResult,
  } = ctx;
  // ── body moved verbatim from useLayoutGeneration.ts:548-733 (EBATT-593 Sprint 1) ──
  const send = dcSendRef.current;
  if (!send) {
    setError(NO_DC_PAYLOAD_ERROR);
    if (kind === "manual") {
      setLoading(false);
      manualInFlightRef.current = false;
    } else {
      setRegenerating(false);
    }
    return;
  }
  const v = validateDcDesignForm(form);
  if (!v.ok) {
    setError(v.error);
    if (kind === "manual") {
      setLoading(false);
      manualInFlightRef.current = false;
    } else {
      setRegenerating(false);
    }
    return;
  }
  const rec = send.recommendation;
  const enclosures = dcEnclosures(rec);
  // D2: a degenerate payload (every enclosure dim non-positive) is not a
  // placeable system — same error and recovery as no payload, zero fetches.
  if (enclosures.length === 0) {
    setError(NO_DC_PAYLOAD_ERROR);
    if (kind === "manual") {
      setLoading(false);
      manualInFlightRef.current = false;
    } else {
      setRegenerating(false);
    }
    return;
  }

  try {
    const res = await fetch("/api/v1/spatial/optimize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(buildOptimizeBody(
        deriveDcSpatialInputs(rec, v.inputs, form.sectorPreset),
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
    // D4: result committed before the infeasibility gates — an infeasible
    // run shows the empty/short candidate list with the explicit error; no
    // scene commit, never a silent empty scene (§3 step 6).
    setResult(optimResult);

    if (optimResult.candidates.length === 0) {
      setError(dcInfeasibilityMessage(rec, v.inputs));
      return;
    }

    // EBATT-296: one-shot restore of the persisted choice on the first
    // successful manual commit; consumed regardless of whether it applied
    // (D4 disclosed: an infeasible manual run consumes it too) — except by the
    // client's reopen redraw, whose commit is never saved (EBATT-588), and a
    // commit made before the project has loaded arms the late restore instead
    // (EBATT-588 Sprint 3).
    const restoreIndex =
      kind === "manual" && !restoreConsumedRef.current
        ? clampCandidateIndex(persistedIndexRef.current, optimResult.candidates.length)
        : null;
    settleRestoreOneShot(kind, ctx);

    const keepIndex = kind === "auto"
      ? Math.min(selectedIndexRef.current, optimResult.candidates.length - 1)
      : restoreIndex ?? 0;
    const chosenCandidate = kind === "auto" || restoreIndex != null
      ? optimResult.candidates[keepIndex]
      : (optimResult.bestCandidate ?? optimResult.candidates[0]);

    // Spec §4.4 item 3: fewer placed slots than enclosures ⇒ not placeable
    // (enforces the bridge's positions >= enclosures precondition).
    if (chosenCandidate.positions.length < enclosures.length) {
      setError(dcInfeasibilityMessage(rec, v.inputs));
      return;
    }

    // D5: the re-bridge context is set only once a placeable config exists
    // (the rackContextRef timing analogue).
    dcContextRef.current = { rec, inputs: v.inputs };
    const scene = bridgeDcCandidateToScene(
      chosenCandidate,
      { length: v.inputs.roomLength, width: v.inputs.roomWidth, height: v.inputs.roomHeight },
      rec,
      optimResult.roomAnalysis,
      currentClearances,
    );
    if (kind === "auto" || restoreIndex != null) setSelectedIndex(keepIndex);
    // EBATT-247 Sprint 5 (R1): merge current ports (no charger-role pass —
    // the bridge already role-tagged every enclosure).
    const committedScene: SceneData = { ...scene, ventPorts };
    setSceneData(committedScene);
    onSceneCommitted?.(committedScene, kind);

    // EBATT-206 Sprint 2: persist to ProjectContext — patch byte-identical
    // in SHAPE to the rack path above.
    if (project) {
      const patch: ProjectContextPatch = {
        roomDimensions: {
          lengthM: v.inputs.roomLength,
          widthM: v.inputs.roomWidth,
          heightM: v.inputs.roomHeight,
        },
        cabinetPlacements: chosenCandidate.positions ?? [],
        sectorPreset: form.sectorPreset,
        selectedCandidateIndex: keepIndex,
        // EBATT-541: the studio inputs behind this layout, restored on reopen.
        studioSelection: buildStudioSelection(form, currentClearances),
      };
      patchContextDebounced(patch);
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
}
