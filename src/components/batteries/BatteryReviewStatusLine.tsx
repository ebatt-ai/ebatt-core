"use client";
/**
 * EBATT-719 Sprint 4 (spec §4.6): the battery review status the studio and the
 * BOM print, read per mount from GET /api/v1/batteries/{id} (never stored).
 */
import { useEffect, useState } from "react";
import {
  batteryReviewStatusLine,
  catalogueBatteryId,
  fetchBatteryReviewStatus,
  type BatteryReviewState,
} from "@/lib/batteries/review-caveat";

/** undefined while loading; null when `batteryId` is not a catalogue id; else the state.
 *  Refetches when the id changes and drops the superseded answer. */
export function useBatteryReviewStatus(batteryId: unknown): BatteryReviewState | null | undefined {
  const id = catalogueBatteryId(batteryId);
  const [state, setState] = useState<BatteryReviewState | null | undefined>(id === null ? null : undefined);
  useEffect(() => {
    if (id === null) {
      setState(null);
      return;
    }
    let cancelled = false;
    setState(undefined);
    void fetchBatteryReviewStatus(id).then((next) => {
      if (!cancelled) setState(next);
    });
    return () => {
      cancelled = true;
    };
  }, [id]);
  return state;
}

/** `Battery data review status: <status>`; renders nothing while loading or without a catalogue battery. */
export default function BatteryReviewStatusLine({
  batteryId,
  className,
}: {
  batteryId: unknown;
  className?: string;
}): React.ReactElement | null {
  const state = useBatteryReviewStatus(batteryId);
  if (!state) return null;
  return (
    <p className={className ?? "text-xs text-slate-400"} data-testid="battery-review-status-line">
      {batteryReviewStatusLine(state)}
    </p>
  );
}
