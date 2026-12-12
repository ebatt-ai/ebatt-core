"use client";

import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { INCOMPLETE_DISCHARGE_BADGE, DEACTIVATED_BADGE } from "@/lib/batteries/badge-copy";

/** searchBatteries summary: toBatterySummary() in battery-tools.ts. */
export interface BatterySearchResult {
  id?: number;
  model_name: string;
  manufacturer?: string;
  chemistry?: string;
  nominal_voltage?: number;
  nominal_capacity_ah?: number;
  has_discharge_data?: boolean;
  deactivated?: boolean;
}

/** The battery row inside getBatteryDetail / compareBatteries (batteryRowSchema). */
export interface BatteryRowSummary {
  id?: number;
  model_name: string;
  manufacturer?: string;
  chemistry?: string;
  nominal_voltage?: number;
  nominal_capacity_ah?: number;
  weight_kg?: number | null;
  design_life_years?: number | null;
  dimensions?: { length_mm: number; width_mm: number; height_mm: number };
  has_discharge_data?: boolean;
  deactivated?: boolean;
}

/** getBatteryDetail returns { battery, discharge_rates } (battery-tools.ts). */
export interface BatteryDetail {
  battery: BatteryRowSummary;
  discharge_rates?: Record<string, Record<string, number>>;
}

export interface SearchBatteriesOutput {
  batteries: BatterySearchResult[];
  total: number;
}

export interface CompareBatteriesOutput {
  batteries: BatteryDetail[];
  notFound?: number[];
}

/** A unit is printed only beside a finite number; an absent value renders nothing. */
function withUnit(value: number | null | undefined, unit: string): string | null {
  return typeof value === "number" && Number.isFinite(value) ? `${value}${unit}` : null;
}

/**
 * EBATT-319 §2: data-completeness / lifecycle badges. Strict comparisons only —
 * `has_discharge_data === false` and `deactivated === true`. Absent/undefined
 * flags (old KV-cached shapes) render nothing.
 */
function DataFlagBadges({
  has_discharge_data,
  deactivated,
}: {
  has_discharge_data?: boolean;
  deactivated?: boolean;
}): React.ReactElement | null {
  const incomplete = has_discharge_data === false;
  const isDeactivated = deactivated === true;
  if (!incomplete && !isDeactivated) return null;
  return (
    <div className="mt-0.5 flex flex-col gap-0.5">
      {incomplete && <span className="text-xs text-[--warn]">{INCOMPLETE_DISCHARGE_BADGE}</span>}
      {isDeactivated && <span className="text-xs text-[--fault]">{DEACTIVATED_BADGE}</span>}
    </div>
  );
}

export function SearchBatteriesCard({ data }: { data: SearchBatteriesOutput }): React.ReactElement {
  const batteries = data.batteries ?? [];
  return (
    <ToolCardShell toolName="searchBatteries">
      <div className="mb-2 text-xs font-medium text-[--ink-2]">
        Found {data.total} {data.total === 1 ? "battery" : "batteries"}
      </div>
      <div className="space-y-1">
        {batteries.slice(0, 6).map((b, i) => {
          const detail = [b.chemistry, withUnit(b.nominal_voltage, "V"), withUnit(b.nominal_capacity_ah, "Ah")]
            .filter((part): part is string => Boolean(part))
            .join(" · ");
          return (
            <div key={i} className="rounded bg-[--bg-near]/50 px-2 py-1 text-sm">
              <div className="flex items-center justify-between">
                <span className="font-medium text-[--ink]">{b.model_name}</span>
                {detail !== "" && <span className="text-[--ink-2]">{detail}</span>}
              </div>
              <DataFlagBadges has_discharge_data={b.has_discharge_data} deactivated={b.deactivated} />
            </div>
          );
        })}
        {data.total > 6 && <div className="text-xs text-[--ink-2]">+{data.total - 6} more</div>}
      </div>
    </ToolCardShell>
  );
}

export function BatteryDetailCard({ data }: { data: BatteryDetail }): React.ReactElement {
  const b: Partial<BatteryRowSummary> = data.battery ?? {};
  const rows: Array<{ label: string; value: string }> = [];
  if (b.manufacturer) rows.push({ label: "Manufacturer", value: b.manufacturer });
  if (b.chemistry) rows.push({ label: "Chemistry", value: b.chemistry });
  const voltage = withUnit(b.nominal_voltage, "V");
  if (voltage) rows.push({ label: "Voltage", value: voltage });
  const capacity = withUnit(b.nominal_capacity_ah, "Ah");
  if (capacity) rows.push({ label: "Capacity", value: capacity });
  const weight = withUnit(b.weight_kg, "kg");
  if (weight) rows.push({ label: "Weight", value: weight });
  const designLife = withUnit(b.design_life_years, " years");
  if (designLife) rows.push({ label: "Design Life", value: designLife });
  if (b.dimensions) {
    const { length_mm, width_mm, height_mm } = b.dimensions;
    rows.push({ label: "Dimensions", value: `${length_mm}×${width_mm}×${height_mm}mm` });
  }
  return (
    <ToolCardShell toolName="getBatteryDetail">
      <div className="mb-2">
        <div className="text-sm font-medium text-[--ink]">{b.model_name}</div>
        <DataFlagBadges has_discharge_data={b.has_discharge_data} deactivated={b.deactivated} />
      </div>
      <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        {rows.map((row) => (
          <React.Fragment key={row.label}>
            <div className="text-[--ink-2]">{row.label}</div>
            <div className="text-[--ink]">{row.value}</div>
          </React.Fragment>
        ))}
      </div>
    </ToolCardShell>
  );
}

export function CompareBatteriesCard({ data }: { data: CompareBatteriesOutput }): React.ReactElement {
  const batteries = data.batteries ?? [];
  if (batteries.length === 0) return (
    <ToolCardShell toolName="compareBatteries">
      <pre className="max-h-32 overflow-auto text-xs text-[--ink]">{JSON.stringify(data, null, 2)}</pre>
    </ToolCardShell>
  );
  return (
    <ToolCardShell toolName="compareBatteries">
      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-[--ink-2]">
              <th className="pb-1 pr-3">Model</th>
              <th className="pb-1 pr-3">Chemistry</th>
              <th className="pb-1 pr-3">Voltage</th>
              <th className="pb-1 pr-3">Capacity</th>
              <th className="pb-1 pr-3">Weight</th>
            </tr>
          </thead>
          <tbody>
            {batteries.map((entry, i) => {
              const b: Partial<BatteryRowSummary> = entry.battery ?? {};
              return (
                <tr key={i} className="border-t border-[--rim]/30 text-[--ink]">
                  <td className="py-1 pr-3 font-medium">
                    {b.model_name}
                    <DataFlagBadges has_discharge_data={b.has_discharge_data} deactivated={b.deactivated} />
                  </td>
                  <td className="py-1 pr-3">{b.chemistry ?? ""}</td>
                  <td className="py-1 pr-3">{withUnit(b.nominal_voltage, "V") ?? ""}</td>
                  <td className="py-1 pr-3">{withUnit(b.nominal_capacity_ah, "Ah") ?? ""}</td>
                  <td className="py-1 pr-3">{withUnit(b.weight_kg, "kg") ?? ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </ToolCardShell>
  );
}
