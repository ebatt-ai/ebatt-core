"use client";
/**
 * EBATT-593 Sprint 3: the tenant's power_components rows for equipment mode,
 * every review status (unreviewed rows are badged, never hidden). Fetched once,
 * lazily, the first time `enabled` is true, so the studio never pays the GET
 * outside equipment mode and no existing client test sees a new fetch.
 */
import { useEffect, useRef, useState } from "react";
import type { PowerComponentInput } from "@/lib/components/types";

export type EquipmentCatalogueStatus = "idle" | "loading" | "ready" | "error";
export interface EquipmentCatalogue {
  components: PowerComponentInput[];
  status: EquipmentCatalogueStatus;
}

/** The equipment catalogue, fetched once on the first render where `enabled` is true. */
export function useEquipmentCatalogue(enabled: boolean): EquipmentCatalogue {
  const [catalogue, setCatalogue] = useState<EquipmentCatalogue>({ components: [], status: "idle" });
  const startedRef = useRef(false);
  useEffect(() => {
    if (!enabled || startedRef.current) return;
    startedRef.current = true;
    setCatalogue({ components: [], status: "loading" });
    fetch("/api/v1/components?review_status=all", { credentials: "same-origin", cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { success?: boolean; result?: { components?: unknown } } | null) => {
        const rows = body?.success ? body.result?.components : undefined;
        setCatalogue(Array.isArray(rows)
          ? { components: rows as PowerComponentInput[], status: "ready" }
          : { components: [], status: "error" });
      })
      .catch(() => setCatalogue({ components: [], status: "error" })); // shown as the error state, never swallowed
  }, [enabled]);
  return catalogue;
}
