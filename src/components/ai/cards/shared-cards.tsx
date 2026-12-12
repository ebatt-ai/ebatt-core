"use client";

import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { Pill } from "@/components/ui/Pill";
import { ResultTable } from "@/components/ui/ResultTable";
import { Kicker } from "@/components/ui/Kicker";

export function LoadingCard({ toolName, displayName }: { toolName: string; displayName: string }): React.ReactElement {
  return (
    <ToolCardShell toolName={toolName} status="idle" testIdPrefix="loading-card">
      <div className="flex items-center gap-2">
        <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-idle" aria-hidden="true" />
        <Kicker color="rim" as="span">{displayName || toolName}…</Kicker>
      </div>
    </ToolCardShell>
  );
}

export function ErrorCard({ toolName, error }: { toolName: string; error: string }): React.ReactElement {
  return (
    <ToolCardShell toolName={toolName} status="fault" testIdPrefix="error-card">
      <div className="mb-3 flex items-center gap-2">
        <Pill status="fault" label="ERROR" />
        <span className="font-display text-sm text-ink-bright">{toolName} failed</span>
      </div>
      <ResultTable rows={[{ label: "DETAIL", value: error, tone: "fault" }]} />
    </ToolCardShell>
  );
}

/**
 * Fallback for a tool without its own card (EBATT-556, #1236): a neutral summary,
 * with the raw result kept behind a disclosure for debugging instead of inline.
 * An `{ error }` result never reaches here (getToolCard routes it to ErrorCard first).
 */
export function GenericCard({ toolName, data }: { toolName: string; data: unknown }): React.ReactElement {
  const d = data !== null && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, unknown>) : {};
  const failed = d.success === false;
  const said = [d.summary, d.message, d.description].find(
    (v): v is string => typeof v === "string" && v.trim().length > 0,
  );
  const status = failed ? "warn" : "ok";
  return (
    <ToolCardShell toolName={toolName} status={status} testIdPrefix="generic-card">
      <div className="flex items-center gap-2">
        <Pill status={status} label={failed ? "NOT DONE" : "DONE"} />
        <span className="text-sm text-ink">{said ?? (failed ? "The tool did not complete." : "Done.")}</span>
      </div>
      <details className="mt-3">
        <summary className="cursor-pointer text-xs text-ink-2">Show raw result</summary>
        <pre data-testid="generic-card-raw" className="mt-2 max-h-64 overflow-auto text-xs text-ink-2">
          {JSON.stringify(data, null, 2)}
        </pre>
      </details>
    </ToolCardShell>
  );
}
