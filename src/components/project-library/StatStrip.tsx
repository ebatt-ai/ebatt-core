import React from "react";
import { Kicker } from "@/components/ui/Kicker";
import { Num } from "@/components/ui/Num";

export interface StatStripProps {
  activeCount: number;
  submittedCount: number;
  avgStage: number;
  openQuotesCount: number | null;
}

interface StatCellProps {
  label: string;
  value: string;
  ariaLabel: string;
}

function StatCell({ label, value, ariaLabel }: StatCellProps) {
  return (
    <div role="figure" aria-label={ariaLabel} className="flex flex-col gap-1">
      <Kicker color="ink">{label}</Kicker>
      <Num size="xl" weight={600}>{value}</Num>
    </div>
  );
}

export function StatStrip({
  activeCount,
  submittedCount,
  avgStage,
  openQuotesCount,
}: StatStripProps) {
  const avgStageDisplay = avgStage.toFixed(1);
  const openQuotesDisplay = openQuotesCount === null ? "—" : String(openQuotesCount);

  return (
    <div className="flex gap-8 py-4">
      <StatCell
        label="Active"
        value={String(activeCount)}
        ariaLabel={`Active projects: ${activeCount}`}
      />
      <StatCell
        label="Submitted"
        value={String(submittedCount)}
        ariaLabel={`Submitted projects: ${submittedCount}`}
      />
      <StatCell
        label="Avg stage"
        value={avgStageDisplay}
        ariaLabel={`Average stage: ${avgStageDisplay}`}
      />
      <StatCell
        label="Open quotes"
        value={openQuotesDisplay}
        ariaLabel={`Open quotes: ${openQuotesDisplay}`}
      />
    </div>
  );
}
