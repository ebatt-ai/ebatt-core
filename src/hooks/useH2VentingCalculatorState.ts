/**
 * useH2VentingCalculatorState — EBATT-COSMIC-008A-2 Sprint 1
 *
 * Lifts the H2-venting calculation/form-domain state out of
 * LegacyHydrogenVentingCalculator.tsx into this hook, mirroring
 * useIEEE485CalculatorState. Consumers destructure the return object and call
 * the setters/handlers directly.
 *
 * Deviation from the original component (mirrors the useIEEE485CalculatorState
 * deviation):
 *   - The debounced calculation effect no longer calls `reportResult`,
 *     `pcPatch`, or `pcAdvanceStage` inline. Those lifecycle side-effects are
 *     driven by `useEffect`s in the consumer that watch the hook's `apiResult`.
 *     This avoids threading workflow/project-context references across the
 *     module boundary and eliminates stale-closure risk.
 *
 * KEEP in the consumer (NOT owned by this hook): modal/section UI, lifecycle
 * flags (isClient/pcHydrated/workflowPrePopulated), projectName/location PDF
 * metadata, and the cross-cutting hooks (useAuthenticatedPDFDownload,
 * useRequestQuote, useCalculatorAutoSave, useWorkflowState, useProjectContext).
 */
import React, { useState, useEffect, useMemo, useCallback, useRef } from "react";
import { calculateH2Venting } from "@/lib/api/calculate-client";
import { shouldGateCalculation } from "@/lib/calc-gate";
import type { HydrogenVentingResult } from "@/lib/calculations/shared/types";

// 100 cm² aperture floor: no source recorded (L(c), EBATT-819)
const MINIMUM_APERTURE_AREA = 100;

// Simple client-side helpers for UI-only calculations (no IP)
function calculateAirChangesClient(
  ventilationFlow: number,
  roomVolume: number,
  batteryVolume: number,
): number {
  const netVolume = roomVolume - batteryVolume;
  if (netVolume <= 0) return 0;
  return ventilationFlow / netVolume;
}

function calculateDiameter(area: number): number {
  return 2 * Math.sqrt(area / Math.PI);
}

// ─── Derived display-results shape ────────────────────────────────────────────

export interface H2VentingDisplayResults {
  roomVolume: string;
  hydrogenProduction: string;
  naturalVentFlow: string;
  forcedVentFlow: string;
  naturalAirChanges: string;
  forcedAirChanges: string;
  apertureArea: string;
  standardApertureArea: string; safetyDistanceMm?: string;
  requiredDiameter: string;
  adjustedOneFanFlow: string;
  perFanFlow: string;
  totalFansWithRedundancy: string;
  isCompliant: boolean;
  safetyMargin: string;
  safetyStatus: "safe" | "warning" | "danger";
  recommendations: string[];
  forcedVentilationNeeded: boolean;
}

// ─── Return type interface ────────────────────────────────────────────────────

export interface H2VentingCalculatorState {
  // Battery inputs
  batteryType: string;
  chargingMethod: string;
  numCells: string;
  batteryCapacity: string;
  dilutionFactor: string;
  // Room dimensions
  length: string;
  width: string;
  height: string;
  batteryVolume: string;
  // Ventilation inputs
  ventilationType: string;
  fanFlowRate: string;
  fanFlowMargin: string;
  fansInParallel: string;
  fanRedundancy: string;
  heightDifference: string;
  useStackEffect: boolean;
  deltaT: string;
  // Advanced inputs
  ambientTemp: string;
  altitude: string;
  // Calc result/status
  apiResult: HydrogenVentingResult | null;
  isCalculating: boolean;
  apiError: string | null;
  hasUserInteracted: boolean;
  // Setters
  setBatteryType: React.Dispatch<React.SetStateAction<string>>;
  setChargingMethod: React.Dispatch<React.SetStateAction<string>>;
  setNumCells: React.Dispatch<React.SetStateAction<string>>;
  setBatteryCapacity: React.Dispatch<React.SetStateAction<string>>;
  setDilutionFactor: React.Dispatch<React.SetStateAction<string>>;
  setLength: React.Dispatch<React.SetStateAction<string>>;
  setWidth: React.Dispatch<React.SetStateAction<string>>;
  setHeight: React.Dispatch<React.SetStateAction<string>>;
  setVentilationType: React.Dispatch<React.SetStateAction<string>>;
  setFanFlowRate: React.Dispatch<React.SetStateAction<string>>;
  setFanFlowMargin: React.Dispatch<React.SetStateAction<string>>;
  setFansInParallel: React.Dispatch<React.SetStateAction<string>>;
  setFanRedundancy: React.Dispatch<React.SetStateAction<string>>;
  setHeightDifference: React.Dispatch<React.SetStateAction<string>>;
  setUseStackEffect: React.Dispatch<React.SetStateAction<boolean>>;
  setDeltaT: React.Dispatch<React.SetStateAction<string>>;
  setAmbientTemp: React.Dispatch<React.SetStateAction<string>>;
  setAltitude: React.Dispatch<React.SetStateAction<string>>;
  setHasUserInteracted: React.Dispatch<React.SetStateAction<boolean>>;
  // Ref (consumer syncs isAuthenticatedRef.current = authentication.isAuthenticated)
  isAuthenticatedRef: React.MutableRefObject<boolean>;
  // Derived
  results: H2VentingDisplayResults;
  // Handlers
  withInteraction: <T>(setter: (v: T) => void) => (v: T) => void;
  resetCalculator: () => void;
}

// ─── Hook implementation ──────────────────────────────────────────────────────

export function useH2VentingCalculatorState(): H2VentingCalculatorState {
  const isAuthenticatedRef = useRef(false);
  const gateCheckedRef = useRef(false);

  // State for inputs
  const [batteryType, setBatteryType] = useState("VRLA");
  const [chargingMethod, setChargingMethod] = useState("Float");
  const [numCells, setNumCells] = useState("24");
  const [batteryCapacity, setBatteryCapacity] = useState("100");
  const [dilutionFactor, setDilutionFactor] = useState("2");

  const [length, setLength] = useState("5");
  const [width, setWidth] = useState("4");
  const [height, setHeight] = useState("3");
  const [batteryVolume] = useState("0.2");

  const [ventilationType, setVentilationType] = useState("Natural");
  const [fanFlowRate, setFanFlowRate] = useState("0");
  const [fanFlowMargin, setFanFlowMargin] = useState("20");
  const [fansInParallel, setFansInParallel] = useState("1");
  const [fanRedundancy, setFanRedundancy] = useState("1");
  const [heightDifference, setHeightDifference] = useState("1.5");
  const [useStackEffect, setUseStackEffect] = useState(false);
  const [deltaT, setDeltaT] = useState("5");

  // Advanced options
  const [ambientTemp, setAmbientTemp] = useState("25");
  const [altitude, setAltitude] = useState("0");

  // Server-side calculation result state
  const [apiResult, setApiResult] = useState<HydrogenVentingResult | null>(null);
  const [isCalculating, setIsCalculating] = useState(false);
  const [apiError, setApiError] = useState<string | null>(null);
  const [hasUserInteracted, setHasUserInteracted] = useState(false);

  // Mark user interaction on any input change (triggers API call)
  const withInteraction = useCallback(
    <T,>(setter: (v: T) => void) =>
      (v: T) => {
        setHasUserInteracted(true);
        setter(v);
      },
    [],
  );

  // Debounced API call for server-side EN 50272-2 calculations
  // Skips on mount — only fires after user modifies an input
  //
  // DEVIATION (EBATT-COSMIC-008A-2 Sprint 1): the workflow/project-context
  // side-effects (reportResult, pcPatch, pcAdvanceStage) that the original
  // effect fired inline are removed here. The consumer drives them from
  // `apiResult` via useEffect — see the hook header.
  useEffect(() => {
    if (!hasUserInteracted) return;

    // Registration gate: check once per page load, redirect after 3 anonymous uses
    if (!isAuthenticatedRef.current && !gateCheckedRef.current) {
      gateCheckedRef.current = true;
      if (shouldGateCalculation()) {
        window.location.href = "/auth/signup?returnTo=" + encodeURIComponent("/tools/hydrogen-venting-calculator");
        return;
      }
    }

    const validNumCells = parseFloat(numCells) || 0;
    const validCapacity = parseFloat(batteryCapacity) || 0;
    const validLength = parseFloat(length) || 0;
    const validWidth = parseFloat(width) || 0;
    const validHeight = parseFloat(height) || 0;
    const validBatteryVolume = parseFloat(batteryVolume) || 0;
    const validHeightDiff = parseFloat(heightDifference) || 0;
    const validDeltaT = parseFloat(deltaT) || 5;

    if (validNumCells <= 0 || validCapacity <= 0) return;

    setIsCalculating(true);
    setApiError(null);
    const timer = setTimeout(async () => {
      const roomVol = validLength * validWidth * validHeight;
      const { result, error, status } = await calculateH2Venting({
        batteryType,
        chargingMethod,
        numCells: validNumCells,
        capacityC10: validCapacity,
        roomVolume: roomVol > 0 ? roomVol : undefined,
        batteryVolume: validBatteryVolume > 0 ? validBatteryVolume : undefined,
        heightDifference: useStackEffect && validHeightDiff > 0 ? validHeightDiff : undefined,
        temperatureDifference: useStackEffect && validDeltaT > 0 ? validDeltaT : undefined,
      });
      // EBATT-478 Sprint 2: the server-side quota (EBATT-363 / Sprint 1) is the
      // enforcement point; the shouldGateCalculation() redirect above is UX only,
      // and a visitor who cleared localStorage bypasses it and lands here instead.
      // This branch MUST stay above the `if (error)` block — a 429 body is
      // success:false, so `error` is non-null and that branch would swallow it.
      // Key on the numeric status, never on the message text: fetchApi
      // (calculate-client.ts:37-39) drops `error.type`, so the message is the
      // only other signal and it is a copy edit away from breaking.
      if (status === 429) {
        setIsCalculating(false);
        window.location.href =
          "/auth/signup?returnTo=" + encodeURIComponent("/tools/hydrogen-venting-calculator");
        return;
      }

      if (error) {
        setApiError(error);
      } else if (result) {
        setApiResult(result);
      }
      setIsCalculating(false);
    }, 400);

    return () => clearTimeout(timer);
  }, [
    hasUserInteracted,
    batteryType,
    chargingMethod,
    numCells,
    batteryCapacity,
    dilutionFactor,
    length,
    width,
    height,
    batteryVolume,
    heightDifference,
    useStackEffect,
    deltaT,
  ]);

  // Derive display values from API result + client-side fan parameters
  const results = useMemo<H2VentingDisplayResults>(() => {
    if (!apiResult) {
      return {
        roomVolume: "0.0",
        hydrogenProduction: "0.000000",
        naturalVentFlow: "0.000",
        forcedVentFlow: "0.000",
        naturalAirChanges: "0.0000",
        forcedAirChanges: "0.0000",
        apertureArea: "100.0",
        standardApertureArea: "100.0",
        requiredDiameter: "11.3",
        adjustedOneFanFlow: "0.000",
        perFanFlow: "0.000",
        totalFansWithRedundancy: "1",
        isCompliant: false,
        safetyMargin: "0.0",
        safetyStatus: "safe" as const,
        recommendations: [] as string[],
        forcedVentilationNeeded: false,
      };
    }

    const validLength = parseFloat(length) || 0;
    const validWidth = parseFloat(width) || 0;
    const validHeight = parseFloat(height) || 0;
    const validBatteryVolume = parseFloat(batteryVolume) || 0;
    const validFanFlow = parseFloat(fanFlowRate) || 0;
    const validFanMargin = parseFloat(fanFlowMargin) || 20;
    const validFansParallel = parseInt(fansInParallel) || 1;
    const validFanRedundancy = parseInt(fanRedundancy) || 0;

    const roomVolume = validLength * validWidth * validHeight;
    const requiredFlow = apiResult.ventilationFlow;

    let naturalFlow = requiredFlow;
    let forcedFlow = 0;
    let adjustedOneFanFlow = 0;
    let perFanFlow = 0;

    if (ventilationType === "Hybrid") {
      forcedFlow = requiredFlow;
      adjustedOneFanFlow = validFanFlow * (1 + validFanMargin / 100);
      perFanFlow =
        validFansParallel > 0 ? adjustedOneFanFlow / validFansParallel : 0;
      naturalFlow = Math.max(0, requiredFlow - adjustedOneFanFlow);
    }

    const naturalAch = calculateAirChangesClient(naturalFlow, roomVolume, validBatteryVolume);
    const forcedAch =
      ventilationType === "Hybrid"
        ? calculateAirChangesClient(forcedFlow, roomVolume, validBatteryVolume)
        : 0;

    const aperture = apiResult.apertureAreaEnhanced ?? apiResult.apertureAreaStandard;
    const diameter = calculateDiameter(aperture);

    const totalFansWithRedundancy = validFansParallel + validFanRedundancy;
    const isCompliant =
      aperture >= MINIMUM_APERTURE_AREA && naturalAch + forcedAch >= 0.01;
    const safetyMargin = ((aperture / MINIMUM_APERTURE_AREA - 1) * 100).toFixed(1);

    const totalAch = naturalAch + forcedAch;
    let safetyStatus: "safe" | "warning" | "danger" = "safe";
    if (totalAch > 10) {
      safetyStatus = "danger";
    } else if (totalAch > 5) {
      safetyStatus = "warning";
    }

    return {
      roomVolume: roomVolume.toFixed(1),
      hydrogenProduction: apiResult.hydrogenProduction.toFixed(6),
      naturalVentFlow: naturalFlow.toFixed(3),
      forcedVentFlow: forcedFlow.toFixed(3),
      naturalAirChanges: naturalAch.toFixed(4),
      forcedAirChanges: forcedAch.toFixed(4),
      apertureArea: aperture.toFixed(1),
      standardApertureArea: apiResult.apertureAreaStandard.toFixed(1), safetyDistanceMm: apiResult.safetyDistanceMm != null ? apiResult.safetyDistanceMm.toFixed(0) : undefined,
      requiredDiameter: diameter.toFixed(1),
      adjustedOneFanFlow: adjustedOneFanFlow.toFixed(3),
      perFanFlow: perFanFlow.toFixed(3),
      totalFansWithRedundancy: totalFansWithRedundancy.toString(),
      isCompliant,
      safetyMargin,
      safetyStatus,
      recommendations: apiResult.recommendations,
      forcedVentilationNeeded: naturalAch + forcedAch > 5,
    };
  }, [
    apiResult,
    length,
    width,
    height,
    batteryVolume,
    ventilationType,
    fanFlowRate,
    fanFlowMargin,
    fansInParallel,
    fanRedundancy,
  ]);

  // Auto-set fan flow rate when switching to Hybrid
  useEffect(() => {
    if (ventilationType === "Hybrid" && apiResult) {
      setFanFlowRate(apiResult.ventilationFlow.toFixed(3));
    }
  }, [ventilationType, apiResult]);

  // Reset calculator (calc/form-domain fields only — projectName/location are
  // consumer-owned PDF metadata and reset in the consumer's wrapper)
  const resetCalculator = useCallback(() => {
    setBatteryType("VRLA");
    setChargingMethod("Float");
    setNumCells("24");
    setBatteryCapacity("100");
    setDilutionFactor("2");
    setLength("5");
    setWidth("4");
    setHeight("3");
    setVentilationType("Natural");
    setFanFlowRate("0");
    setFanFlowMargin("20");
    setFansInParallel("1");
    setFanRedundancy("1");
    setHeightDifference("1.5");
    setUseStackEffect(false);
    setDeltaT("5");
    setAmbientTemp("25");
    setAltitude("0");
  }, []);

  return {
    // Battery inputs
    batteryType,
    chargingMethod,
    numCells,
    batteryCapacity,
    dilutionFactor,
    // Room dimensions
    length,
    width,
    height,
    batteryVolume,
    // Ventilation inputs
    ventilationType,
    fanFlowRate,
    fanFlowMargin,
    fansInParallel,
    fanRedundancy,
    heightDifference,
    useStackEffect,
    deltaT,
    // Advanced inputs
    ambientTemp,
    altitude,
    // Calc result/status
    apiResult,
    isCalculating,
    apiError,
    hasUserInteracted,
    // Setters
    setBatteryType,
    setChargingMethod,
    setNumCells,
    setBatteryCapacity,
    setDilutionFactor,
    setLength,
    setWidth,
    setHeight,
    setVentilationType,
    setFanFlowRate,
    setFanFlowMargin,
    setFansInParallel,
    setFanRedundancy,
    setHeightDifference,
    setUseStackEffect,
    setDeltaT,
    setAmbientTemp,
    setAltitude,
    setHasUserInteracted,
    // Ref
    isAuthenticatedRef,
    // Derived
    results,
    // Handlers
    withInteraction,
    resetCalculator,
  };
}
