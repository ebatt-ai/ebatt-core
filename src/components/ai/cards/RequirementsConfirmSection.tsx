"use client";

/**
 * RequirementsConfirmSection — the extraction card's Confirm (EBATT-535, PRD D2).
 * Saves the confirmed values through POST /api/v1/projects/{id}/requirements and
 * renders what the server saved. Only after a 2xx does it post the chat message
 * that tells the Assistant what is saved; on failure nothing is posted, so the
 * Assistant cannot claim a save that did not happen (claim ↔ effect).
 */
import React, { useCallback, useState } from "react";
import { useProjectContext } from "@/hooks/useProjectContext";
import { useChatAction } from "../ChatActionContext";
import {
  buildRequirementsFromExtraction,
  type ExtractionInput,
} from "@/lib/project-documents/extraction-to-requirements";
import { SUMMARY_FIELDS } from "@/lib/project-workspace/field-links";
import type { ProjectContext, RequirementField } from "@/lib/project-context/types";
import type { RequirementsWriteInput } from "@/lib/project-context/schemas";
import {
  ELECTRICAL_FIELDS, SPATIAL_FIELDS, ENVIRONMENTAL_FIELDS, COMPLIANCE_FIELDS, PREFERENCE_FIELDS,
} from "./project-document-fields";

/** Labels for the keys the card displays; other unmapped keys are not listed. */
const CARD_LABELS = new Map<string, string>([
  ...[...ELECTRICAL_FIELDS, ...SPATIAL_FIELDS, ...ENVIRONMENTAL_FIELDS, ...COMPLIANCE_FIELDS, ...PREFERENCE_FIELDS]
    .map((f): [string, string] => [f.key, f.label]),
  ["projectType", "Project type"],
]);

const ONE_STEP = 1;
const PROFILE_UNSAVED_NOTE =
  "Load profile not saved: the card holds only the continuous load, so the project's multi-step profile was left unchanged.";

type Phase =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; lines: string[]; note?: string }
  | { kind: "error"; message: string };

/** EBATT-962 Sprint 4 (SPEC §4.7): a one-step body never shrinks a multi-step saved profile. */
function withoutShrinkingProfile(
  body: RequirementsWriteInput,
  projectSteps: number,
): { body: RequirementsWriteInput; omitted: boolean } {
  const profile = body.values.loadProfile;
  if (projectSteps <= ONE_STEP || profile === undefined || profile.steps.length !== ONE_STEP) {
    return { body, omitted: false };
  }
  const values = { ...body.values };
  delete values.loadProfile;
  const fieldSources = body.fieldSources ? { ...body.fieldSources } : undefined;
  if (fieldSources !== undefined) {
    delete fieldSources.loadProfile;
    if (Object.keys(fieldSources).length === 0) return { body: { values, source: body.source }, omitted: true };
    return { body: { values, source: body.source, fieldSources }, omitted: true };
  }
  return { body: { values, source: body.source }, omitted: true };
}

interface WriteResponse {
  success?: boolean;
  result?: { project: ProjectContext; saved: RequirementField[] };
  error?: { message?: string };
}

/** Saved fields, formatted by the Project requirements card's own rows. */
export function savedLines(project: ProjectContext, saved: readonly RequirementField[]): string[] {
  return SUMMARY_FIELDS.filter((row) => row.fields.some((f) => saved.includes(f)))
    .map((row) => `${row.label}: ${row.value(project) ?? "Not set"}`);
}

async function postRequirements(projectId: string, body: unknown): Promise<WriteResponse & { ok: boolean }> {
  try {
    const res = await fetch(`/api/v1/projects/${encodeURIComponent(projectId)}/requirements`, {
      method: "POST",
      credentials: "include",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json().catch(() => ({}))) as WriteResponse;
    return { ...json, ok: res.ok && json.success === true && json.result != null };
  } catch (err) {
    return { ok: false, error: { message: err instanceof Error ? err.message : "Network error" } };
  }
}

/** Props for {@link RequirementsConfirmSection}. */
export interface RequirementsConfirmSectionProps {
  extraction: ExtractionInput;
  /** gapAnalysis.canStartWorkflow — the existing gate, unchanged. */
  canConfirm: boolean;
  /** The card's `submitted` (Upload Another chosen). */
  disabled?: boolean;
  onSaved?: () => void;
}

interface ConfirmState {
  hasProject: boolean;
  canMap: boolean;
  notSaved: string[];
  phase: Phase;
  confirm: () => Promise<void>;
}

/** Maps the card, POSTs the requirements, and posts the chat message only after a 2xx. */
function useRequirementsConfirm(extraction: ExtractionInput, onSaved?: () => void): ConfirmState {
  const { project, activate } = useProjectContext();
  const chatAction = useChatAction();
  const [phase, setPhase] = useState<Phase>({ kind: "idle" });
  const mapped = buildRequirementsFromExtraction(extraction);
  const notSaved = mapped.unmapped
    .filter((u) => CARD_LABELS.has(u.key))
    .map((u) => `${CARD_LABELS.get(u.key)} (${u.value})`);

  const confirm = useCallback(async (): Promise<void> => {
    if (!project || !mapped.body || phase.kind === "saving") return;
    const { body, omitted } = withoutShrinkingProfile(mapped.body, project?.loadProfile?.steps?.length ?? 0);
    setPhase({ kind: "saving" });
    const r = await postRequirements(project.id, body);
    if (!r.ok || !r.result) {
      setPhase({ kind: "error", message: r.error?.message ?? "The requirements were not saved." });
      return;
    }
    const lines = savedLines(r.result.project, r.result.saved);
    const note = omitted ? PROFILE_UNSAVED_NOTE : undefined;
    setPhase({ kind: "saved", lines, ...(note !== undefined ? { note } : {}) });
    onSaved?.();
    void activate(project.id);
    await chatAction?.sendMessage(
      `I confirmed the extracted requirements. Saved to project "${r.result.project.name}": ${lines.join("; ")}.` +
        (notSaved.length ? ` Not saved (the project has no field for these): ${notSaved.join("; ")}.` : "") +
        (note !== undefined ? ` ${note}` : ""),
    );
  }, [project, activate, chatAction, mapped.body, notSaved, phase.kind, onSaved]);

  return { hasProject: project != null, canMap: mapped.body != null, notSaved, phase, confirm };
}

function SavedPanel({ lines, notSaved, note }: { lines: string[]; notSaved: string[]; note?: string }): React.ReactElement {
  return (
    <div data-testid="requirements-saved" className="w-full rounded-lg border border-[--ok]/30 bg-[--ok]/10 p-3 text-xs">
      <h4 className="font-semibold text-[--ok] mb-1">Saved to project</h4>
      <ul className="space-y-0.5 text-[--ink]">
        {lines.map((line) => <li key={line}>{line}</li>)}
      </ul>
      {notSaved.length > 0 && (
        <>
          <h4 className="font-semibold text-[--ink-2] mt-2 mb-1">Not saved (no project field)</h4>
          <ul className="space-y-0.5 text-[--ink-2]">
            {notSaved.map((entry) => <li key={entry}>{entry}</li>)}
          </ul>
        </>
      )}
      {note !== undefined && <p className="mt-2 text-xs text-[--ink-2]">{note}</p>}
    </div>
  );
}

/** Confirm & Save to Project: writes the card's values through the requirements route. */
export function RequirementsConfirmSection({
  extraction, canConfirm, disabled = false, onSaved,
}: RequirementsConfirmSectionProps): React.ReactElement {
  const { hasProject, canMap, notSaved, phase, confirm } = useRequirementsConfirm(extraction, onSaved);

  if (!hasProject) {
    return <p className="text-xs text-[--ink-2]">Open the Assistant from a project to save these values.</p>;
  }
  if (phase.kind === "saved") return <SavedPanel lines={phase.lines} notSaved={notSaved} note={phase.note} />;

  const saving = phase.kind === "saving";
  const isDisabled = disabled || !canConfirm || !canMap || saving;
  const label = saving ? "Saving…" : phase.kind === "error" ? "Retry" : "Confirm & Save to Project";
  return (
    <>
      <button
        onClick={() => void confirm()}
        disabled={isDisabled}
        className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
          isDisabled
            ? "bg-[--ink-2]/20 text-[--ink-2]/50 border border-[--ink-2]/30 cursor-not-allowed opacity-60"
            : "bg-[--rim] text-white border border-[--rim] hover:bg-[--rim]/80 cursor-pointer"
        }`}
      >
        {label}
      </button>
      {phase.kind === "error" && (
        <p role="alert" className="w-full text-xs text-[--fault]">
          The requirements were not saved: {phase.message}
        </p>
      )}
      {!canMap && <p className="w-full text-xs text-[--ink-2]">Nothing on this card maps to a project field.</p>}
    </>
  );
}
