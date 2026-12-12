"use client";

/**
 * PatchConfirmationCard — user-confirmed gate for AI-proposed ProjectContext
 * writes (EBATT-255 Sprint 5; TARGET-UX-SPEC §4.5).
 *
 * The three propose-only design tools (`setSectorPreset`, `placeVentPorts`,
 * `applyExtractedLoads`) return `{ proposedPatch, summary[, rationale] }` and
 * NEVER write ProjectContext directly. This card renders the proposed change as
 * a per-key diff with **Confirm** (→ `patchContext(proposedPatch)`) and
 * **Dismiss**, keeping every AI-initiated write user-attributable.
 *
 * Mirrors the LoadStepsApplySection (EBATT-249) guard structure:
 *  - error present  → render nothing (already surfaced by getToolCard's
 *    `"error" in data` branch upstream; defensive no-op here).
 *  - needsVoltage   → summary + voltage note, no Confirm affordance.
 *  - empty patch    → (no proposedPatch / zero own-keys / loadProfile with no
 *    steps) → summary + info, no Confirm (an all-skipped applyExtractedLoads
 *    must not offer a write).
 *  - no project     → "open a project" note, no Confirm.
 *
 * Strict-schema hazard: ProjectContextPatch is validated `.strict()` at the
 * PATCH boundary and `proposedPatch` was already built by EXPLICIT field
 * mapping server-side. Forward it VERBATIM — never spread, never add keys — or
 * the PATCH is rejected 400 (EBATT-249 strict(.) hazard).
 */
import React, { useCallback, useState } from "react";
import { useProjectContext } from "@/hooks/useProjectContext";
import type {
  LoadProfile,
  ProjectContextPatch,
} from "@/lib/project-context/types";
import { compactPatchValue, LoadProfileStepList } from "./LoadProfileStepList";

/** The union the three proposing tools can return (see design-tools.ts §4.6). */
export interface ProposedPatchResultLike {
  proposedPatch?: ProjectContextPatch;
  summary?: string;
  rationale?: string;
  needsVoltage?: boolean;
  ampsOnlyCount?: number;
  skippedCount?: number;
  error?: string;
}

export function PatchConfirmationCard({
  data,
}: {
  data: ProposedPatchResultLike;
}): React.ReactElement | null {
  const { project, patchContext } = useProjectContext();
  const [isApplying, setIsApplying] = useState(false);
  const [applied, setApplied] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const proposedPatch = data.proposedPatch;
  const patchKeys = proposedPatch ? Object.keys(proposedPatch) : [];
  const loadProfile = proposedPatch?.loadProfile as LoadProfile | undefined;
  const proposedLoadSteps = Array.isArray(loadProfile?.steps) ? loadProfile.steps : [];
  const emptyLoadProfile =
    loadProfile != null &&
    Array.isArray(loadProfile.steps) &&
    loadProfile.steps.length === 0;
  const hasWriteablePatch = patchKeys.length > 0 && !emptyLoadProfile;

  const confirm = useCallback(async (): Promise<void> => {
    if (isApplying || applied || !proposedPatch) return;
    setIsApplying(true);
    setError(null);
    try {
      // VERBATIM — never spread, never add keys (strict(.) PATCH boundary).
      await patchContext(proposedPatch);
      setApplied(true);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to apply change");
    } finally {
      setIsApplying(false);
    }
  }, [isApplying, applied, proposedPatch, patchContext]);

  // 1. Error: already surfaced by getToolCard's "error" branch upstream.
  if (data.error) return null;

  // 2. needsVoltage: no clean patch to confirm — show the voltage gap.
  if (data.needsVoltage) {
    return (
      <div className="space-y-2 rounded-lg border border-[--rim]/30 bg-[--bg-near] p-3">
        {data.summary && <p className="text-xs text-[--ink]">{data.summary}</p>}
        <p className="text-xs text-[--warn]">
          System voltage required to convert amps before applying.
        </p>
      </div>
    );
  }

  // 3. Empty / no patch: nothing to write — info only, no Confirm.
  if (!hasWriteablePatch) {
    return (
      <div className="space-y-1 rounded-lg border border-[--rim]/30 bg-[--bg-near] p-3">
        <p className="text-xs text-[--ink-2]">
          {data.summary ?? "No changes to apply."}
        </p>
      </div>
    );
  }

  // 4. No active project: nothing to apply onto.
  if (project == null) {
    return (
      <p className="text-xs text-[--ink-2]">
        Open a project to apply this change.
      </p>
    );
  }

  if (dismissed) {
    return <p className="text-xs text-[--ink-2]">Dismissed — no change applied.</p>;
  }

  return (
    <div className="space-y-2 rounded-lg border border-[--rim]/30 bg-[--bg-near] p-3">
      <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide">
        Proposed change
      </h5>

      {data.summary && (
        <p className="text-xs text-[--ink] font-medium">{data.summary}</p>
      )}
      {data.rationale && (
        <p className="text-xs text-[--ink-2]">{data.rationale}</p>
      )}

      <dl className="space-y-1">
        {patchKeys.map((key) => {
          const proposed = (proposedPatch as Record<string, unknown>)[key];
          const current = (project as unknown as Record<string, unknown>)[key];
          return (
            <div
              key={key}
              className="flex items-center gap-2 text-xs bg-[--bg-near] rounded px-2 py-1"
            >
              <dt className="text-[--ink-2] font-mono">{key}</dt>
              <dd className="text-[--ink] font-mono ml-auto">
                <span className="text-[--ink-2]">
                  {compactPatchValue(key, current)}
                </span>
                <span className="text-[--ink-2]"> → </span>
                <span className="text-[--rim]">
                  {compactPatchValue(key, proposed)}
                </span>
              </dd>
            </div>
          );
        })}
      </dl>

      {proposedLoadSteps.length > 0 && (
        <div className="space-y-1">
          <p className="text-xs font-semibold text-[--ink-2]">
            Proposed load steps ({proposedLoadSteps.length})
          </p>
          <LoadProfileStepList steps={proposedLoadSteps} />
        </div>
      )}

      <div className="flex items-center gap-2">
        <button
          onClick={() => void confirm()}
          disabled={isApplying || applied}
          aria-label="Confirm and apply this change to the project"
          className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
            isApplying || applied
              ? "bg-[--ink-2]/20 text-[--ink-2]/50 border border-[--ink-2]/30 cursor-not-allowed opacity-60"
              : "bg-[--rim] text-white border border-[--rim] hover:bg-[--rim]/80 cursor-pointer"
          }`}
        >
          {applied ? "Applied" : isApplying ? "Applying…" : "Confirm"}
        </button>
        {!applied && (
          <button
            onClick={() => setDismissed(true)}
            disabled={isApplying}
            aria-label="Dismiss this proposed change"
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-[--ink-2]/30 text-[--ink-2] hover:bg-[--ink-2]/10 cursor-pointer transition-colors"
          >
            Dismiss
          </button>
        )}
      </div>

      {error && <p className="text-xs text-[--fault]">{error}</p>}
      {applied && (
        <p className="text-xs text-[--ok]">Applied to project.</p>
      )}
    </div>
  );
}

/** The result shapes the two action tools (generateDrawingSet/assembleBundle) return. */
interface DesignActionResultLike {
  // generateDrawingSet
  qa?: { pass: boolean; failures: Array<{ check: string; fixHref: string }> };
  note?: string;
  // assembleBundle
  manifest?: Array<{ docType: string; docId: string }>;
  generatedAt?: string | null;
}

/**
 * DesignActionResultCard — presentation-only result card for the two action
 * tools. No writes, so no confirmation machinery.
 *
 *  - generateDrawingSet: QA verdict (pass/fail + each failed check with its
 *    deep-link fix), and an honest note that the assistant checks readiness
 *    only — it does not issue documents (EBATT-262), pointing users to the
 *    Design Studio Drawings panel for the real render/issue path.
 *  - assembleBundle: issued-document manifest rows, or the empty-state note.
 */
export function DesignActionResultCard({
  toolName,
  data,
}: {
  toolName: string;
  data: unknown;
}): React.ReactElement {
  const d = (data ?? {}) as DesignActionResultLike;

  if (toolName === "generateDrawingSet") {
    const qa = d.qa;
    return (
      <div className="space-y-2 rounded-lg border border-[--rim]/30 bg-[--bg-near] p-3">
        <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide">
          Drawing set QA
        </h5>
        {qa && (
          <p
            className={`text-xs font-medium ${
              qa.pass ? "text-[--ok]" : "text-[--warn]"
            }`}
          >
            {qa.pass
              ? "Pre-issue QA passed"
              : "Pre-issue QA failed — resolve before generating"}
          </p>
        )}
        {qa && qa.failures.length > 0 && (
          <ul className="space-y-1">
            {qa.failures.map((f, idx) => (
              <li key={idx} className="text-xs text-[--ink]">
                <span className="text-[--fault]">•</span> {f.check}{" "}
                <a
                  href={f.fixHref}
                  className="text-[--rim] underline hover:text-[--rim]/80"
                >
                  Fix
                </a>
              </li>
            ))}
          </ul>
        )}
        {d.note && (
          <p className="text-xs text-[--ink-2]">{d.note}</p>
        )}
      </div>
    );
  }

  // assembleBundle
  const manifest = d.manifest ?? [];
  return (
    <div className="space-y-2 rounded-lg border border-[--rim]/30 bg-[--bg-near] p-3">
      <h5 className="text-xs font-semibold text-[--ink-2] uppercase tracking-wide">
        Drawing bundle
      </h5>
      {manifest.length > 0 ? (
        <ul className="space-y-1">
          {manifest.map((m, idx) => (
            <li
              key={idx}
              className="flex items-center gap-2 text-xs bg-[--bg-near] rounded px-2 py-1"
            >
              <span className="text-[--ink-2] font-mono">{m.docType}</span>
              <span className="text-[--rim] font-mono ml-auto truncate max-w-[180px]">
                {m.docId}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-xs text-[--ink-2]">
          {d.note ?? "No compiled design docs found for this project yet."}
        </p>
      )}
    </div>
  );
}
