"use client";

import React, { useMemo } from "react";
import { useRequestQuote } from "@/hooks/useRequestQuote";
import {
  EQUIPMENT_SOURCE_TYPE,
  buildEquipmentRfqSourceData,
  serializeEquipmentRfqSourceData,
} from "@/lib/quotes/equipment-rfq";
import type { SceneData } from "@/lib/3d/spatial-bridge";

export interface RequestEquipmentQuotesProps {
  sceneData: SceneData;
  /** project_contexts id (UUID). BomPanel renders this component only when it is non-null. */
  projectId: string;
}

/**
 * EBATT-668 Sprint 1: the Design Studio equipment BOM's **Request quotes**
 * action. Builds the version-1 `equipment_rack` RFQ source from the scene and
 * posts it with the active project id; the page then lands on
 * `/quotes/new?draftId=…`.
 *
 * The source never carries a price — Phase 1A scenes have no catalogue price,
 * so `buildEquipmentRfqSourceData` writes `indicative.unitPriceMinor: null` on
 * every line. It renders null when the scene has no equipment rack or the rack
 * has no lines. Its own component (not inline in BomPanel) because
 * `useRequestQuote` calls `useRouter()`.
 */
export default function RequestEquipmentQuotes({
  sceneData,
  projectId,
}: RequestEquipmentQuotesProps): React.ReactElement | null {
  const source = useMemo(
    () => buildEquipmentRfqSourceData(sceneData, projectId),
    [sceneData, projectId],
  );
  const { requestQuote, isLoading, error } = useRequestQuote({
    sourceType: EQUIPMENT_SOURCE_TYPE,
    sourceDataJson: source ? serializeEquipmentRfqSourceData(source) : "",
    title: source ? `Equipment rack — ${source.profileId}` : "",
    projectId,
  });
  if (source === null || source.lines.length === 0) return null;
  return (
    <div className="pt-1">
      <button
        type="button"
        data-testid="bom-request-quotes"
        disabled={isLoading}
        onClick={() => requestQuote()}
        className="rounded bg-sky-600 px-2 py-1 text-xs text-white disabled:opacity-50"
      >
        {isLoading ? "Requesting…" : "Request quotes"}
      </button>
      {error !== null && <p role="alert" className="text-red-300">{error}</p>}
    </div>
  );
}
