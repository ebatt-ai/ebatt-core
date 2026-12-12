"use client";

import { useState, useEffect } from "react";
import { Loader2, Upload } from "lucide-react";
import type {
  BatteryChemistry,
  DischargeRateMap,
  PickerBattery,
} from "@/lib/batteries/schemas";
import type { UserBatteryRow } from "@/lib/user-batteries/schemas";
import { getDefaultDimensions, hasMissingDimensions } from "@/lib/batteries/dimension-defaults";

interface UserDischargeRateRow {
  end_voltage_vpc: number;
  duration_minutes: number;
  amps: number;
}

interface UserBatteryTabProps {
  onSelect: (battery: PickerBattery, dischargeRates: DischargeRateMap) => void;
  isOpen: boolean;
}

/** Convert user discharge rate rows to the nested DischargeRateMap format. */
export function mapUserDischargeRatesToMap(
  rates: UserDischargeRateRow[],
): DischargeRateMap {
  const map: DischargeRateMap = {};
  for (const rate of rates) {
    const voltageKey = String(rate.end_voltage_vpc);
    const durationKey = String(rate.duration_minutes);
    if (!map[voltageKey]) {
      map[voltageKey] = {};
    }
    map[voltageKey][durationKey] = rate.amps;
  }
  return map;
}

/** Convert a UserBatteryRow to the unified PickerBattery shape. */
export function mapUserBatteryToPickerBattery(
  row: UserBatteryRow,
): PickerBattery & { dimensionsEstimated: boolean } {
  const chemistry = row.chemistry as BatteryChemistry;
  const estimated = hasMissingDimensions(row.length_mm, row.width_mm, row.height_mm);
  const defaults = estimated ? getDefaultDimensions(chemistry) : null;

  return {
    id: row.id,
    source: "user",
    manufacturer: row.manufacturer ?? "Unknown",
    model_name: row.model_name,
    product_range: row.product_range ?? null,
    chemistry,
    nominal_voltage: row.nominal_voltage,
    cell_count: row.cell_count ?? 0,
    nominal_capacity_ah: row.nominal_capacity_ah,
    weight_kg: row.weight_kg ?? null,
    dimensions: {
      length_mm: row.length_mm ?? defaults?.length_mm ?? 400,
      width_mm: row.width_mm ?? defaults?.width_mm ?? 200,
      height_mm: row.height_mm ?? defaults?.height_mm ?? 250,
    },
    design_life_years: row.design_life_years ?? null,
    dimensionsEstimated: estimated,
  };
}

export default function UserBatteryTab({
  onSelect,
  isOpen,
}: UserBatteryTabProps) {
  const [batteries, setBatteries] = useState<UserBatteryRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;

    const fetchUserBatteries = async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await fetch("/api/v1/user-batteries", {
          cache: "no-store",
        });
        if (!res.ok) {
          throw new Error(`Failed to load batteries (${res.status})`);
        }
        const data = await res.json();
        if (!data.success) {
          throw new Error(data.error?.message ?? "Failed to load batteries");
        }
        setBatteries(data.result.batteries);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to load batteries",
        );
        setBatteries([]);
      } finally {
        setLoading(false);
      }
    };

    fetchUserBatteries();
  }, [isOpen]);

  const handleRowClick = async (row: UserBatteryRow) => {
    setSelectingId(row.id);
    try {
      const res = await fetch(`/api/v1/user-batteries/${row.id}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        throw new Error(`Failed to load battery details (${res.status})`);
      }
      const data = await res.json();
      if (!data.success) {
        throw new Error(
          data.error?.message ?? "Failed to load battery details",
        );
      }
      const pickerBattery = mapUserBatteryToPickerBattery(data.result);
      const dischargeRates = mapUserDischargeRatesToMap(
        data.result.dischargeRates ?? [],
      );
      onSelect(pickerBattery, dischargeRates);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load battery details",
      );
    } finally {
      setSelectingId(null);
    }
  };

  return (
    <div className="flex-1 overflow-auto px-6 py-3">
      {error && (
        <div className="mb-3 px-4 py-3 bg-red-900/30 border border-red-700/50 rounded-lg text-sm text-red-300">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center py-16">
          <Loader2 size={24} className="animate-spin text-slate-400" />
          <span className="ml-3 text-slate-400">Loading your batteries...</span>
        </div>
      ) : batteries.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-slate-400">
          <Upload size={32} className="mb-3 opacity-50" />
          <p className="text-sm mb-1">No uploaded batteries yet</p>
          <p className="text-xs text-slate-500">
            Use the AI Assistant to upload a battery datasheet.
          </p>
        </div>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-slate-700 text-xs text-slate-400 uppercase tracking-wider">
              <th className="text-left py-2 pr-3">Model</th>
              <th className="text-left py-2 pr-3 hidden sm:table-cell">
                Chemistry
              </th>
              <th className="text-right py-2 pr-3">Voltage</th>
              <th className="text-right py-2 pr-3">Capacity</th>
              <th className="text-right py-2 pr-3 hidden md:table-cell">
                Weight
              </th>
            </tr>
          </thead>
          <tbody>
            {batteries.map((b) => (
              <tr
                key={b.id}
                onClick={() =>
                  selectingId === null && handleRowClick(b)
                }
                className={`border-b border-slate-800 transition-colors cursor-pointer ${
                  selectingId === b.id
                    ? "bg-teal-900/30"
                    : "hover:bg-slate-800/70"
                }`}
              >
                <td className="py-2.5 pr-3">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-white">
                      {b.model_name}
                    </span>
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-teal-900/50 text-teal-300 border border-teal-700/50">
                      Your battery
                    </span>
                  </div>
                  <div className="text-xs text-slate-500">
                    {b.manufacturer ?? "Unknown"}
                  </div>
                </td>
                <td className="py-2.5 pr-3 text-slate-300 hidden sm:table-cell">
                  {b.chemistry}
                </td>
                <td className="py-2.5 pr-3 text-right text-slate-300 tabular-nums">
                  {b.nominal_voltage}V
                </td>
                <td className="py-2.5 pr-3 text-right text-slate-300 tabular-nums">
                  {b.nominal_capacity_ah} Ah
                </td>
                <td className="py-2.5 pr-3 text-right text-slate-300 tabular-nums hidden md:table-cell">
                  {b.weight_kg !== null ? `${b.weight_kg} kg` : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {/* Loading overlay for row selection */}
      {selectingId !== null && (
        <div className="absolute inset-0 bg-slate-900/50 flex items-center justify-center rounded-2xl">
          <div className="flex items-center gap-3 bg-slate-800 px-6 py-3 rounded-xl border border-slate-700">
            <Loader2 size={20} className="animate-spin text-teal-400" />
            <span className="text-slate-200">Loading battery data...</span>
          </div>
        </div>
      )}
    </div>
  );
}
