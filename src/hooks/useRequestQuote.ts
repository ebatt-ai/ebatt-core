"use client";

import { useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { DESIGN_AID_TAG } from "@/lib/calculations/shared/reference-only-parameters";
import { DEFAULT_EODV_VPC } from "@/lib/calculations/shared/voltage-tables";
import { buildCalculatorQuoteBody } from "@/lib/quotes/calculator-quote-body";

/**
 * EBATT-336 Sprint 3: `requestQuote` accepts an optional per-click
 * `sourceDataJson`/`title` override (the DCSC has two recommendation cards,
 * each with a distinct payload, so it can't bake one value into the hook
 * config). Both fields coalesce over the hook-config values, so a no-arg call
 * posts the hook-config source and title (EBATT-783 adds derived fields). Modeled
 * as an overload (not a single optional param) so the zero-arg form stays
 * assignable to a DOM `MouseEventHandler` — several callers pass `requestQuote`
 * straight to `onClick`, and a lone weak optional-object param would reject
 * that assignment.
 */
interface RequestQuoteFn {
  (): void;
  (overrides: { sourceDataJson?: string; title?: string; standardSystemId?: number }): void;
}

interface UseRequestQuoteState {
  requestQuote: RequestQuoteFn;
  isLoading: boolean;
  error: string | null;
}

interface UseRequestQuoteParams {
  sourceType: string;
  sourceDataJson: string;
  title: string;
  /**
   * EBATT-336: forwarded to the POST body so the draft is project-linked.
   * Must be a UUID or null/undefined — never "" (the server schema is
   * z.string().uuid().nullable().optional(), so an empty string 400s the
   * whole POST). Absent → dropped by JSON.stringify. EBATT-783: the IEEE 485
   * and H2 calculators pass their active project; the hybrid callers hold none.
   */
  projectId?: string | null;
}

/**
 * Hook for creating a draft quote from calculator output and redirecting to the quote form.
 * The POST body is built by `@/lib/quotes/calculator-quote-body` (EBATT-783), shared with §8.A.
 */
export function useRequestQuote({
  sourceType,
  sourceDataJson,
  title,
  projectId,
}: UseRequestQuoteParams): UseRequestQuoteState {
  const router = useRouter();
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const requestQuote = useCallback(
    async (overrides?: { sourceDataJson?: string; title?: string; standardSystemId?: number }) => {
      setIsLoading(true);
      setError(null);

      try {
        const res = await fetch("/api/v1/quotes", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "include",
          // EBATT-783: per-click overrides coalesce over the hook-config values; chemistry,
          // systemVoltage and minCapacityAh are derived from the source sent, valid ones only.
          body: JSON.stringify(
            buildCalculatorQuoteBody({
              sourceType,
              sourceDataJson: overrides?.sourceDataJson ?? sourceDataJson,
              title: overrides?.title ?? title,
              projectId,
              standardSystemId: overrides?.standardSystemId, // EBATT-679; absent → dropped
            }),
          ),
        });

        if (!res.ok) {
          const data = await res.json().catch(() => null);
          const message =
            data?.error?.message || `Failed to create quote (${res.status})`;
          setError(message);
          setIsLoading(false);
          return;
        }

        const data = await res.json();
        const quoteId = data?.result?.id;
        if (!quoteId) {
          setError("Quote created but no ID returned");
          setIsLoading(false);
          return;
        }

        router.push(`/quotes/new?draftId=${quoteId}`);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Network error creating quote",
        );
        setIsLoading(false);
      }
    },
    [sourceType, sourceDataJson, title, projectId, router],
  );

  return { requestQuote, isLoading, error };
}

/**
 * Build a title string for an IEEE 485 calculator quote request.
 */
export function buildIEEE485QuoteTitle(
  systemVoltage: string,
  batteryType: string,
  capacityAh: number,
): string {
  const chemistry = batteryType.toUpperCase();
  return `IEEE 485 Battery Sizing — ${systemVoltage}V ${chemistry} ${Math.round(capacityAh)}Ah`;
}

/**
 * Build a title string for an H2 Venting calculator quote request.
 */
export function buildH2VentingQuoteTitle(
  batteryType: string,
  numCells: string,
): string {
  return `H₂ Venting System — ${batteryType} ${numCells} cells`;
}

/** Map calculator-UI batteryType codes to schema chemistry strings. */
function mapBatteryTypeToChemistry(batteryType: string): string {
  const t = batteryType.toLowerCase();
  if (t === "vrla") return "VRLA";
  if (t === "vla") return "VLA";
  if (t === "lithium" || t === "lifepo4") return "LiFePO4";
  if (t === "nicad" || t === "nicd") return "NiCd";
  return batteryType;
}

interface IEEE485ResultLike {
  requiredCellCapacity?: number;
  cellsInSeries?: number;
  temperatureFactor?: number;
  agingFactor?: number;
  capacityRatingBasis?: { endCellVoltage?: number | null };
}

/**
 * Serialize IEEE 485 calculator state to source data JSON.
 *
 * Output conforms to the `ieee485` branch of `sourceDataSchema` in
 * `src/lib/quotes/schemas.ts` so that QuoteSourceCard renders the same
 * structured Sizing Inputs block for both the calculator-UI path and the
 * AI-Assistant generateQuoteRequest path (BUG-FIX-48). EBATT-766: that branch
 * requires loadProfile, durationMinutes, endVoltagePerCell and temperatureC;
 * the output carries `endVoltagePerCell` from the result's capacity rating
 * basis, else the chemistry's ADR-019 (a) default.
 */
export function serializeIEEE485SourceData(params: {
  batteryType: string;
  systemVoltage: string;
  temperature: string;
  designMargin: string;
  industry: string;
  loads: unknown[];
  ieee485Result: unknown;
}): string {
  const result = (params.ieee485Result ?? undefined) as
    | IEEE485ResultLike
    | undefined;

  const durationMinutes =
    Array.isArray(params.loads) && params.loads.length > 0
      ? Math.max(
          ...params.loads.map((l) => {
            const end = (l as { endTime?: unknown } | null | undefined)
              ?.endTime;
            return typeof end === "number" ? end : Number(end ?? 0);
          }),
        )
      : undefined;

  const data: Record<string, unknown> = {
    calculationType: "ieee485",
    chemistry: mapBatteryTypeToChemistry(params.batteryType),
    systemVoltage: parseFloat(params.systemVoltage),
    designMarginFactor: parseFloat(params.designMargin),
    temperatureC: parseFloat(params.temperature),
    applicationType: params.industry,
    loadProfile: params.loads,
  };

  if (durationMinutes !== undefined && durationMinutes > 0) {
    data.durationMinutes = durationMinutes;
  }
  if (typeof result?.requiredCellCapacity === "number") {
    data.requiredCapacityAh = result.requiredCellCapacity;
  }
  if (typeof result?.cellsInSeries === "number") {
    data.cellsPerString = result.cellsInSeries;
  }
  if (typeof result?.temperatureFactor === "number") {
    data.temperatureFactor = result.temperatureFactor;
  }
  if (typeof result?.agingFactor === "number") {
    data.agingFactor = result.agingFactor;
  }
  // EBATT-766: the end voltage the calculation ran at (EBATT-724 capacityRatingBasis), else the
  // ADR-019 (a) default the calculator states for this chemistry. No vrla fallback: an unknown
  // battery type leaves the field absent and the server refuses the RFQ by name.
  const endVoltagePerCell =
    result?.capacityRatingBasis?.endCellVoltage ??
    (DEFAULT_EODV_VPC as Record<string, number | undefined>)[params.batteryType];
  if (typeof endVoltagePerCell === "number") data.endVoltagePerCell = endVoltagePerCell;

  return JSON.stringify(data);
}

/**
 * Serialize H2 Venting calculator state to source data JSON.
 */
export function serializeH2VentingSourceData(params: {
  batteryType: string;
  chargingMethod: string;
  numCells: string;
  batteryCapacity: string;
  roomLength: string;
  roomWidth: string;
  roomHeight: string;
  ventilationType: string;
  apiResult: unknown;
}): string {
  return JSON.stringify({
    calculationType: "h2_venting",
    batteryType: params.batteryType,
    chargingMethod: params.chargingMethod,
    numCells: parseFloat(params.numCells),
    batteryCapacity: parseFloat(params.batteryCapacity),
    roomDimensions: {
      length: parseFloat(params.roomLength),
      width: parseFloat(params.roomWidth),
      height: parseFloat(params.roomHeight),
    },
    ventilationType: params.ventilationType,
    calculationResult: params.apiResult,
  });
}

// ── Hybrid Calculator helpers ─────────────────────────────────────────────

const HYBRID_TOPOLOGY_NAMES: Record<number, string> = {
  1: 'Generator Only',
  2: 'PV + Generator',
  3: 'PV + Battery',
  4: 'PV + Battery + Generator',
};

/**
 * Estimate annual battery cycles from an 8760/8761 hourly SoC array.
 * Counts midpoint (50%) crossings and divides by 2 (each full cycle crosses
 * the midpoint twice: once descending, once ascending).
 */
export function estimateAnnualCycles(hourlySoC: number[]): number {
  if (hourlySoC.length < 2) return 0;
  const midpoint = 50;
  let crossings = 0;
  for (let i = 1; i < hourlySoC.length; i++) {
    const prev = hourlySoC[i - 1] - midpoint;
    const curr = hourlySoC[i] - midpoint;
    if (prev * curr < 0) {
      crossings++;
    }
  }
  return Math.round(crossings / 2);
}

/**
 * Calculate average depth of discharge from hourly SoC array.
 * DOD = 100 - mean(SoC). SoC values are percentages (0-100).
 */
export function averageDOD(hourlySoC: number[]): number {
  if (hourlySoC.length === 0) return 0;
  const sum = hourlySoC.reduce((acc, v) => acc + v, 0);
  const meanSoC = sum / hourlySoC.length;
  return Math.round(100 - meanSoC);
}

/**
 * Build a title string for a hybrid calculator quote request.
 */
export function buildHybridQuoteTitle(
  topologyName: string,
  batteryCapacityKwh: number,
): string {
  return `Hybrid Simulation — ${topologyName} ${Math.round(batteryCapacityKwh)}kWh`;
}

/**
 * Serialize hybrid calculator simulation results to source data JSON.
 */
export function serializeHybridSourceData(params: {
  topologyId: number;
  systemVoltage: number;
  batteryCapacityKwh: number;
  estimatedAnnualCycles: number;
  averageDOD: number;
  pvCapacityKw?: number;
  generatorCapacityKw?: number;
  simulationId: string;
  simulationSummary: Record<string, unknown>;
}): string {
  const topologyName = HYBRID_TOPOLOGY_NAMES[params.topologyId] ?? `Topology ${params.topologyId}`;
  return JSON.stringify({
    calculationType: "hybrid_calculator",
    topologyId: params.topologyId,
    topologyName,
    systemVoltage: params.systemVoltage,
    batteryCapacityKwh: params.batteryCapacityKwh,
    estimatedAnnualCycles: params.estimatedAnnualCycles,
    averageDOD: params.averageDOD,
    pvCapacityKw: params.pvCapacityKw,
    generatorCapacityKw: params.generatorCapacityKw,
    simulationId: params.simulationId,
    simulationSummary: params.simulationSummary,
  });
}

// ── DC System Configurator helpers (EBATT-336) ────────────────────────────

/**
 * Build a title string for a DC System Configurator (DCSC) quote request.
 * Capacity and charger rating are rounded to whole units for a compact label.
 *
 * EBATT-466 (A06) Sprint 4, ADR-017 ruling (e.3): the title a supplier reads
 * carries `DESIGN_AID_TAG`, so the figure arrives qualified. The tag is
 * appended at the END rather than inserted after "DC System" (the form spec
 * §5 Sprint 4 sketches) so the `"DC System —"` prefix survives: two shipped
 * suites assert that substring on the GENERATED title, and one of them
 * (`dcsc-request-quote-race.test.tsx:296-300`) uses it as its only evidence
 * that the requirement was adopted inside the race window. Deviation
 * disclosed in the Sprint 4 plan §3 and the commit message.
 */
export function buildDcscQuoteTitle(
  nominalBatteryVoltage: number,
  optimumBatteryCapacityAh: number,
  optimumChargerContinuousRatingA: number,
): string {
  return (
    `DC System — ${nominalBatteryVoltage}V ${Math.round(optimumBatteryCapacityAh)}Ah / ` +
    `${Math.round(optimumChargerContinuousRatingA)}A charger (${DESIGN_AID_TAG})`
  );
}

// EBATT-729 Sprint 4: the DCSC serializer moved to src/lib/quotes/dcsc-source-data.ts
// (the configurator, the source card and the §8.A probe import it there). Re-exported
// so every existing `@/hooks/useRequestQuote` import keeps working unchanged.
export { serializeDcscSourceData, dcscPickSourceFields } from "@/lib/quotes/dcsc-source-data";
export type { DcscQuoteChoice } from "@/lib/quotes/dcsc-source-data";
