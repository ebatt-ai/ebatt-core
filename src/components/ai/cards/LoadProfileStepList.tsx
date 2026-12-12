"use client";

/**
 * EBATT-979 (#3343): proposed load steps as one row each — label, cumulative window, duration and
 * kW — so two different schedules never collapse to the same "N steps" line. The stored profile is
 * sequential (ieee485-load-profile.ts:1-12), so windows accumulate from minute 0.
 *
 * Also owns `compactPatchValue`, the compact patch-value renderer moved verbatim out of
 * PatchConfirmationCard so that file stays under 300 lines. Presentation only; no writes.
 */
import React from "react";
import type { LoadStep } from "@/lib/project-context/types";

/** Compact, legibility-first patch value rendering — never raw JSON. */
export function compactPatchValue(key: string, value: unknown): string {
  if (value == null) return "—";
  if (Array.isArray(value)) {
    const noun = key === "ventPorts" ? "port" : "item";
    return `${value.length} ${noun}${value.length === 1 ? "" : "s"}`;
  }
  if (typeof value === "object") {
    const steps = (value as { steps?: unknown[] }).steps;
    if (Array.isArray(steps)) {
      return `${steps.length} step${steps.length === 1 ? "" : "s"}`;
    }
    return "set";
  }
  return String(value);
}

/** Trim float noise from a cumulative minute count (0.1 + 0.2 must not print 0.30000000000000004). */
function minutes(value: number): string {
  return String(Math.round(value * 1000) / 1000);
}

/** At least two and at most three decimals: 7.90, 13.30, and 0.004 — never 0.00 for a 4 W load. */
function kw(value: number): string {
  return value < 0.01 ? value.toFixed(3) : value.toFixed(2);
}

export function LoadProfileStepList({
  steps,
}: {
  steps: ReadonlyArray<LoadStep>;
}): React.ReactElement | null {
  if (steps.length === 0) return null;
  let start = 0;
  return (
    <ul aria-label="Proposed load steps" className="space-y-1">
      {steps.map((step, index) => {
        const from = start;
        const to = start + step.durationMinutes;
        start = to;
        return (
          <li
            key={index}
            className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs bg-[--bg-near] rounded px-2 py-1"
          >
            <span className="text-[--ink] font-medium min-w-0 break-words">{step.label}</span>
            <span className="text-[--ink-2] shrink-0">
              {minutes(from)}–{minutes(to)} min
            </span>
            <span className="text-[--ink-2] shrink-0">{minutes(step.durationMinutes)} min</span>
            <span className="text-[--rim] font-mono ml-auto shrink-0">
              {kw(step.loadKw)} kW
            </span>
          </li>
        );
      })}
    </ul>
  );
}
