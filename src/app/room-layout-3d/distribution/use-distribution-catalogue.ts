"use client";
/**
 * DISTSWEDIT (EBATT-633 S3): catalogue rows per type for the device pickers (unmounted until DISTSWUI). A type is
 * fetched when a picker of it first opens and cached for the hook's life; an errored type is fetched again (J10).
 */
import { useCallback, useRef, useState } from "react";
import type { ComponentType, PowerComponentInput } from "@/lib/components/types";
import { catalogueUrl } from "@/lib/distribution/topology-edit";

export interface CatalogueTypeState { status: "loading" | "ready" | "error"; rows: PowerComponentInput[] }
export interface DistributionCatalogue {
  byType: Readonly<Partial<Record<ComponentType, CatalogueTypeState>>>;
  /** GETs the type the first time it is called for it; later calls do nothing until an error clears it (J10). Stable identity. */
  request: (type: ComponentType) => void;
}

/** One catalogue per distribution tab: DISTSWUI calls it once and passes the result to every picker. */
export function useDistributionCatalogue(): DistributionCatalogue {
  const [byType, setByType] = useState<DistributionCatalogue["byType"]>({});
  const started = useRef(new Set<ComponentType>());
  const request = useCallback((type: ComponentType): void => {
    if (started.current.has(type)) return;
    started.current.add(type);
    const set = (s: CatalogueTypeState): void => setByType((prev) => ({ ...prev, [type]: s }));
    const fail = (): void => { started.current.delete(type); set({ status: "error", rows: [] }); }; // J10
    set({ status: "loading", rows: [] });
    fetch(catalogueUrl(type), { credentials: "same-origin", cache: "no-store" }) // use-equipment-catalogue.ts:25
      .then((res) => (res.ok ? res.json() : null))
      .then((body: { success?: boolean; result?: { components?: unknown } } | null) => {
        const rows = body?.success ? body.result?.components : undefined;
        if (Array.isArray(rows)) set({ status: "ready", rows: rows as PowerComponentInput[] }); else fail();
      })
      .catch(fail); // shown as the error state, never swallowed
  }, []);
  return { byType, request };
}
