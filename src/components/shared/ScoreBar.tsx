"use client";

import React from "react";

/** Return text color class for a 0-100 score value. */
export function scoreColor(score: number): string {
  if (score >= 70) return "text-ok";
  if (score >= 40) return "text-warn";
  return "text-fault";
}

/** Return background + border classes for a 0-100 score value. */
export function scoreBgColor(score: number): string {
  if (score >= 70) return "bg-ok/15 border-ok/30";
  if (score >= 40) return "bg-warn/15 border-warn/30";
  return "bg-fault/15 border-fault/30";
}

/** Color-coded horizontal bar showing a 0-100 score. */
export function ScoreBar({
  label,
  value,
  suffix,
}: {
  label: string;
  /** Score value on a 0-100 scale. */
  value: number;
  /** Optional suffix appended to the displayed value (e.g. "%"). */
  suffix?: string;
}): React.ReactElement {
  return (
    <div className="flex items-center gap-2 text-xs">
      <span className="w-28 shrink-0 text-ink-2">{label}</span>
      <div className="flex-1 h-1.5 rounded-full bg-bg-near">
        <div
          className={`h-full rounded-full ${value >= 70 ? "bg-ok" : value >= 40 ? "bg-warn" : "bg-fault"}`}
          style={{ width: `${Math.min(100, value)}%` }}
        />
      </div>
      <span className={`w-10 text-right font-medium ${scoreColor(value)}`}>
        {Math.round(value)}{suffix ?? ""}
      </span>
    </div>
  );
}
