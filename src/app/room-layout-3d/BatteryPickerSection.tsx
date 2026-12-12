"use client";

import { useState } from "react";
import { AlertTriangle, Battery, X } from "lucide-react";
import BatteryPickerModal from "@/components/batteries/BatteryPickerModal";
import type { PickerBattery, DischargeRateMap } from "@/lib/batteries/schemas";
import type { HydratedBatteryIdentity } from "./use3DHydration";

interface BatteryPickerSectionProps {
  onDimensionsSelected: (dims: {
    batteryWidth: string;
    batteryDepth: string;
    batteryHeight: string;
    nominalVoltage: string;
    /** EBATT-299: weight of one battery block (kg); "" = unknown. */
    batteryWeightKg: string;
    /** BATTID (J7): the catalogue row id; undefined for a user battery (string PickerBattery.id). */
    batteryId: string | undefined;
    batteryModel: string;
    batteryManufacturer: string;
    /** EBATT-820: the picked battery's chemistry, for the enclosure gap warning. */
    chemistry: string;
  }) => void;
  /** BATTID (J4): the card's X; the section clears the form's identity. */
  onCleared?: () => void;
  /**
   * EBATT-270 Sprint 3: read-only identity of the battery loaded from a hydrated
   * project's snapshot. Rendered as the identity card when no manual pick is set
   * (a manual selection wins; clearing it falls back to this card).
   */
  hydratedBattery?: HydratedBatteryIdentity | null;
}

/**
 * Normalized view-model shared by the manual-pick and hydrated identity cards so
 * the markup stays in one place (no drift between the two paths).
 */
interface BatteryIdentityVM {
  modelName: string | null;
  manufacturer: string | null;
  chemistry: string | null;
  nominalVoltage: number | null;
  capacityAh: number | null;
  widthMm: number | null;
  depthMm: number | null;
  heightMm: number | null;
  weightKg: number | null;
  estimated: boolean;
}

/**
 * Renders the battery identity card from a normalized view-model. `onClear`,
 * when provided, renders the clear-X (manual picks only — the hydrated card has
 * no clear affordance). Dimension/weight rows mirror the original manual card 1:1.
 */
function IdentityCard({ vm, onClear }: { vm: BatteryIdentityVM; onClear?: () => void }): React.ReactElement {
  const hasDims = vm.widthMm != null && vm.depthMm != null && vm.heightMm != null;
  return (
    <div className="rounded-lg border border-slate-700 bg-slate-800/50 p-3 space-y-1.5">
      <div className="flex items-start justify-between gap-2">
        <div>
          <div className="text-sm font-medium text-white">{vm.modelName}</div>
          <div className="text-xs text-slate-400">{vm.manufacturer}</div>
        </div>
        {onClear && (
          <button
            onClick={onClear}
            className="p-1 text-slate-500 hover:text-slate-300 transition-colors shrink-0"
            title="Clear selection"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-0.5 text-xs">
        <span className="text-slate-400">Chemistry</span>
        <span className="text-slate-200">{vm.chemistry}</span>
        <span className="text-slate-400">Voltage</span>
        <span className="text-slate-200">{vm.nominalVoltage}V</span>
        <span className="text-slate-400">Capacity</span>
        <span className="text-slate-200">{vm.capacityAh} Ah</span>
        {hasDims && (
          <>
            <span className="text-slate-400">Dimensions</span>
            <span className="text-slate-200">
              {vm.widthMm} × {vm.depthMm} × {vm.heightMm} mm
              {vm.estimated && " (estimated)"}
            </span>
          </>
        )}
        {vm.weightKg !== null && (
          <>
            <span className="text-slate-400">Weight</span>
            <span className="text-slate-200">{vm.weightKg} kg</span>
          </>
        )}
      </div>
      {vm.estimated && (
        <div className="flex items-start gap-2 rounded-md bg-amber-500/10 border border-amber-500/30 px-2.5 py-2 mt-1.5">
          <AlertTriangle className="h-3.5 w-3.5 text-amber-400 shrink-0 mt-0.5" />
          <span className="text-xs text-amber-300">
            This battery has no physical dimensions in its datasheet. Using standard dimensions for layout.
          </span>
        </div>
      )}
    </div>
  );
}

/**
 * Battery picker sub-component for the 3D room layout page.
 * Opens the existing BatteryPickerModal and maps D1 battery
 * dimensions to the 3D form fields.
 *
 * Dimension mapping:
 *   PickerBattery.dimensions.width_mm  → batteryWidth  (across cabinet shelf)
 *   PickerBattery.dimensions.length_mm → batteryDepth  (into cabinet)
 *   PickerBattery.dimensions.height_mm → batteryHeight (vertical)
 */
export default function BatteryPickerSection({
  onDimensionsSelected,
  onCleared,
  hydratedBattery,
}: BatteryPickerSectionProps): React.ReactElement {
  const [pickerOpen, setPickerOpen] = useState(false);
  const [selectedBattery, setSelectedBattery] = useState<PickerBattery | null>(null);
  const [dimensionsEstimated, setDimensionsEstimated] = useState(false);

  const handleSelect = (battery: PickerBattery, _dischargeRates: DischargeRateMap): void => {
    setSelectedBattery(battery);
    setPickerOpen(false);

    const estimated = "dimensionsEstimated" in battery && battery.dimensionsEstimated === true;
    setDimensionsEstimated(estimated);

    onDimensionsSelected({
      batteryWidth: String(battery.dimensions.width_mm),
      batteryDepth: String(battery.dimensions.length_mm),
      batteryHeight: String(battery.dimensions.height_mm),
      nominalVoltage: String(battery.nominal_voltage),
      batteryWeightKg: battery.weight_kg != null ? String(battery.weight_kg) : "",
      batteryId: typeof battery.id === "number" ? String(battery.id) : undefined,
      batteryModel: battery.model_name,
      batteryManufacturer: battery.manufacturer,
      chemistry: battery.chemistry,
    });
  };

  const handleClear = (): void => {
    setSelectedBattery(null);
    setDimensionsEstimated(false);
    onCleared?.();
  };

  // Precedence: a manual pick wins; otherwise fall back to the hydrated identity.
  // Clearing a manual pick returns to the hydrated card when one exists.
  const manualVm: BatteryIdentityVM | null = selectedBattery
    ? {
        modelName: selectedBattery.model_name,
        manufacturer: selectedBattery.manufacturer,
        chemistry: selectedBattery.chemistry,
        nominalVoltage: selectedBattery.nominal_voltage,
        capacityAh: selectedBattery.nominal_capacity_ah,
        widthMm: selectedBattery.dimensions.width_mm,
        depthMm: selectedBattery.dimensions.length_mm,
        heightMm: selectedBattery.dimensions.height_mm,
        weightKg: selectedBattery.weight_kg,
        estimated: dimensionsEstimated,
      }
    : null;
  const hydratedVm: BatteryIdentityVM | null = hydratedBattery
    ? {
        modelName: hydratedBattery.model,
        manufacturer: hydratedBattery.manufacturer,
        chemistry: hydratedBattery.chemistry,
        nominalVoltage: hydratedBattery.nominalVoltageV,
        capacityAh: hydratedBattery.capacityAh,
        widthMm: hydratedBattery.widthMm,
        depthMm: hydratedBattery.depthMm,
        heightMm: hydratedBattery.heightMm,
        weightKg: hydratedBattery.weightKg,
        estimated: false,
      }
    : null;

  return (
    <div className="space-y-2">
      <button
        onClick={() => setPickerOpen(true)}
        className="w-full rounded-lg border border-dashed border-emerald-500/40 bg-emerald-500/5 px-3 py-2.5 text-sm font-medium text-emerald-300 hover:bg-emerald-500/10 transition-colors flex items-center justify-center gap-2 min-h-[44px]"
      >
        <Battery className="h-4 w-4" />
        {selectedBattery ? "Change Battery" : "Select Battery from Database"}
      </button>

      {manualVm ? (
        <IdentityCard vm={manualVm} onClear={handleClear} />
      ) : hydratedVm ? (
        <IdentityCard vm={hydratedVm} />
      ) : null}

      <BatteryPickerModal
        isOpen={pickerOpen}
        onClose={() => setPickerOpen(false)}
        onSelect={handleSelect}
      />
    </div>
  );
}
