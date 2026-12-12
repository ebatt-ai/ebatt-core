import React from "react";

interface StageMeterProps {
  stage: number;
  total?: number;
  label?: string;
}

export function StageMeter({ stage, total = 10, label }: StageMeterProps) {
  const clampedStage = Math.min(Math.max(0, stage), total);
  const gap = 1;
  const totalGap = Math.max(0, total - 1) * gap;
  const segWidth = (100 - totalGap) / total;
  const accessibleLabel = label ?? `${clampedStage} of ${total}`;

  return (
    <svg
      viewBox="0 0 100 10"
      role="progressbar"
      aria-valuenow={clampedStage}
      aria-valuemin={0}
      aria-valuemax={total}
      aria-label={accessibleLabel}
      className="w-full"
    >
      {Array.from({ length: total }, (_, i) => {
        const x = i * (segWidth + gap);
        return (
          <rect
            key={i}
            x={x}
            y={1}
            width={segWidth}
            height={8}
            fill={i < clampedStage ? "var(--rim)" : "var(--rim-hair)"}
          />
        );
      })}
    </svg>
  );
}
