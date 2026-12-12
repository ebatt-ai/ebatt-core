"use client";

import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { missingInputLabel, type NeedsInput } from "@/lib/ai/tools/held-input-model-facing";

/** Sentence case for a label that starts the card's sentence ("battery chemistry" → "Battery chemistry"). */
const sentenceCase = (label: string): string => label.charAt(0).toUpperCase() + label.slice(1);

/**
 * EBATT-BUGFIX-2475 (#2475): a project-chat tool did not compute because the project does not hold an
 * input the tool needs. This is a request for information, not a failure: no ERROR pill, no "failed",
 * no fault colour, and it states only what is missing.
 */
export function NeedsInputCard({ data, toolName }: { data: NeedsInput; toolName: string }): React.ReactElement {
  const labels = [
    ...new Set(data.missing.filter((p): p is string => typeof p === "string").map(missingInputLabel)),
  ];
  return (
    <ToolCardShell toolName={toolName} status="warn" testIdPrefix="needs-input-card">
      <div data-testid="needs-input-card">
        <p className="font-display text-sm text-ink-bright">More information needed</p>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-ink">
          {labels.map((label) => (
            <li key={label}>{sentenceCase(label)} is not set on this project.</li>
          ))}
        </ul>
        {data.detail ? <p className="mt-2 text-sm text-ink">{data.detail}</p> : null}
      </div>
    </ToolCardShell>
  );
}
