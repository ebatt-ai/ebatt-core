"use client";

/**
 * EBATT-953 — one row per value the selected catalogue module filled and the
 * operator has not edited since. Presentational: `marks` is derived by the
 * calculator hook, and a value's row leaves this list when it changes.
 */
import { Kicker } from "@/components/ui/Kicker";
import { Plate } from "@/components/ui/Plate";
import {
  LITHIUM_CATALOGUE_FIELD_ORDER,
  type LithiumCatalogueField,
} from "@/lib/batteries/lithium-catalogue-fill";
import type { LithiumSizingFieldValues } from "@/hooks/useLithiumSizingInputs";

export interface LithiumCatalogueFillProps {
  fields: LithiumSizingFieldValues;
  marks: ReadonlySet<LithiumCatalogueField>;
}

export const LITHIUM_CATALOGUE_FIELD_LABELS: Record<LithiumCatalogueField, string> = {
  cellsInSeries: "cells in series",
  rackAh: "rack capacity",
  continuousC: "continuous rating",
  tier1: "short-time tier 1",
  minDischargeTemperature: "minimum discharge temperature",
  maxDischargeTemperature: "maximum discharge temperature",
  chargeCurrentLimitA: "charge current limit",
  chargeTemperatureMinC: "minimum charge temperature",
  chargeTemperatureMaxC: "maximum charge temperature",
  cellChargeMaxV: "cell charge maximum",
};

const HELPER =
  "Filled from the selected module's stored datasheet values. Edit a value and its catalogue mark clears.";

const VALUE_SUFFIX: Partial<Record<LithiumCatalogueField, string>> = {
  rackAh: " Ah",
  continuousC: " C",
  minDischargeTemperature: " °C",
  maxDischargeTemperature: " °C",
  chargeCurrentLimitA: " A",
  chargeTemperatureMinC: " °C",
  chargeTemperatureMaxC: " °C",
  cellChargeMaxV: " V/cell",
};

function valueOf(key: LithiumCatalogueField, fields: LithiumSizingFieldValues): string {
  if (key === "tier1") {
    return `${fields.tiers[0].cRating} C / ${fields.tiers[0].durationSeconds} s`;
  }
  return `${fields[key]}${VALUE_SUFFIX[key] ?? ""}`;
}

export function LithiumCatalogueFill({ fields, marks }: LithiumCatalogueFillProps) {
  const keys = LITHIUM_CATALOGUE_FIELD_ORDER.filter((key) => marks.has(key));
  if (keys.length === 0) return null;
  return (
    <Plate level={1} className="p-4 mt-4">
      <Kicker color="rim">CATALOGUE FILL</Kicker>
      <p className="mt-1 text-xs text-ink-3">{HELPER}</p>
      <ul className="mt-2 space-y-1">
        {keys.map((key) => (
          <li key={key} data-testid={`lithium-catalogue-${key}`} className="text-xs text-ink-3">
            {LITHIUM_CATALOGUE_FIELD_LABELS[key]}: {valueOf(key, fields)} —{" "}
            <span className="text-rim">catalogue</span>
          </li>
        ))}
      </ul>
    </Plate>
  );
}
