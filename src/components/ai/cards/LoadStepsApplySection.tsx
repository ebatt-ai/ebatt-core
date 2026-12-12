"use client";

/**
 * LoadStepsApplySection — user-driven Apply of parsed load steps into the
 * active project's `loadProfile.steps` (EBATT-249 Sprint 5, final).
 *
 * Sibling of the read-only LoadStepsPreviewSection. Renders one include
 * checkbox per parsed step (default all checked) and an "Apply N extracted
 * loads" button that PATCHes the selected steps onto ProjectContext via the
 * existing `patchContext` allowlist. After Apply, Sprint-2 hydration pre-fills
 * the IEEE 485 calculator on next mount.
 *
 * Guardrails:
 *  - No active project → an "open a project" note, no Apply affordance.
 *  - needsVoltage → Apply disabled with a voltage note (no partial apply).
 *  - Existing non-empty loadProfile.steps → inline replace-confirmation arm
 *    before the PATCH fires (never silently overwrites).
 *
 * Strict-schema hazard: loadStepSchema is `.strict()` ({durationMinutes,
 * loadKw, label}). The in-memory ParsedLoadStep carries an extra `source`
 * field, so the payload is built by EXPLICIT field mapping — never `...s` —
 * or the PATCH is rejected 400.
 */
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useProjectContext } from "@/hooks/useProjectContext";
import type { ParseLoadResult } from "@/lib/project-documents/load-bridge";

export function LoadStepsApplySection({
  loadSteps,
}: {
  loadSteps?: ParseLoadResult;
}): React.ReactElement | null {
  const { project, patchContext } = useProjectContext();

  const steps = useMemo(
    () => (loadSteps && loadSteps.status !== "empty" ? loadSteps.steps : []),
    [loadSteps],
  );

  // One include flag per parsed step; default all checked. Keyed by index,
  // re-initialised whenever the step set changes.
  const [checked, setChecked] = useState<boolean[]>(() =>
    steps.map(() => true),
  );
  const [armed, setArmed] = useState(false);
  const [isApplying, setIsApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Reset selection + transient states when the parsed steps change.
    setChecked(steps.map(() => true));
    setArmed(false);
    setApplied(false);
    setError(null);
    // length is a sufficient identity proxy: the preview re-renders a fresh
    // step set on each interpretProjectDocument result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps.length]);

  const checkedCount = checked.filter(Boolean).length;
  const existingCount = project?.loadProfile?.steps?.length ?? 0;

  const needsVoltage = loadSteps?.status === "needsVoltage";

  const toggle = useCallback((idx: number): void => {
    setChecked((prev) => {
      const next = [...prev];
      next[idx] = !next[idx];
      return next;
    });
    // Changing the selection invalidates a pending replace confirmation.
    setArmed(false);
  }, []);

  const apply = useCallback(async (): Promise<void> => {
    if (isApplying || checkedCount === 0) return;
    // Strip every non-schema key: build each step by explicit field mapping.
    const selected = steps
      .filter((_, idx) => checked[idx])
      .map((s) => ({
        durationMinutes: s.durationMinutes,
        loadKw: s.loadKw,
        label: s.label,
      }));
    setIsApplying(true);
    setError(null);
    try {
      await patchContext({ loadProfile: { presetId: null, steps: selected } });
      setApplied(true);
      setArmed(false);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to apply loads");
    } finally {
      setIsApplying(false);
    }
  }, [isApplying, checkedCount, steps, checked, patchContext]);

  const onApplyClick = useCallback((): void => {
    // Replace-confirmation gate: arm on first click when steps already exist.
    if (existingCount > 0 && !armed) {
      setArmed(true);
      return;
    }
    void apply();
  }, [existingCount, armed, apply]);

  const buttonLabel = useMemo(() => {
    if (applied) return "Applied";
    if (armed) return `Replace ${existingCount} existing step(s)?`;
    return `Apply ${checkedCount} extracted load(s)`;
  }, [applied, armed, existingCount, checkedCount]);

  if (!loadSteps || loadSteps.status === "empty" || steps.length === 0) {
    return null;
  }

  // No active project: nothing to apply onto.
  if (project == null) {
    return (
      <p className="text-xs text-[--ink-2]">
        Open a project to apply these loads.
      </p>
    );
  }

  const applyDisabled =
    needsVoltage || isApplying || applied || checkedCount === 0;

  return (
    <div className="space-y-2">
      <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide">
        Apply to Project
      </h5>

      <div className="space-y-1">
        {steps.map((step, idx) => (
          <label
            key={idx}
            className="flex items-center gap-2 text-xs bg-[--bg-near] rounded px-2 py-1 cursor-pointer"
          >
            <input
              type="checkbox"
              checked={checked[idx] ?? false}
              onChange={() => toggle(idx)}
              disabled={needsVoltage || isApplying || applied}
              aria-label={`Include ${step.label}`}
            />
            <span className="text-[--ink] font-medium truncate max-w-[160px]">
              {step.label}
            </span>
            <span className="text-[--ink-2]">{step.durationMinutes} min</span>
            <span className="text-[--rim] font-mono">
              {step.loadKw.toFixed(2)} kW
            </span>
          </label>
        ))}
      </div>

      <button
        onClick={onApplyClick}
        disabled={applyDisabled}
        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
          applyDisabled
            ? "bg-[--ink-2]/20 text-[--ink-2]/50 border border-[--ink-2]/30 cursor-not-allowed opacity-60"
            : armed
              ? "bg-[--warn] text-white border border-[--warn] hover:bg-[--warn]/80 cursor-pointer"
              : "bg-[--rim] text-white border border-[--rim] hover:bg-[--rim]/80 cursor-pointer"
        }`}
      >
        {buttonLabel}
      </button>

      {needsVoltage && (
        <p className="text-xs text-[--warn]">
          System voltage required to convert amps before applying.
        </p>
      )}

      {error && <p className="text-xs text-[--fault]">{error}</p>}

      {applied && (
        <p className="text-xs text-[--ok]">
          Applied to project — open the IEEE 485 calculator to size.
        </p>
      )}
    </div>
  );
}
