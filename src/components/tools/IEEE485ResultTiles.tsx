"use client";

/**
 * EBATT-930 Sprint 1 — the IEEE 485 result tiles, extracted from
 * `CosmicIEEE485SizingCalculator.tsx` and made lithium-aware.
 *
 * A pure projection: every figure below is read from the shipped
 * `CalculationDetails` or the engine's `lithiumSizing` block; nothing here
 * recomputes a sizing figure. The switch is the block's presence
 * (`lithiumSizing !== null`), never the chemistry string: a pre-LFP-1 stored
 * result carries no block and keeps the lead-acid tiles unchanged.
 */
import React from "react";
import { Plate } from "@/components/ui/Plate";
import {
  BATTERY_SPECS_DISPLAY as BATTERY_SPECS,
  INDUSTRY_FACTORS_DISPLAY as INDUSTRY_FACTORS,
  marginFactorToPercent,
} from "@/lib/calculations/shared/constants-public";
import {
  CHECKED_NOT_SIZED_NOTE,
  REFERENCE_ONLY_NOTE,
} from "@/lib/calculations/shared/reference-only-parameters";
import { TEMPERATURE_INPUT_LABEL } from "@/lib/calculations/shared/temperature-basis-copy";
import type { CalculationDetails } from "../../../generated/types";
import type { IEEE485LithiumSizing } from "@/lib/calculations/shared/ieee485-lithium-result";

export interface IEEE485ResultTilesProps {
  details: CalculationDetails;
  batteryType: string;
  industry: string;
  temperature: string;
  designMargin: string;
  /**
   * The hook's `systemVoltage` string. The spec's §4.1 interface omits it, but
   * §4.2 requires the "System Voltage" summary line unchanged, so the value
   * must reach the component.
   */
  systemVoltage: string;
  /** The engine's block; null (not the chemistry string) selects the lead-acid tiles. */
  lithiumSizing: IEEE485LithiumSizing | null;
}

/** A fraction as a compact percentage: 0.8 → "80", 0.95 → "95", 0.875 → "87.5". */
export function fractionPercent(fraction: number): string {
  return String(Math.round(fraction * 1000) / 10);
}

export function IEEE485ResultTiles(props: IEEE485ResultTilesProps): React.JSX.Element {
  const { details, batteryType, industry, temperature, designMargin, systemVoltage, lithiumSizing } =
    props;

  return (
    <div className="space-y-6" data-testid="ieee485-result-tiles">
      {/* Calculation factor cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Plate level={1} className="p-3">
          <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider">
            Temperature correction factor
          </p>
          <p className="font-mono text-sm text-ink-bright mt-1">
            {details.temperatureFactors.Kt.toFixed(4)}
          </p>
          <p className="text-[10px] text-ink-3 mt-1">
            Capacity correction for cell temperature
          </p>
        </Plate>
        {/* Peukert is a lead-acid reference value; LFP-1 does not use it. */}
        {lithiumSizing === null && (
          <Plate level={1} className="p-3">
            <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider">
              Peukert Number (n)
            </p>
            <p className="font-mono text-sm text-ink-bright mt-1">
              {details.temperatureFactors.adjustedPeukertN.toFixed(4)}
            </p>
            <p className="text-[10px] text-ink-3 mt-1">{REFERENCE_ONLY_NOTE}</p>
          </Plate>
        )}
        <Plate level={1} className="p-3">
          <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider">
            Total Design Margin
          </p>
          <p className="font-mono text-sm text-ink-bright mt-1">
            {marginFactorToPercent(details.capacityFactors.totalMargin)}%
          </p>
          <p className="text-[10px] text-ink-3 mt-1">
            Combined safety and industry margins
          </p>
        </Plate>
        {lithiumSizing === null ? (
          <Plate level={1} className="p-3">
            <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider">
              Effective Aging Factor
            </p>
            <p className="font-mono text-sm text-ink-bright mt-1">
              {details.capacityFactors.effectiveAgingFactor.toFixed(2)}
            </p>
            <p className="text-[10px] text-ink-3 mt-1">
              End-of-life capacity compensation
            </p>
          </Plate>
        ) : (
          <Plate level={1} className="p-3">
            <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider">
              End-of-life fraction
            </p>
            <p className="font-mono text-sm text-ink-bright mt-1">
              {fractionPercent(lithiumSizing.factors.endOfLifeFraction.value)}%
            </p>
            <p className="text-[10px] text-ink-3 mt-1">
              Source: {lithiumSizing.factors.endOfLifeFraction.source} — applied to the
              sized capacity
            </p>
          </Plate>
        )}
      </div>

      {/* Load Profile Analysis */}
      <Plate level={1} className="p-4">
        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider mb-3">
          Load Profile Analysis
        </p>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-sm">
          <div>
            <span className="text-ink-3 text-xs">Duration:</span>
            <span className="ml-2 text-ink-bright font-mono">
              {(details.loadAnalysis.totalDuration * 60).toFixed(0)} min
            </span>
          </div>
          <div>
            <span className="text-ink-3 text-xs">Avg Current:</span>
            <span className="ml-2 text-ink-bright font-mono">
              {details.loadAnalysis.avgCurrent.toFixed(1)} A
            </span>
          </div>
          <div>
            <span className="text-ink-3 text-xs">Peak Current:</span>
            <span className="ml-2 text-ink-bright font-mono">
              {details.loadAnalysis.peakCurrent.toFixed(1)} A
            </span>
          </div>
          <div>
            <span className="text-ink-3 text-xs">Peak/Avg Ratio:</span>
            <span className="ml-2 text-ink-bright font-mono">
              {details.loadAnalysis.peakToAverageRatio.toFixed(2)}
            </span>
          </div>
        </div>
      </Plate>

      {/* System Configuration Summary */}
      <Plate level={1} className="p-4">
        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider mb-2">
          System Configuration Summary
        </p>
        <ul className="text-sm text-ink-2 space-y-1">
          <li>Battery Type: {BATTERY_SPECS[batteryType].name}</li>
          {lithiumSizing === null ? (
            <li>
              Max Depth of Discharge:{" "}
              {(BATTERY_SPECS[batteryType].maxDOD * 100).toFixed(0)}% —{" "}
              {CHECKED_NOT_SIZED_NOTE}
            </li>
          ) : (
            <li>
              Usable capacity:{" "}
              {fractionPercent(lithiumSizing.factors.usableFraction.value)}% (
              {lithiumSizing.factors.usableFraction.source})
            </li>
          )}
          {lithiumSizing === null ? (
            <li>{TEMPERATURE_INPUT_LABEL}: {temperature}°C</li>
          ) : (
            <li>Design temperature: {temperature}°C</li>
          )}
          <li>Industry: {INDUSTRY_FACTORS[industry].description}</li>
          <li>System Voltage: {systemVoltage}V DC</li>
          <li>
            Design Margin: {marginFactorToPercent(parseFloat(designMargin))}%
          </li>
        </ul>
      </Plate>
    </div>
  );
}
