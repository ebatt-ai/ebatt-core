import React, { ReactNode, isValidElement } from "react";
import { Num } from "./Num";

interface ResultMetricProps {
  label: string;
  value: ReactNode;
  unit?: string;
  description?: string;
}

export function ResultMetric({
  label,
  value,
  unit,
  description,
}: ResultMetricProps) {
  const valueNode = isValidElement(value) ? (
    value
  ) : (
    <Num size="xl" weight={600} color="ink-bright">
      {value}
    </Num>
  );

  return (
    <div className="flex flex-col gap-1">
      <span className="text-xs text-ink-2 uppercase tracking-wider font-mono">
        {label}
      </span>
      <div className="flex items-baseline gap-1.5">
        {valueNode}
        {unit && (
          <span className="text-sm text-ink-2 font-mono">{unit}</span>
        )}
      </div>
      {description && (
        <span className="text-xs text-ink-3">{description}</span>
      )}
    </div>
  );
}
