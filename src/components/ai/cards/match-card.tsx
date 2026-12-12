"use client";

import React from "react";
import { ScoreBar } from "@/components/shared/ScoreBar";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { ResultMetric } from "@/components/ui/ResultMetric";
import { Pill } from "@/components/ui/Pill";
import { Button } from "@/components/ui/Button";

export interface ManufacturerMatchOutput {
  manufacturerId: number;
  manufacturerName: string;
  relevanceScore: number | null;
  matchReasons: string[];
  concerns: string[];
}

export interface MatchManufacturersCardOutput {
  matches: ManufacturerMatchOutput[];
  totalCandidates: number;
  filtersSummary: string;
}

export function ManufacturerMatchCard({
  data,
}: {
  data: MatchManufacturersCardOutput;
}): React.ReactElement {
  const { matches, totalCandidates, filtersSummary } = data;

  if (matches.length === 0) {
    return (
      <ToolCardShell
        toolName="matchManufacturers"
        status="warn"
        kicker="MANUFACTURER MATCH"
      >
        <ResultMetric label="Matches" value={0} description={filtersSummary} />
        <p className="mt-3 text-sm text-ink-2">
          No manufacturers matched the specified criteria. Try broadening your
          search by removing filters, or check that manufacturer profiles are
          configured.
        </p>
      </ToolCardShell>
    );
  }

  const requestQuoteAvailable = (data as any).requestQuoteAvailable === true;

  return (
    <ToolCardShell
      toolName="matchManufacturers"
      status="ok"
      kicker="MANUFACTURER MATCH"
      actions={
        requestQuoteAvailable ? (
          <Button variant="primary" size="sm">
            Request quote
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3">
        <div className="flex items-center gap-3">
          <Pill status="ok" label={`${matches.length} OF ${totalCandidates}`} />
          <span className="text-xs text-ink-2">{filtersSummary}</span>
        </div>

        <div className="space-y-2">
          {matches.map((m) => (
            <div
              key={m.manufacturerId}
              className="rounded border border-rim-hair bg-surface-raised p-3"
            >
              <div className="mb-2 flex items-center gap-2">
                <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-rim/15 text-xs font-semibold text-rim">
                  {m.manufacturerName.charAt(0).toUpperCase()}
                </span>
                <span className="font-display text-sm font-semibold text-ink-bright">
                  {m.manufacturerName}
                </span>
              </div>
              {m.relevanceScore !== null && (
                <ScoreBar
                  label="Relevance"
                  value={Math.round(m.relevanceScore * 100)}
                  suffix="%"
                />
              )}
              {m.matchReasons.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {m.matchReasons.map((reason, i) => (
                    <Pill key={i} status="ok" label={reason} />
                  ))}
                </div>
              )}
              {m.concerns.length > 0 && (
                <div className="mt-1 flex flex-wrap gap-1">
                  {m.concerns.map((concern, i) => (
                    <Pill key={i} status="warn" label={concern} />
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </ToolCardShell>
  );
}
