import type { RackConfigResult } from "@/lib/calculations/shared/rack-config-types";
import { buildRackOptimizeBody, filterConfigs, formatPruneSummary, validateRackDesignForm } from "../rack-mode";
import { SIGN_IN_CTA, type GenerationRunKind, type RackGenerateContext } from "./generate-context";

/**
 * EBATT-301 Sprint 5 (P2): the rack generate path — enumeration via
 * POST /api/v1/racks/optimize, family filter, frame lookup, then placement.
 * Called from runOptimize AFTER the shared abort/latest-wins prelude, so it
 * owns its own try/catch/finally copying the cabinet path's H2/H3 discipline
 * verbatim (validation sits before the cabinet path's try, hence the copy —
 * the Sprint-2 R2 parity-locked-duplication precedent).
 */
export async function runRackGeneratePath(
  ctx: RackGenerateContext,
  kind: GenerationRunKind,
  controller: AbortController,
  seq: number,
): Promise<void> {
  const {
    form, computedSystemVoltage, rackFrames, runRackPlacement, setError, setLoading,
    setRegenerating, manualInFlightRef, runSeqRef, setRackConfigs, setRackConfigIndex,
    rackConfigIndexRef, rackContextRef,
  } = ctx;
  // ── body moved verbatim from useLayoutGeneration.ts:444-533 (EBATT-593 Sprint 1) ──
  const v = validateRackDesignForm(form);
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

  try {
    const res = await fetch("/api/v1/racks/optimize", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      cache: "no-store",
      body: JSON.stringify(buildRackOptimizeBody(v.inputs, computedSystemVoltage, form.sectorPreset)),
      signal: controller.signal,
    });
    if (seq !== runSeqRef.current) return; // superseded while in flight

    if (res.status === 401) {
      // EBATT-386 Sprint 3: never-signed-in is not an expired session.
      setError("Sign in to generate a layout.", SIGN_IN_CTA);
      return;
    }
    if (res.status === 429) {
      // /api/v1/racks/optimize is anon-allowed and deliberately UNmetered, so
      // it emits no quota headers and this branch always falls through today.
      // Kept for uniformity: metering it later needs no client edit.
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

    const rackResult = data.result as RackConfigResult;
    const configs = filterConfigs(rackResult.candidates, form.rackFrameId);
    if (configs.length === 0) {
      setError(`No feasible rack configuration — ${formatPruneSummary(rackResult.stats)}`);
      return;
    }
    // Manual runs reset to the top config (fresh enumeration — mirrors the
    // prelude's setSelectedIndex(0)); auto runs preserve the current index
    // clamped to the new list.
    const idx = kind === "manual" ? 0 : Math.min(rackConfigIndexRef.current, configs.length - 1);
    const frame = (rackFrames ?? []).find((r) => r.id === configs[idx].frameId);
    if (!frame) {
      setError("Rack family no longer in catalog — regenerate.");
      return;
    }
    setRackConfigs(configs);
    setRackConfigIndex(idx);
    rackContextRef.current = { config: configs[idx], frame, inputs: v.inputs };
    await runRackPlacement(configs[idx], frame, v.inputs, kind, controller, seq);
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
