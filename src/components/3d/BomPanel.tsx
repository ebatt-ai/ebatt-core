"use client";

import { useCallback } from "react";
import { Download, Copy } from "lucide-react";
import {
  generateBom,
  bomToCsv,
  type BomLineItem,
  type BomSummary,
} from "@/lib/3d/bom-generator";
import type { SceneData } from "@/lib/3d/spatial-bridge";
import type { ComponentReviewStatus } from "@/lib/components/types";
import { RECTIFIER_DESIGN_AID_NOTE, SYSTEM_CONTROLLER_ADVISORY } from "@/lib/calculations/shared/reference-only-parameters"; // owner ruling 2026-10-05; EBATT-601
import { BATTERY_WEIGHT_GAP_NOTE, inCabinetSizingSentence } from "@/lib/3d/bom-battery-in-cabinet";
import { RATINGS_AS_ENTERED_NOTE } from "@/lib/distribution/topology-bom";
import { batteryReviewCaveat, type BatteryReviewState } from "@/lib/batteries/review-caveat";
import { useBatteryReviewStatus } from "@/components/batteries/BatteryReviewStatusLine";
import RequestEquipmentQuotes from "./RequestEquipmentQuotes";

/** Display labels for the table's category cell (EBATT-302 Sprint 3). Copy
 *  and CSV keep the raw machine-readable tokens. Exhaustive Record — a new
 *  category fails tsc here, which is desired. */
const CATEGORY_LABELS: Record<BomLineItem["category"], string> = {
  cabinet: "Cabinet",
  battery: "Battery",
  shelf: "Shelf",
  frame: "Frame",
  "seismic-kit": "Seismic kit",
  "dc-system": "DC system",
  "dc-charger": "Charger enclosure",
  "dc-battery-enclosure": "Battery enclosure",
  "equipment-component": "Equipment",
  cable: "Cable",
};

/** EBATT-597: catalogue review status per equipment line, never hidden (PRD v2 §1). */
const REVIEW_BADGE_CLASS: Record<ComponentReviewStatus, string> = {
  unreviewed: "bg-amber-500/15 text-amber-300",
  verified: "bg-emerald-500/15 text-emerald-300",
  flagged: "bg-red-500/15 text-red-300",
};

const formatKw = (kw: number): string => kw.toLocaleString("en-US", { maximumFractionDigits: 1 });

interface BomPanelProps {
  sceneData: SceneData;
  /** Per-unit battery weight in kg from the frozen snapshot; null when unavailable. */
  weightPerBatteryKg?: number | null;
  /** EBATT-631: lines appended after the scene's (the studio's topology devices); shown, copied and exported
   *  with them. Empty or absent: the panel renders exactly as before. */
  extraLines?: readonly BomLineItem[];
  /** EBATT-668: the active project's id (UUID); when set, the equipment sizing block offers Request quotes. */
  projectId?: string | null;
  /** EBATT-719: the catalogue battery the design holds; no caveat without one. Read per mount. */
  batteryId?: string | null;
}

/** The summary with `extra` appended to its lines; the same object when there are none. Totals are the scene's. */
function withExtraLines(bom: BomSummary, extra: readonly BomLineItem[] | undefined): BomSummary {
  return extra && extra.length > 0 ? { ...bom, lineItems: [...bom.lineItems, ...extra] } : bom;
}

export default function BomPanel({ sceneData, weightPerBatteryKg, extraLines, projectId, batteryId }: BomPanelProps): React.ReactElement {
  const bom: BomSummary = withExtraLines(generateBom(sceneData, weightPerBatteryKg), extraLines);
  const eq = sceneData.equipmentRack;
  const reviewState = useBatteryReviewStatus(batteryId);
  // Documents fail closed: a CSV written while the read is in flight still says "not available".
  const csvState: BatteryReviewState | null = reviewState === undefined ? "unavailable" : reviewState;
  const csvCaveat = batteryReviewCaveat(csvState);
  const shownCaveat = batteryReviewCaveat(reviewState);

  const handleDownloadCsv = useCallback(() => {
    const csv = bomToCsv(bom, csvState);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "bom-room-layout.csv";
    a.click();
    URL.revokeObjectURL(url);
  }, [bom, csvState]);

  const handleCopy = useCallback(() => {
    const lines = bom.lineItems.map(
      (item) =>
        `${item.category}\t${item.model}\t${item.description}\t${item.quantity}\t${item.dimensions ?? "N/A"}`,
    );
    const header = "Category\tModel\tDescription\tQty\tDimensions";
    const text = [header, ...lines, ...(csvCaveat ? ["", csvCaveat] : [])].join("\n");
    navigator.clipboard.writeText(text);
  }, [bom, csvCaveat]);

  if (bom.lineItems.length === 0) return <></>;

  return (
    <div className="rounded-lg border border-slate-800 bg-slate-900/50 p-4">
      <div className="flex items-center justify-between mb-3">
        <h3 className="text-sm font-medium text-slate-200">Bill of Materials</h3>
        <div className="flex gap-2">
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 rounded px-2 py-1 text-xs text-slate-400 hover:bg-slate-800 hover:text-slate-200 transition-colors"
            title="Copy to clipboard"
          >
            <Copy className="h-3 w-3" /> Copy
          </button>
          <button
            onClick={handleDownloadCsv}
            className="flex items-center gap-1 rounded px-2 py-1 text-xs text-emerald-400 hover:bg-emerald-500/10 transition-colors"
            title="Download CSV"
          >
            <Download className="h-3 w-3" /> CSV
          </button>
        </div>
      </div>

      <table className="w-full text-xs">
        <thead>
          <tr className="text-slate-500 border-b border-slate-800">
            <th className="text-left py-1.5 font-medium">Item</th>
            <th className="text-left py-1.5 font-medium">Model</th>
            <th className="text-left py-1.5 font-medium">Description</th>
            <th className="text-right py-1.5 font-medium">Qty</th>
            <th className="text-right py-1.5 font-medium">Dimensions</th>
          </tr>
        </thead>
        <tbody>
          {/* The key carries the index: an equipment BOM has one line per slot,
              all of one category, so `item.category` alone would collide. */}
          {bom.lineItems.map((item, i) => (
            <tr key={`${item.category}-${i}`} className="border-b border-slate-800/50">
              {/* No CSS `capitalize` — it would re-uppercase "kit" in
                  "Seismic kit"; the map supplies exact casing. */}
              <td className="py-1.5 text-slate-400">{CATEGORY_LABELS[item.category]}</td>
              <td className="py-1.5 text-slate-200">{item.model}</td>
              <td className="py-1.5 text-slate-200">
                {item.description}
                {item.reviewStatus && (
                  <span
                    data-testid="bom-review-badge"
                    className={`ml-1.5 rounded px-1 py-0.5 text-[10px] ${REVIEW_BADGE_CLASS[item.reviewStatus]}`}
                  >
                    {item.reviewStatus}
                  </span>
                )}
              </td>
              <td className="py-1.5 text-right text-slate-200">{item.quantity}</td>
              <td className="py-1.5 text-right text-slate-400 font-mono text-[11px]">
                {item.dimensions ?? "—"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>

      {shownCaveat && (
        <p data-testid="bom-battery-review-caveat" className="mt-3 text-xs text-amber-300">
          {shownCaveat}
        </p>
      )}

      <div className="mt-3 pt-2 border-t border-slate-800 grid grid-cols-4 gap-2 text-xs">
        <div>
          <span className="text-slate-500">{sceneData.dcSystem ? "Enclosures" : sceneData.rackConfig ? "Racks" : "Cabinets"}</span>
          <span className="ml-1 text-emerald-400 font-medium">{bom.totalCabinets}</span>
        </div>
        <div>
          <span className="text-slate-500">Batteries</span>
          <span className="ml-1 text-emerald-400 font-medium">{bom.totalBatteries}</span>
        </div>
        <div>
          <span className="text-slate-500">Footprint</span>
          <span className="ml-1 text-emerald-400 font-medium">{bom.totalFootprintM2.toFixed(2)} m²</span>
        </div>
        <div>
          <span className="text-slate-500">Weight</span>
          <span className="ml-1 text-emerald-400 font-medium">
            {bom.totalWeightKg != null ? `${bom.totalWeightKg.toFixed(1)} kg` : "—"}
          </span>
        </div>
      </div>

      {extraLines && extraLines.length > 0 && (
        <p data-testid="bom-distribution-note" className="mt-3 text-xs text-amber-300">{RATINGS_AS_ENTERED_NOTE}</p>
      )}

      {eq && (
        // PRD v2 §6 item 11 / ADR-017 (e), owner ruling 2026-10-05: derived rectifier
        // sizing carries the rectifier design-aid note verbatim.
        <div data-testid="bom-equipment-sizing" className="mt-3 pt-2 border-t border-slate-800 space-y-1 text-xs">
          <p className="text-slate-300">
            Rectifier modules {eq.moduleCount} in {eq.subrackCount} sub-rack{eq.subrackCount === 1 ? "" : "s"}
            {" · "}{formatKw(eq.rectifierKwInstalled)} kW installed
          </p>
          <p data-testid="bom-design-aid-note" className="text-amber-300">{RECTIFIER_DESIGN_AID_NOTE}</p>
          {projectId ? <RequestEquipmentQuotes sceneData={sceneData} projectId={projectId} /> : null}
          {/* EBATT-603: the advisory remains only where the summary carries no controller (provision
              unknown, or its controller row did not resolve); 'slot'/'external' add a BOM line,
              'integrated' the note below. */}
          {eq.moduleCount > 0 && eq.controller === undefined && (
            <p data-testid="bom-controller-advisory" className="text-amber-300">{SYSTEM_CONTROLLER_ADVISORY}</p>
          )}
          {eq.controller?.provision === "integrated" && (
            <p data-testid="bom-controller-included" className="text-slate-300">
              Controller: included in {eq.controller.subrackName}
            </p>
          )}
          {/* EBATT-606: the in-cabinet sizing sentence, its notes (hydrogen, vented, partial placement)
              and the battery-weight gap, all read from the summary the BOM lines were computed from. */}
          {eq.batteriesInCabinet && (
            <>
              <p data-testid="bom-battery-in-cabinet-sizing" className="text-slate-300">
                {inCabinetSizingSentence(eq.batteriesInCabinet)}
              </p>
              {eq.batteriesInCabinet.notes.map((n, i) => (
                <p key={`${i}-${n}`} data-testid="bom-battery-in-cabinet-note" className="text-amber-300">{n}</p>
              ))}
              {eq.batteriesInCabinet.dataGaps.includes("battery-weight") && (
                <p data-testid="bom-data-gap" className="text-slate-400">{BATTERY_WEIGHT_GAP_NOTE}</p>
              )}
            </>
          )}
          {eq.dataGaps.map((g) => (
            <p key={`${g.componentId}-${g.field}`} data-testid="bom-data-gap" className="text-slate-400">
              Data gap: {g.componentId} has no {g.field}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}
