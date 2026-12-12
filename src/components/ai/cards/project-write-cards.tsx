"use client";

/**
 * EBATT-556 (#1236): cards for the EBATT-542 project write tools
 * (lib/ai/tools/project-write-tools.ts). They list what was written by the project
 * record's labels; before this, both fell through to GenericCard's raw JSON.
 * Error results never reach here: getToolCard routes `{ error }` first.
 */
import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { Pill } from "@/components/ui/Pill";
import { ResultTable } from "@/components/ui/ResultTable";
import { heldLabel, recordLineValue } from "@/lib/ai/project-record";
import BatteryReviewStatusLine from "@/components/batteries/BatteryReviewStatusLine";

/** saveProjectRequirements output (project-write-tools.ts:80). Unknown fields: stored history is untrusted. */
export interface SavedRequirementsOutput {
  saved?: unknown;
  projectRecord?: unknown;
}

/** selectProjectBattery output (project-write-tools.ts:109). */
export interface SelectedBatteryOutput {
  saved?: unknown;
  selectedBattery?: unknown;
  /** EBATT-719: the catalogue id the tool used; absent on outputs persisted before the spec. */
  batteryId?: string | null;
}

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];

/** One row per saved field, labelled and valued as the project record renders it. */
export function SavedRequirementsCard({ data }: { data: SavedRequirementsOutput }): React.ReactElement {
  const saved = strings(data.saved);
  const lines = strings(data.projectRecord);
  // A field saved as null has no record line (renderProjectRecord omits nulls).
  const rows = saved.map((field) => ({ label: heldLabel(field), value: recordLineValue(lines, field) ?? "cleared" }));
  return (
    <ToolCardShell toolName="saveProjectRequirements" status="ok" testIdPrefix="saved-requirements-card">
      <div className="mb-3 flex items-center gap-2">
        <Pill status="ok" label="SAVED" />
        <span className="font-display text-sm text-ink-bright">
          Saved to project: {saved.length} {saved.length === 1 ? "field" : "fields"}
        </span>
      </div>
      <ResultTable rows={rows} />
    </ToolCardShell>
  );
}

/** The battery line the project record now holds for the selected battery. */
export function SelectedBatteryCard({ data }: { data: SelectedBatteryOutput }): React.ReactElement {
  const line =
    typeof data.selectedBattery === "string" && data.selectedBattery.trim() ? data.selectedBattery : "recorded";
  return (
    <ToolCardShell toolName="selectProjectBattery" status="ok" testIdPrefix="selected-battery-card">
      <div className="mb-3 flex items-center gap-2">
        <Pill status="ok" label="SAVED" />
        <span className="font-display text-sm text-ink-bright">Battery saved to project</span>
      </div>
      <ResultTable rows={[{ label: heldLabel("selectedBattery"), value: line }]} />
      <BatteryReviewStatusLine batteryId={data.batteryId} className="mt-3 text-xs text-ink-2" />
    </ToolCardShell>
  );
}
