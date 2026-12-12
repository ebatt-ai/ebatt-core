/**
 * EBATT-223 Sprint 1: StageBadge — pill showing "Stage N of 10".
 *
 * Spec §2.8: 12-pt pill, color-coded by stage band.
 *   1-3 → grey   (initiation/requirements/standards)
 *   4-5 → blue   (sized / battery selected)
 *   9   → green  (room laid out)
 *   10  → purple (quoted/issued)
 * Stages 6-8 currently fall back to the 4-5 blue band (reserved future use).
 */
import * as React from "react";

export interface StageBadgeProps {
  stage: number;
  className?: string;
}

function colorClassFor(stage: number): string {
  if (stage <= 3) return "bg-gray-100 text-gray-700 border-gray-200";
  if (stage <= 8) return "bg-blue-100 text-blue-700 border-blue-200";
  if (stage === 9) return "bg-green-100 text-green-700 border-green-200";
  return "bg-purple-100 text-purple-700 border-purple-200";
}

export default function StageBadge({ stage, className = "" }: StageBadgeProps): React.ReactElement {
  const clamped = Math.max(1, Math.min(10, Math.floor(stage)));
  const color = colorClassFor(clamped);
  return (
    <span
      data-testid="stage-badge"
      data-stage={clamped}
      className={`inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium ${color} ${className}`.trim()}
    >
      Stage {clamped} of 10
    </span>
  );
}
