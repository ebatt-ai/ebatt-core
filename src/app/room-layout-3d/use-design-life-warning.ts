"use client";
import { useEffect, useState } from "react";
import type { ProjectContext } from "@/lib/project-context/types";
import {
  designLifeSaveWarning, fetchBatteryDesignLife, storedDesignLife,
} from "@/lib/project-context/design-life";

/** The battery on the form when the current save landed (A3); undefined while not saved. */
interface LandedSave { saved: boolean; batteryId: string | undefined }

/**
 * EBATT-652 (#1656, D2): the shortfall warning after a landed Design Studio save, or null.
 * `batteryId` is FormState.batteryId (a catalogue row id). A3: the id is captured on the render
 * where `saved` turns true, so a battery picked after the save never gets a warning until it is saved.
 */
export function useDesignLifeWarning(
  saved: boolean,
  project: ProjectContext | null,
  batteryId: string | undefined,
  fetchImpl: typeof fetch = fetch,
): string | null {
  const [landed, setLanded] = useState<LandedSave>({ saved, batteryId: saved ? batteryId : undefined });
  if (landed.saved !== saved) setLanded({ saved, batteryId: saved ? batteryId : undefined });
  // On the flip render the state update is pending; compute the same value it will hold.
  const savedBatteryId = landed.saved === saved ? landed.batteryId : saved ? batteryId : undefined;

  const stored = storedDesignLife(project);
  const years = stored?.years ?? null;
  const source = stored?.source ?? null;
  // One key per (saved battery, requirement); null when nothing can be checked.
  const key = years !== null && savedBatteryId ? `${savedBatteryId}|${years}|${source}` : null;
  const [result, setResult] = useState<{ key: string; text: string | null } | null>(null);
  useEffect(() => {
    if (key === null || years === null || !savedBatteryId) return;
    let cancelled = false;
    void fetchBatteryDesignLife(savedBatteryId, fetchImpl).then((battery) => {
      if (!cancelled) setResult({ key, text: battery ? designLifeSaveWarning({ years, source }, battery) : null });
    });
    return () => { cancelled = true; };
  }, [key, years, source, savedBatteryId, fetchImpl]);
  return result !== null && result.key === key ? result.text : null;
}
