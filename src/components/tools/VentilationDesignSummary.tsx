/**
 * EBATT-323 Sprint 2 (§4.3) — presentational render of a derived EN 50272-2
 * ventilation design.
 *
 * Pure: no hooks, no fetch, no side effects. Takes the `VentilationDesignResult`
 * returned by the bridge plus the `bridgeData` carried alongside it, and renders
 * the H₂ production figure, corrected ventilation flow, hybrid natural/forced
 * split, fan-system sizing, natural-aperture geometry, per-standard compliance,
 * and any warnings / recommendations. Uses the shared Pill/Plate/Num primitives.
 */
import type { ReactElement } from "react";
import type { VentilationDesignResult } from "@/lib/ventilation/types";
import type { BridgeData } from "@/lib/ventilation/ieee485-bridge";
import { Plate } from "@/components/ui/Plate";
import { Pill } from "@/components/ui/Pill";
import { Num } from "@/components/ui/Num";
import { HYDROGEN_PRODUCTION_NOTE } from "@/lib/calculations/shared/h2-venting-copy";

export interface VentilationDesignSummaryProps {
  result: VentilationDesignResult;
  bridgeData: BridgeData;
}

export function VentilationDesignSummary({
  result,
  bridgeData,
}: VentilationDesignSummaryProps): ReactElement {
  const { hybridSplit, fanSystem, compliance, warnings, recommendations } =
    result;

  return (
    <Plate level={1} className="p-4 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="font-mono text-xs text-ink-3 uppercase tracking-wider">
          EN 50272-2 Ventilation Design
        </p>
        <Pill
          status={hybridSplit.isCompliant ? "ok" : "fault"}
          label={hybridSplit.isCompliant ? "Compliant" : "Review"}
        />
      </div>

      {/* Headline figures — H₂ production + corrected ventilation flow */}
      <div className="grid grid-cols-2 gap-3">
        <div>
          <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider">
            H₂ production (Qh2)
          </p>
          <span>
            <Num size="lg" color="rim" weight={600}>
              {bridgeData.hydrogenProductionRate.toFixed(3)}
            </Num>
            <span className="ml-1 font-mono text-xs text-ink-3">m³/h</span>
          </span>
          <p className="mt-1 text-[10px] leading-snug text-ink-3">
            {HYDROGEN_PRODUCTION_NOTE}
          </p>
        </div>
        <div>
          <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider">
            Corrected flow
          </p>
          <span>
            <Num size="lg" color="rim" weight={600}>
              {result.correctedVentilationFlow.toFixed(1)}
            </Num>
            <span className="ml-1 font-mono text-xs text-ink-3">m³/h</span>
          </span>
        </div>
      </div>

      {/* Hybrid split */}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <dt className="text-ink-3">Natural flow</dt>
        <dd className="text-ink-2 text-right font-mono">{`${hybridSplit.naturalFlow.toFixed(1)} m³/h`}</dd>
        <dt className="text-ink-3">Forced flow</dt>
        <dd className="text-ink-2 text-right font-mono">{`${hybridSplit.forcedFlow.toFixed(1)} m³/h`}</dd>
        <dt className="text-ink-3">Minimum aperture</dt>
        <dd className="text-ink-2 text-right font-mono">{`${hybridSplit.minimumAperture.toFixed(0)} cm²`}</dd>
      </dl>

      {/* Fan system */}
      <div>
        <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider mb-1">
          Fan system
        </p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <dt className="text-ink-3">Fans (working + N+1)</dt>
          <dd className="text-ink-2 text-right font-mono">{`${fanSystem.baseFans} + ${fanSystem.redundancy} = ${fanSystem.totalFans}`}</dd>
          <dt className="text-ink-3">Per-fan flow</dt>
          <dd className="text-ink-2 text-right font-mono">{`${fanSystem.perFanFlow.toFixed(1)} m³/h`}</dd>
          <dt className="text-ink-3">Duct diameter</dt>
          <dd className="text-ink-2 text-right font-mono">{`${fanSystem.ductDiameter.toFixed(0)} mm`}</dd>
        </dl>
      </div>

      {/* Natural aperture geometry */}
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
        <dt className="text-ink-3">Aperture area</dt>
        <dd className="text-ink-2 text-right font-mono">{`${result.apertureArea.toFixed(0)} cm²`}</dd>
        <dt className="text-ink-3">Equivalent diameter</dt>
        <dd className="text-ink-2 text-right font-mono">{`${result.equivalentDiameter.toFixed(0)} mm`}</dd>
      </dl>

      {/* Per-standard compliance — one Pill per entry */}
      <div data-testid="vent-compliance" className="space-y-1">
        {compliance.map((c, i) => (
          <div key={`${c.standard}-${i}`} title={c.description}>
            <Pill status={c.passed ? "ok" : "fault"} label={c.standard} />
          </div>
        ))}
      </div>

      {/* Warnings — omitted entirely when empty */}
      {warnings.length > 0 && (
        <div
          data-testid="vent-warnings"
          className="border-t border-rim-hair pt-2"
        >
          <p className="font-mono text-[10px] text-warn uppercase tracking-wider mb-1">
            Warnings
          </p>
          <ul className="text-xs text-warn/90 space-y-1 list-disc list-inside">
            {warnings.map((w, i) => (
              <li key={i}>{w}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Recommendations — omitted entirely when empty */}
      {recommendations.length > 0 && (
        <div
          data-testid="vent-recommendations"
          className="border-t border-rim-hair pt-2"
        >
          <p className="font-mono text-[10px] text-ink-3 uppercase tracking-wider mb-1">
            Recommendations
          </p>
          <ul className="text-xs text-ink-2 space-y-1 list-disc list-inside">
            {recommendations.map((r, i) => (
              <li key={i}>{r}</li>
            ))}
          </ul>
        </div>
      )}
    </Plate>
  );
}
