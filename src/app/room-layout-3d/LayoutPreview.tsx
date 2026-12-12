"use client";

import { useMemo } from "react";
import { computeLayout } from "@/lib/3d/layout-calculator";
import { computeOptimalOrientation } from "@/lib/3d/orientation-optimizer";
import type { CabinetTemplate, DEFAULT_CLEARANCES } from "@/lib/3d/cabinet-templates";

export interface LayoutPreviewProps {
  cabinet: CabinetTemplate | null;
  battery: { width: number; height: number; depth: number } | null;
  batteryCount: number;
  clearances: typeof DEFAULT_CLEARANCES;
  nominalVoltage: number;
  /** Callback when user clicks "Apply" on rotation suggestion. */
  onApplyRotation?: () => void;
}

interface PreviewResult {
  blocksWide: number;
  blocksDeep: number;
  perShelf: number;
  shelves: number;
  perCabinet: number;
  cabinetsRequired: number;
  remainingWidth: number;
}

function computePreview(
  cabinet: CabinetTemplate,
  battery: { width: number; height: number; depth: number },
  batteryCount: number,
  clearances: typeof DEFAULT_CLEARANCES,
): PreviewResult | null {
  if (batteryCount < 1) return null;
  if (battery.width <= 0 || battery.height <= 0 || battery.depth <= 0) return null;

  const result = computeLayout({
    cabinet,
    battery,
    totalBatteryCount: batteryCount,
    clearances,
  });

  const layout = result.systemData.layout;
  return {
    blocksWide: layout.max_num_blocks_width,
    blocksDeep: layout.max_num_blocks_depth,
    perShelf: layout.max_blocks_per_shelf,
    shelves: layout.max_shelves_per_compartment,
    perCabinet: result.blocksPerCabinet,
    cabinetsRequired: result.cabinetsRequired,
    remainingWidth: layout.remaining_width_per_shelf,
  };
}

export default function LayoutPreview({
  cabinet,
  battery,
  batteryCount,
  clearances,
  nominalVoltage,
  onApplyRotation,
}: LayoutPreviewProps): React.ReactElement {
  const preview = useMemo(() => {
    if (!cabinet || !battery) return null;
    return computePreview(cabinet, battery, batteryCount, clearances);
  }, [cabinet, battery, batteryCount, clearances]);

  const orientation = useMemo(() => {
    if (!cabinet || !battery || batteryCount < 1) return null;
    if (battery.width <= 0 || battery.height <= 0 || battery.depth <= 0) return null;
    if (battery.width === battery.depth) return null; // square — no rotation benefit
    return computeOptimalOrientation({
      cabinet,
      battery,
      totalBatteryCount: batteryCount,
      clearances,
    });
  }, [cabinet, battery, batteryCount, clearances]);

  const systemVoltage = Math.round(batteryCount * nominalVoltage);

  if (!preview) {
    return (
      <div className="rounded-lg border border-slate-700 bg-slate-900/80 p-3">
        <h3 className="text-xs font-medium text-slate-400 mb-1">Layout Preview</h3>
        <p className="text-xs text-slate-500">Select a cabinet and enter battery dimensions to see layout math.</p>
      </div>
    );
  }

  const overshoot = preview.remainingWidth < 0;

  return (
    <div className="rounded-lg border border-slate-700 bg-slate-900/80 p-3">
      <h3 className="text-xs font-medium text-slate-400 mb-2">Layout Preview</h3>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <span className="text-slate-400">Blocks wide</span>
        <span className="text-slate-200">{preview.blocksWide}</span>
        <span className="text-slate-400">Blocks deep</span>
        <span className="text-slate-200">{preview.blocksDeep}</span>
        <span className="text-slate-400">Per shelf</span>
        <span className="text-slate-200">{preview.perShelf}</span>
        <span className="text-slate-400">Shelves</span>
        <span className="text-slate-200">{preview.shelves}</span>
        <span className="text-slate-400">Per cabinet</span>
        <span className="text-slate-200">{preview.perCabinet}</span>
        <span className="text-slate-400">Cabinets required</span>
        <span className="text-emerald-400 font-medium">{preview.cabinetsRequired}</span>
      </div>

      <div className="mt-2 text-xs text-slate-400">
        {batteryCount} × {nominalVoltage}V = <span className="text-slate-200 font-medium">{systemVoltage}V</span>
      </div>

      {orientation && orientation.rotated && (
        <div className="mt-2 rounded bg-amber-500/10 border border-amber-500/20 px-2 py-1.5 flex items-center justify-between">
          <span className="text-xs text-amber-300">
            Rotated orientation packs {orientation.rotatedCapacity} vs {orientation.normalCapacity} per cabinet
          </span>
          {onApplyRotation && (
            <button
              onClick={onApplyRotation}
              className="ml-2 rounded bg-amber-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-amber-500 transition-colors"
            >
              Apply
            </button>
          )}
        </div>
      )}
      {orientation && !orientation.rotated && orientation.normalCapacity > 0 && (
        <div className="mt-2 text-xs text-slate-500">
          Normal orientation is optimal ({orientation.normalCapacity} per cabinet)
        </div>
      )}

      {overshoot && (
        <div className="mt-2 rounded bg-red-500/10 border border-red-500/20 px-2 py-1 text-xs text-red-300">
          Battery width exceeds available shelf space by {Math.abs(Math.round(preview.remainingWidth))}mm
        </div>
      )}
    </div>
  );
}

export { computePreview };
