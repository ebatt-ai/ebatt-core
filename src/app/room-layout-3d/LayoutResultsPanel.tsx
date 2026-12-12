"use client";

// EBATT-253 Sprint 5: candidate/results sidebar extracted from RoomLayout3DClient.
// Presentational only — renders the candidate comparison cards (scores, optional
// thumbnail, rack count, per-card kg/m² floor loading), violations, and
// room-analysis blocks. Owns the local `violationsOpen` + `showAll` disclosure state.
// Returns null when there is no result/selected candidate (preserves the prior
// `{result && selected && (...)}` gating). Does NOT touch the [Design | Safety]
// rail or the form sidebar.

import { useState } from "react";
import { AlertTriangle, ChevronDown, ChevronUp } from "lucide-react";

import { ScoreBar } from "@/components/shared/ScoreBar";
import type { LayoutOptimizationResult } from "@/lib/spatial/types";
import CandidateThumbnail from "./CandidateThumbnail";

interface LayoutResultsPanelProps {
  result: LayoutOptimizationResult | null;
  selectedIndex: number;
  onCandidateSwitch: (index: number) => void;
  /** EBATT-296: room dims (meters) for card thumbnails — pass sceneData.room.
   *  Optional; when absent the cards render without thumbnails. */
  room?: { length: number; width: number } | null;
  /** EBATT-601: true for an equipment-bridge result. The card's Max Batteries and recommended
   *  arrangement describe a battery layout. Absent ⇒ shown (every pre-existing call site). */
  roomAnalysisHidden?: boolean;
}

/** Cards shown before the "Show all N" disclosure. */
const DEFAULT_VISIBLE_CARDS = 3;

export default function LayoutResultsPanel({
  result,
  selectedIndex,
  onCandidateSwitch,
  room,
  roomAnalysisHidden,
}: LayoutResultsPanelProps): React.ReactElement | null {
  const [violationsOpen, setViolationsOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const selected = result?.candidates[selectedIndex] ?? null;
  const roomAnalysis = result?.roomAnalysis ?? null;

  if (!result || !selected) return null;

  // Preserve ORIGINAL candidate indices through the slice so onCandidateSwitch(i)
  // and aria-pressed reference the real candidate, not the visible-list position.
  const indexed = result.candidates.map((c, i) => ({ c, i }));
  const visible = showAll ? indexed : indexed.slice(0, DEFAULT_VISIBLE_CARDS);

  return (
    <>
      {/* Candidate comparison cards — each carries its own scores, an optional
          floor-plan thumbnail, a rack count, and a violation badge.
          EBATT-374: data-testid is the scoping root for card queries. Cards are
          NOT the only aria-pressed buttons on this page — VentPortPanel's
          inlet/outlet arm buttons precede them and ViewToolbarOverlay's three
          toggles follow, so page-wide `button[aria-pressed]` over-selects 8 for
          3 cards. Pinned by __tests__/candidate-card-locator-scope.test.tsx. */}
      <div className="space-y-2" data-testid="candidate-cards">
        {visible.map(({ c, i }) => (
          <button
            key={c.id}
            onClick={() => onCandidateSwitch(i)}
            aria-pressed={i === selectedIndex}
            className={`w-full rounded-lg border p-3 text-left transition-colors ${
              i === selectedIndex
                ? "border-emerald-500 bg-emerald-500/10"
                : "border-slate-800 bg-slate-900/50 hover:border-slate-600"
            }`}
          >
            <div className="flex items-center justify-between text-xs font-medium">
              <span className="text-slate-200">
                {c.arrangement.replace("_", " ")}
              </span>
              <span className={i === selectedIndex ? "text-emerald-400" : "text-slate-400"}>
                {Math.round(c.scores.composite * 100)}%
              </span>
            </div>
            {room && <CandidateThumbnail candidate={c} room={room} />}
            <div className="mt-2 space-y-1">
              <ScoreBar label="Space" value={c.scores.spaceUtilization * 100} suffix="%" />
              <ScoreBar label="Access" value={c.scores.accessibility * 100} suffix="%" />
              <ScoreBar label="Compliance" value={c.scores.compliance * 100} suffix="%" />
            </div>
            <div className="mt-1.5 flex items-center gap-3 text-xs text-slate-400">
              <span>{c.rackCount}/{c.requestedCount} racks</span>
              {typeof c.floorLoadingKgM2 === "number" && (
                <span title="indicative — structural verification by others">
                  {Math.round(c.floorLoadingKgM2)} kg/m²
                </span>
              )}
              {c.violations.length > 0 ? (
                <span className="flex items-center gap-1 text-amber-300">
                  <AlertTriangle className="h-3 w-3" />
                  {c.violations.length}
                </span>
              ) : (
                <span className="text-emerald-400">Compliant</span>
              )}
            </div>
          </button>
        ))}
        {result.candidates.length > DEFAULT_VISIBLE_CARDS && (
          <button
            onClick={() => setShowAll(!showAll)}
            className="w-full rounded-lg border border-slate-800 bg-slate-900/50 px-3 py-1.5 text-xs text-slate-400 hover:border-slate-600 transition-colors"
          >
            {showAll ? "Show fewer" : `Show all ${result.candidates.length}`}
          </button>
        )}
      </div>

      {/* Violations */}
      {selected.violations.length > 0 && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/5 p-3">
          <button
            onClick={() => setViolationsOpen(!violationsOpen)}
            className="flex items-center gap-2 text-xs font-medium text-amber-300 w-full"
          >
            <AlertTriangle className="h-3 w-3" />
            {selected.violations.length} Violation{selected.violations.length > 1 ? "s" : ""}
            {violationsOpen ? <ChevronUp className="ml-auto h-3 w-3" /> : <ChevronDown className="ml-auto h-3 w-3" />}
          </button>
          {violationsOpen && (
            <div className="mt-2 space-y-1">
              {selected.violations.map((v, i) => (
                <div key={`v-${i}`} className="rounded bg-slate-800/50 p-2 text-xs">
                  <span className="text-slate-300">{v.placementLabel} — {v.direction}</span>
                  <span className="text-slate-500 ml-2">{v.standard}</span>
                  <div className="text-amber-400/80 mt-0.5">{v.suggestion}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Room analysis */}
      {roomAnalysis && !roomAnalysisHidden && (
        <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-3">
          <h3 className="text-xs font-medium text-slate-300 mb-1">Room Analysis</h3>
          <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs text-slate-400">
            <span>Aspect Ratio</span>
            <span className="text-slate-200">{roomAnalysis.aspectRatio.toFixed(2)}</span>
            <span>Usable Area</span>
            <span className="text-slate-200">{roomAnalysis.usableArea.toFixed(1)} m²</span>
            <span>Recommended</span>
            <span className="text-slate-200">{roomAnalysis.recommendedArrangement.replace("_", " ")}</span>
            <span>Max Batteries</span>
            <span className="text-slate-200">{roomAnalysis.maxBatteryCount}</span>
          </div>
        </div>
      )}
    </>
  );
}
