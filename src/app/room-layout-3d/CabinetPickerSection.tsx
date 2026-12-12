"use client";

import { useState } from "react";
import { Box, X } from "lucide-react";
import CabinetPickerModal from "@/components/cabinets/CabinetPickerModal";
import type { CabinetRow } from "@/lib/cabinets/types";
import { CABINET_CATEGORY_LABELS } from "@/lib/cabinets/types";

interface CabinetPickerSectionProps {
  onCabinetSelected: (cabinet: CabinetRow) => void;
}

/**
 * Cabinet picker sub-component for the 3D room layout page.
 * Opens CabinetPickerModal and maps D1 cabinet fields to form.
 * Mirrors BatteryPickerSection.tsx pattern.
 */
export default function CabinetPickerSection({
  onCabinetSelected,
}: CabinetPickerSectionProps): React.ReactElement {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedCabinet, setSelectedCabinet] = useState<CabinetRow | null>(null);

  const handleSelect = (cabinet: CabinetRow): void => {
    setSelectedCabinet(cabinet);
    setPickerOpen(false);
    onCabinetSelected(cabinet);
  };

  const handleClear = (): void => {
    setSelectedCabinet(null);
  };

  return (
    <div className="space-y-2">
      <button
        onClick={() => setPickerOpen(true)}
        className="w-full rounded-lg border border-dashed border-emerald-500/40 bg-emerald-500/5 px-3 py-2.5 text-sm font-medium text-emerald-300 hover:bg-emerald-500/10 transition-colors flex items-center justify-center gap-2 min-h-[44px]"
      >
        <Box className="h-4 w-4" />
        {selectedCabinet ? "Change Cabinet" : "Select Cabinet from Database"}
      </button>

      {selectedCabinet && (
        <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-3 space-y-1.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <div className="text-sm font-medium text-white">{selectedCabinet.name}</div>
              <div className="text-xs text-slate-400">
                {CABINET_CATEGORY_LABELS[selectedCabinet.category]} · {selectedCabinet.mounting_type.replace(/_/g, " ")}
              </div>
            </div>
            <button
              onClick={handleClear}
              className="p-1 text-slate-500 hover:text-slate-300 transition-colors shrink-0"
              title="Clear selection"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
            <span className="text-slate-400">Dimensions</span>
            <span className="text-slate-200">
              {selectedCabinet.width_mm} × {selectedCabinet.depth_mm} × {selectedCabinet.height_mm} mm
            </span>
            <span className="text-slate-400">Compartments</span>
            <span className="text-slate-200">{selectedCabinet.compartments}</span>
            <span className="text-slate-400">Wall Thickness</span>
            <span className="text-slate-200">{selectedCabinet.wall_thickness_mm} mm</span>
            {selectedCabinet.nema_rating && (
              <>
                <span className="text-slate-400">NEMA Rating</span>
                <span className="text-slate-200">{selectedCabinet.nema_rating}</span>
              </>
            )}
            {selectedCabinet.weight_capacity_per_shelf_kg !== null && (
              <>
                <span className="text-slate-400">Shelf Capacity</span>
                <span className="text-slate-200">{selectedCabinet.weight_capacity_per_shelf_kg} kg</span>
              </>
            )}
          </div>
        </div>
      )}

      <CabinetPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={handleSelect}
      />
    </div>
  );
}
