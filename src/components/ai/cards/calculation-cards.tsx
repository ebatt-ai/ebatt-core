"use client";

import React from "react";
import { ToolCardShell } from "@/components/ui/ToolCardShell";
import { ResultMetric } from "@/components/ui/ResultMetric";
import { ResultTable } from "@/components/ui/ResultTable";
import { Pill } from "@/components/ui/Pill";
import { IEEE485_ACCURACY_NOTICE } from "@/lib/calculations/shared/constants-public";
import { buildCalcResultRows, type CalcResultFields } from "./calc-result-fields";
import { LithiumResultCard } from "./lithium-result-card";
import { DutyCycleSection, type DutyCycleCardData } from "./duty-cycle-section";

/**
 * The tool's full result shape; the three current/aging fields stay unrendered.
 * The display fields (and the shared row builder) live in `calc-result-fields`.
 */
export interface CalcResult extends CalcResultFields, DutyCycleCardData {
  peakCurrentA?: number;
  avgCurrentA?: number;
  agingFactor?: number;
  warnings?: string[];
  complianceNotes?: string[];
  /**
   * EBATT-BUGFIX-3044: present ONLY when the engine result carried its
   * `lithiumSizing` block (ADR-077). The standard label switches on this field,
   * never on the chemistry string; a pre-LFP-1 saved result has no block.
   */
  lithiumSizing?: { methodVersion?: string } | null;
}

export function CalculationCard({ data }: { data: CalcResult }): React.ReactElement {
  if (data.lithiumSizing != null) {
    return <LithiumResultCard data={data} />;
  }

  const isCompliant = (data.warnings?.length ?? 0) === 0;
  const rows = buildCalcResultRows(data);

  return (
    <ToolCardShell toolName="calculateIEEE485" status="ok" kicker="IEEE 485 · BATTERY SIZING">
      <div className="space-y-3">
        {/* Accuracy notice copy owner: IEEE485_ACCURACY_NOTICE (constants-public).
            Lead-acid only; LithiumResultCard renders the LFP-1 caveat (ADR-077). */}
        <div
          role="alert"
          data-testid="ieee485-accuracy-notice-calc-card"
          className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2"
        >
          <p className="text-xs font-semibold text-amber-300">
            {IEEE485_ACCURACY_NOTICE.heading}
          </p>
          <p className="mt-1 text-xs text-amber-200/90">
            {IEEE485_ACCURACY_NOTICE.body}
          </p>
        </div>
        <ResultMetric
          label="Required capacity"
          value={data.requiredCapacityAh}
          unit="Ah"
        />
        <DutyCycleSection data={data} />
        {rows.length > 0 && <ResultTable rows={rows} />}
        {isCompliant && <Pill status="ok" label="IEEE 485 COMPLIANT" />}
      </div>
    </ToolCardShell>
  );
}

/** H2 zone calculation AI tool output shape (token-efficient, no grid cells). */
export interface H2ZoneCalcZoneSummary {
  zone: string;
  cellCount: number;
  areaPercent: number;
}

export interface H2ZoneCalcOutput {
  isCompliant: boolean;
  safeAreaPercent: number;
  dangerAreaPercent: number;
  maxConcentration: number;
  minConcentration: number;
  gridSize: { rows: number; cols: number };
  zoneSummary: H2ZoneCalcZoneSummary[];
  recommendations: string[];
}

const ZONE_CARD_COLORS: Record<string, { bg: string; text: string }> = {
  safe: { bg: "bg-[--ok]/20", text: "text-[--ok]" },
  caution: { bg: "bg-[--warn]/20", text: "text-[--warn]" },
  warning: { bg: "bg-[--warn]/20", text: "text-[--warn]" },
  danger: { bg: "bg-[--fault]/20", text: "text-[--fault]" },
};

export function H2ZoneCalculationCard({ data }: { data: H2ZoneCalcOutput }): React.ReactElement {
  const { isCompliant, safeAreaPercent, dangerAreaPercent, maxConcentration, zoneSummary, recommendations } = data;

  return (
    <ToolCardShell toolName="calculateH2Zone" status={isCompliant ? "ok" : "fault"}>
      {/* Header with compliance badge */}
      <div className="mb-2 flex items-center gap-2">
        <span className={`text-xs font-semibold px-2 py-0.5 rounded ${isCompliant ? "bg-[--ok]/20 text-[--ok]" : "bg-[--fault]/20 text-[--fault]"}`}>
          {isCompliant ? "COMPLIANT" : "NON-COMPLIANT"}
        </span>
        <span className="text-xs text-[--ink-2]">EN 50272-2 H2 Zone Analysis</span>
      </div>

      {/* Key metrics */}
      <div className="grid grid-cols-3 gap-2 mb-3 text-xs">
        <div>
          <div className="text-[--ink-2]">Max H2</div>
          <div className={`font-medium ${maxConcentration >= 2.0 ? "text-[--fault]" : maxConcentration >= 1.0 ? "text-[--warn]" : "text-[--ok]"}`}>
            {maxConcentration.toFixed(2)}%
          </div>
        </div>
        <div>
          <div className="text-[--ink-2]">Safe Area</div>
          <div className="font-medium text-[--ok]">{safeAreaPercent.toFixed(1)}%</div>
        </div>
        <div>
          <div className="text-[--ink-2]">Danger Area</div>
          <div className={`font-medium ${dangerAreaPercent > 0 ? "text-[--fault]" : "text-[--ink]"}`}>
            {dangerAreaPercent.toFixed(1)}%
          </div>
        </div>
      </div>

      {/* Zone breakdown bars */}
      <div className="mb-3 space-y-1">
        {zoneSummary.map((z) => {
          const colors = ZONE_CARD_COLORS[z.zone] ?? ZONE_CARD_COLORS.safe;
          return (
            <div key={z.zone} className="flex items-center gap-2 text-xs">
              <span className={`w-16 capitalize ${colors.text}`}>{z.zone}</span>
              <div className="flex-1 h-3 bg-[--bg-near] rounded overflow-hidden">
                <div
                  className={`h-full rounded ${colors.bg}`}
                  style={{ width: `${Math.max(z.areaPercent, 1)}%` }}
                />
              </div>
              <span className="w-12 text-right text-[--ink-2]">{z.areaPercent.toFixed(1)}%</span>
            </div>
          );
        })}
      </div>

      {/* Recommendations */}
      {recommendations.length > 0 && (
        <div className="border-t border-[--rim]/30 pt-2">
          <div className="text-xs text-[--ink-2] mb-1">Recommendations</div>
          <ul className="text-xs text-[--ink] space-y-1">
            {recommendations.map((rec, i) => (
              <li key={i} className="flex gap-1">
                <span className="text-[--ink-2]">•</span>
                <span>{rec}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ToolCardShell>
  );
}

/** Ventilation design AI tool output shape. */
export interface VentilationDesignComplianceCheck {
  standard: string;
  passed: boolean;
  description: string;
}

export interface VentilationDesignOutput {
  hybridSplit: {
    naturalPercentage: number;
    forcedPercentage: number;
    naturalFlow: number;
    forcedFlow: number;
    minimumAperture: number;
    isCompliant: boolean;
  };
  environmentalCorrections: {
    temperatureFactor: number;
    pressureFactor: number;
    combinedFactor: number;
  };
  correctedVentilationFlow: number;
  fanSystem: {
    baseFans: number;
    redundancy: number;
    totalFans: number;
    perFanFlow: number;
    ductArea: number;
    ductDiameter: number;
    designVelocity: number;
    configuration: string;
  };
  apertureArea: number;
  equivalentDiameter: number;
  compliance: VentilationDesignComplianceCheck[];
  recommendations: string[];
  warnings: string[];
}

export function VentilationDesignCard({ data }: { data: VentilationDesignOutput }): React.ReactElement {
  const allPassed = data.compliance.every((c) => c.passed);

  return (
    <ToolCardShell toolName="calculateVentilation" status={allPassed ? "ok" : "warn"}>
      {/* Header */}
      <div className="mb-2 flex items-center gap-2">
        <span className={`text-xs font-semibold px-2 py-0.5 rounded ${allPassed ? "bg-[--rim]/20 text-[--rim]" : "bg-[--warn]/20 text-[--warn]"}`}>
          {allPassed ? "COMPLIANT" : "ISSUES FOUND"}
        </span>
        <span className="text-xs text-[--ink-2]">EN 50272-2 Ventilation Design</span>
      </div>

      {/* Hybrid split */}
      <div className="mb-3">
        <div className="text-xs text-[--ink-2] mb-1">Hybrid Ventilation Split</div>
        <div className="flex gap-1 h-4 rounded overflow-hidden text-[10px] font-medium">
          <div className="bg-[--ok]/30 text-[--ok] flex items-center justify-center" style={{ width: `${data.hybridSplit.naturalPercentage * 100}%` }}>
            Natural {(data.hybridSplit.naturalPercentage * 100).toFixed(0)}%
          </div>
          <div className="bg-[--rim]/30 text-[--rim] flex items-center justify-center" style={{ width: `${data.hybridSplit.forcedPercentage * 100}%` }}>
            Forced {(data.hybridSplit.forcedPercentage * 100).toFixed(0)}%
          </div>
        </div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 mt-1 text-xs">
          <div className="text-[--ink-2]">Natural flow</div>
          <div className="text-[--ink]">{data.hybridSplit.naturalFlow.toFixed(1)} m³/h</div>
          <div className="text-[--ink-2]">Forced flow</div>
          <div className="text-[--ink]">{data.hybridSplit.forcedFlow.toFixed(1)} m³/h</div>
          <div className="text-[--ink-2]">Corrected total</div>
          <div className="text-[--ink]">{data.correctedVentilationFlow.toFixed(1)} m³/h</div>
        </div>
      </div>

      {/* Fan system */}
      <div className="mb-3">
        <div className="text-xs text-[--ink-2] mb-1">Fan System</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <div className="text-[--ink-2]">Configuration</div>
          <div className="text-[--ink]">{data.fanSystem.configuration}</div>
          <div className="text-[--ink-2]">Per-fan flow</div>
          <div className="text-[--ink]">{data.fanSystem.perFanFlow.toFixed(1)} m³/h</div>
          <div className="text-[--ink-2]">Duct diameter</div>
          <div className="text-[--ink]">{data.fanSystem.ductDiameter.toFixed(0)} mm</div>
        </div>
      </div>

      {/* Aperture & Environmental */}
      <div className="mb-3 grid grid-cols-2 gap-4">
        <div>
          <div className="text-xs text-[--ink-2] mb-1">Natural Aperture</div>
          <div className="text-xs">
            <span className="text-[--ink] font-medium">{data.apertureArea.toFixed(0)} cm²</span>
            <span className="text-[--ink-2] ml-1">({data.equivalentDiameter.toFixed(0)} mm ∅)</span>
          </div>
        </div>
        <div>
          <div className="text-xs text-[--ink-2] mb-1">Env. Correction</div>
          <div className="text-xs">
            <span className={`font-medium ${data.environmentalCorrections.combinedFactor > 1.3 ? "text-[--warn]" : "text-[--ink]"}`}>
              ×{data.environmentalCorrections.combinedFactor.toFixed(3)}
            </span>
          </div>
        </div>
      </div>

      {/* Compliance checks */}
      <div className="mb-3 space-y-1">
        {data.compliance.map((c, i) => (
          <div key={i} className="flex items-start gap-2 text-xs">
            <span className={`mt-0.5 ${c.passed ? "text-[--ok]" : "text-[--fault]"}`}>
              {c.passed ? "✓" : "✗"}
            </span>
            <div>
              <span className="text-[--ink] font-medium">{c.standard}</span>
              <span className="text-[--ink-2] ml-1">— {c.description}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Warnings */}
      {data.warnings.length > 0 && (
        <div className="mb-2 border-t border-[--rim]/30 pt-2">
          <div className="text-xs text-[--warn] mb-1">Warnings</div>
          <ul className="text-xs text-[--warn]/80 space-y-1">
            {data.warnings.map((w, i) => (
              <li key={i} className="flex gap-1">
                <span className="text-[--warn]">!</span>
                <span>{w}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Recommendations */}
      {data.recommendations.length > 0 && (
        <div className="border-t border-[--rim]/30 pt-2">
          <div className="text-xs text-[--ink-2] mb-1">Recommendations</div>
          <ul className="text-xs text-[--ink] space-y-1">
            {data.recommendations.map((rec, i) => (
              <li key={i} className="flex gap-1">
                <span className="text-[--ink-2]">•</span>
                <span>{rec}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ToolCardShell>
  );
}

/** Substation design AI tool output shape. */
export interface SubstationDesignContinuous {
  protectionRelays: number;
  controlCircuits: number;
  scadaRtu: number;
  emergencyLighting: number;
  alarms: number;
  totalA: number;
}

export interface SubstationDesignIeee485 {
  requiredCapacityAh: number;
  cellsInSeries: number;
  energyCapacityKwh: number;
  temperatureFactor: number;
  peakCurrentA: number;
  avgCurrentA: number;
  totalDurationHours: number;
  warnings: string[];
  complianceNotes: string[];
}

export interface SubstationDesignOutput {
  voltageClass: string;
  dcSystemVoltage: number;
  breakerCount: number;
  environment: string;
  backupTimeHours: number;
  continuousLoads: SubstationDesignContinuous;
  momentaryLoads: {
    tripCoilA: number;
    closeCoilA: number;
    simultaneousBreakers: number;
  };
  ieee485: SubstationDesignIeee485;
  recommendations: string[];
}

export function SubstationDesignCard({ data }: { data: SubstationDesignOutput }): React.ReactElement {
  const hasWarnings = data.ieee485.warnings.length > 0;

  return (
    <ToolCardShell toolName="getSubstationDesign" status={hasWarnings ? "warn" : "ok"}>
      {/* Header with voltage class badge */}
      <div className="mb-2 flex items-center gap-2">
        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-[--rim]/20 text-[--rim]">
          {data.voltageClass}
        </span>
        <span className="text-xs text-[--ink-2]">Substation Battery Design</span>
        <span className="ml-auto text-xs text-[--ink-2]">{data.dcSystemVoltage}V DC</span>
      </div>

      {/* Config summary */}
      <div className="grid grid-cols-3 gap-2 mb-3 text-xs">
        <div>
          <div className="text-[--ink-2]">Breakers</div>
          <div className="font-medium text-[--ink]">{data.breakerCount}</div>
        </div>
        <div>
          <div className="text-[--ink-2]">Backup</div>
          <div className="font-medium text-[--ink]">{data.backupTimeHours}h</div>
        </div>
        <div>
          <div className="text-[--ink-2]">Environment</div>
          <div className="font-medium text-[--ink] capitalize">{data.environment}</div>
        </div>
      </div>

      {/* Continuous loads table */}
      <div className="mb-3">
        <div className="text-xs text-[--ink-2] mb-1">Continuous DC Loads</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
          <div className="text-[--ink-2]">Protection relays</div>
          <div className="text-[--ink]">{data.continuousLoads.protectionRelays} A</div>
          <div className="text-[--ink-2]">Control circuits</div>
          <div className="text-[--ink]">{data.continuousLoads.controlCircuits} A</div>
          <div className="text-[--ink-2]">SCADA/RTU</div>
          <div className="text-[--ink]">{data.continuousLoads.scadaRtu} A</div>
          <div className="text-[--ink-2]">Emergency lighting</div>
          <div className="text-[--ink]">{data.continuousLoads.emergencyLighting} A</div>
          <div className="text-[--ink-2]">Alarms</div>
          <div className="text-[--ink]">{data.continuousLoads.alarms} A</div>
          <div className="text-[--ink-2] font-medium">Total continuous</div>
          <div className="text-[--ink] font-medium">{data.continuousLoads.totalA} A</div>
        </div>
      </div>

      {/* Momentary loads */}
      <div className="mb-3">
        <div className="text-xs text-[--ink-2] mb-1">Momentary Loads</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
          <div className="text-[--ink-2]">Trip coil</div>
          <div className="text-[--ink]">{data.momentaryLoads.tripCoilA} A × {data.breakerCount} breakers</div>
          <div className="text-[--ink-2]">Close coil</div>
          <div className="text-[--ink]">{data.momentaryLoads.closeCoilA} A × {data.breakerCount} breakers</div>
        </div>
      </div>

      {/* Accuracy notice — this card renders an IEEE 485 required capacity in
          the block below, so the same rule that governs CalculationCard applies:
          the number must not be readable without the caveat. Unconditional,
          because SubstationDesignIeee485.requiredCapacityAh is non-optional —
          unlike PhaseCompletedCard there is no capacity-free variant of this
          card to gate against. Copy comes from IEEE485_ACCURACY_NOTICE so it
          cannot drift from the calculator page and the PDF report.
          Issues #697, #700, #788. */}
      <div
        role="alert"
        data-testid="ieee485-accuracy-notice-substation-card"
        className="mb-3 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2"
      >
        <p className="text-xs font-semibold text-amber-300">
          {IEEE485_ACCURACY_NOTICE.heading}
        </p>
        <p className="mt-1 text-xs text-amber-200/90">
          {IEEE485_ACCURACY_NOTICE.body}
        </p>
      </div>

      {/* IEEE 485 Result. EBATT-BUGFIX-3044 invariant: this card is fed only by
          designSubstationBattery, which pins SUBSTATION_DEFAULTS.BATTERY_TYPE to
          'vrla' (substation/constants.ts:175) and carries no lithiumSizing block,
          so a lithium result can never reach this lead-acid label. Do not switch
          it on chemistry. */}
      <div className="mb-3 border-t border-[--rim]/30 pt-2">
        <div className="text-xs text-[--ink-2] mb-1">IEEE 485 Sizing Result</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <div className="text-[--ink-2]">Required capacity</div>
          <div className="font-medium text-[--ink]">{data.ieee485.requiredCapacityAh} Ah</div>
          <div className="text-[--ink-2]">Cells in series</div>
          <div className="font-medium text-[--ink]">{data.ieee485.cellsInSeries}</div>
          <div className="text-[--ink-2]">Energy capacity</div>
          <div className="font-medium text-[--ink]">{data.ieee485.energyCapacityKwh} kWh</div>
          <div className="text-[--ink-2]">Peak current</div>
          <div className="font-medium text-[--ink]">{data.ieee485.peakCurrentA.toFixed(1)} A</div>
          <div className="text-[--ink-2]">Avg current</div>
          <div className="font-medium text-[--ink]">{data.ieee485.avgCurrentA.toFixed(1)} A</div>
          {data.ieee485.temperatureFactor !== 1 && (
            <>
              <div className="text-[--ink-2]">Temp. factor</div>
              <div className="font-medium text-[--ink]">{data.ieee485.temperatureFactor.toFixed(3)}</div>
            </>
          )}
        </div>
      </div>

      {/* Warnings */}
      {data.ieee485.warnings.length > 0 && (
        <div className="mb-2 border-t border-[--rim]/30 pt-2">
          <div className="text-xs text-[--warn] mb-1">Warnings</div>
          <ul className="text-xs text-[--warn]/80 space-y-1">
            {data.ieee485.warnings.map((w, i) => (
              <li key={i} className="flex gap-1">
                <span className="text-[--warn]">!</span>
                <span>{w}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Recommendations */}
      {data.recommendations.length > 0 && (
        <div className="border-t border-[--rim]/30 pt-2">
          <div className="text-xs text-[--ink-2] mb-1">Recommendations</div>
          <ul className="text-xs text-[--ink] space-y-1">
            {data.recommendations.map((rec, i) => (
              <li key={i} className="flex gap-1">
                <span className="text-[--ink-2]">•</span>
                <span>{rec}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </ToolCardShell>
  );
}

/** Substation load profile lookup output shape. */
export interface LoadProfileOutput {
  voltageClass: string;
  dcSystemVoltage: number;
  defaultBackupTimeHours: number;
  typicalBreakerRange: [number, number];
  continuous: SubstationDesignContinuous & { totalContinuousA: number };
  momentary: {
    tripCoilA: number;
    tripCoilDurationMs: number;
    closeCoilA: number;
    closeCoilDurationMs: number;
    simultaneousBreakers: number;
    motorOperatorA: number;
    motorOperatorDurationMs: number;
  };
  disclaimer: string;
}

export function LoadProfileCard({ data }: { data: LoadProfileOutput }): React.ReactElement {
  return (
    <ToolCardShell toolName="getSubstationLoadProfile">
      {/* Header */}
      <div className="mb-2 flex items-center gap-2">
        <span className="text-xs font-semibold px-2 py-0.5 rounded bg-[--rim]/20 text-[--rim]">
          {data.voltageClass}
        </span>
        <span className="text-xs text-[--ink-2]">Standard Load Profile</span>
        <span className="ml-auto text-xs text-[--ink-2]">{data.dcSystemVoltage}V DC</span>
      </div>

      {/* Quick stats */}
      <div className="grid grid-cols-3 gap-2 mb-3 text-xs">
        <div>
          <div className="text-[--ink-2]">Default backup</div>
          <div className="font-medium text-[--ink]">{data.defaultBackupTimeHours}h</div>
        </div>
        <div>
          <div className="text-[--ink-2]">Breaker range</div>
          <div className="font-medium text-[--ink]">{data.typicalBreakerRange[0]}–{data.typicalBreakerRange[1]}</div>
        </div>
        <div>
          <div className="text-[--ink-2]">Total continuous</div>
          <div className="font-medium text-[--ink]">{data.continuous.totalContinuousA ?? data.continuous.totalA} A</div>
        </div>
      </div>

      {/* Continuous loads */}
      <div className="mb-3">
        <div className="text-xs text-[--ink-2] mb-1">Continuous Loads</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
          <div className="text-[--ink-2]">Protection relays</div>
          <div className="text-[--ink]">{data.continuous.protectionRelays} A</div>
          <div className="text-[--ink-2]">Control circuits</div>
          <div className="text-[--ink]">{data.continuous.controlCircuits} A</div>
          <div className="text-[--ink-2]">SCADA/RTU</div>
          <div className="text-[--ink]">{data.continuous.scadaRtu} A</div>
          <div className="text-[--ink-2]">Emergency lighting</div>
          <div className="text-[--ink]">{data.continuous.emergencyLighting} A</div>
          <div className="text-[--ink-2]">Alarms</div>
          <div className="text-[--ink]">{data.continuous.alarms} A</div>
        </div>
      </div>

      {/* Momentary loads */}
      <div className="mb-3">
        <div className="text-xs text-[--ink-2] mb-1">Momentary Loads</div>
        <div className="grid grid-cols-2 gap-x-4 gap-y-0.5 text-xs">
          <div className="text-[--ink-2]">Trip coil</div>
          <div className="text-[--ink]">{data.momentary.tripCoilA} A / {data.momentary.tripCoilDurationMs} ms</div>
          <div className="text-[--ink-2]">Close coil</div>
          <div className="text-[--ink]">{data.momentary.closeCoilA} A / {data.momentary.closeCoilDurationMs} ms</div>
          {data.momentary.motorOperatorA > 0 && (
            <>
              <div className="text-[--ink-2]">Motor operator</div>
              <div className="text-[--ink]">{data.momentary.motorOperatorA} A / {data.momentary.motorOperatorDurationMs} ms</div>
            </>
          )}
        </div>
      </div>

      {/* Disclaimer */}
      <div className="border-t border-[--rim]/30 pt-2 text-xs text-[--ink-2] italic">
        {data.disclaimer}
      </div>
    </ToolCardShell>
  );
}
