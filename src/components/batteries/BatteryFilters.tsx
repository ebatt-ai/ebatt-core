"use client";

import { BATTERY_CHEMISTRIES } from "@/lib/batteries/schemas";

const KNOWN_VOLTAGES = [2.0, 3.2, 6.0, 12.0] as const;

export interface BatteryFilterValues {
  chemistry: string;
  voltage: string;
  minCapacity: string;
  maxCapacity: string;
}

interface BatteryFiltersProps {
  filters: BatteryFilterValues;
  onFilterChange: (filters: BatteryFilterValues) => void;
  disabled?: boolean;
}

const DEFAULT_FILTERS: BatteryFilterValues = {
  chemistry: "",
  voltage: "",
  minCapacity: "",
  maxCapacity: "",
};

export default function BatteryFilters({
  filters,
  onFilterChange,
  disabled = false,
}: BatteryFiltersProps) {
  const update = (partial: Partial<BatteryFilterValues>) => {
    onFilterChange({ ...filters, ...partial });
  };

  const handleReset = () => {
    onFilterChange(DEFAULT_FILTERS);
  };

  const hasActiveFilters =
    filters.chemistry ||
    filters.voltage ||
    filters.minCapacity ||
    filters.maxCapacity;

  const inputClass =
    "bg-slate-800 border border-slate-600 text-slate-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 focus:border-transparent disabled:opacity-50";

  return (
    <div className="flex flex-col sm:flex-row flex-wrap gap-3 items-start sm:items-end">
      <div className="flex flex-col gap-1">
        <label className="text-xs text-slate-400 font-medium">Chemistry</label>
        <select
          value={filters.chemistry}
          onChange={(e) => update({ chemistry: e.target.value })}
          disabled={disabled}
          className={inputClass}
        >
          <option value="">All</option>
          {BATTERY_CHEMISTRIES.map((chem) => (
            <option key={chem} value={chem}>
              {chem}
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-xs text-slate-400 font-medium">Voltage</label>
        <select
          value={filters.voltage}
          onChange={(e) => update({ voltage: e.target.value })}
          disabled={disabled}
          className={inputClass}
        >
          <option value="">All</option>
          {KNOWN_VOLTAGES.map((v) => (
            <option key={v} value={String(v)}>
              {v}V
            </option>
          ))}
        </select>
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-xs text-slate-400 font-medium">
          Min Capacity (Ah)
        </label>
        <input
          type="number"
          value={filters.minCapacity}
          onChange={(e) => update({ minCapacity: e.target.value })}
          placeholder="Min"
          min="0"
          disabled={disabled}
          className={`${inputClass} w-28`}
        />
      </div>

      <div className="flex flex-col gap-1">
        <label className="text-xs text-slate-400 font-medium">
          Max Capacity (Ah)
        </label>
        <input
          type="number"
          value={filters.maxCapacity}
          onChange={(e) => update({ maxCapacity: e.target.value })}
          placeholder="Max"
          min="0"
          disabled={disabled}
          className={`${inputClass} w-28`}
        />
      </div>

      {hasActiveFilters && (
        <button
          onClick={handleReset}
          disabled={disabled}
          className="text-sm text-slate-400 hover:text-blue-400 px-3 py-2 rounded-lg hover:bg-slate-800/50 transition-colors disabled:opacity-50"
        >
          Reset filters
        </button>
      )}
    </div>
  );
}
