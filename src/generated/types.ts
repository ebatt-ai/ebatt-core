// Centralized type definitions for eBatt.ai
// Types should be defined here and imported by components, not inline.

import { IEEE485Result } from "@/lib/calculations/shared/types";
import type { DocStatus } from "@/lib/doc-register/types";

/** Props for the IEEE 485 PDF Report component */
export interface IEEE485PDFReportProps {
  tier?: "draft" | "submission"; // PDF tier, defaults to 'submission'
  reportId?: string; // Unique report ID for submission tier
  // EBATT-214 Sprint 5 — doc-register metadata for per-page footer + watermark.
  revisionLetter?: string; // e.g. "A" (falls back to '—' when unsaved)
  docNumber?: string; // e.g. "DC-ALPHA-IEEE485-001" (falls back to '(unsaved)')
  savedAt?: string; // ISO date string for the footer (falls back to today)
  status?: DocStatus; // S0 draft → shows watermark; S3+ → no watermark
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
  batterySpecs: {
    capacity: number;
    voltage: number;
    type: string;
    typeName: string;
    maxDOD: number;
    temperature: number;
    industry: string;
    industryName: string;
    designMargin?: number;
  };
  calculations: {
    temperatureFactors: {
      Kt: number;
      adjustedPeukertN: number;
      tempRateFactor: number;
    };
    loadAnalysis: {
      totalDuration: number;
      avgCurrent: number;
      peakCurrent: number;
      peakToAverageRatio: number;
    };
    capacityFactors: {
      tempMarginAdjustment: number;
      effectiveAgingFactor: number;
      effectiveEfficiency: number;
      totalMargin: number;
    };
    finalCapacity: number;
  };
  loads: Array<{
    type: string;
    power: number;
    current: number;
    startTime: number;
    endTime: number;
    duration: number;
    powerFactor?: number;
    inverterEfficiency?: number;
    description?: string;
  }>;
  chartDataUrl?: string | null;
  ieee485Result?: IEEE485Result | null;
}

/** Props for the Hydrogen Venting PDF Report component */
export interface HydrogenVentingPDFReportProps {
  tier?: "draft" | "submission"; // PDF tier, defaults to 'submission'
  reportId?: string; // Unique report ID for submission tier
  // EBATT-214 Sprint 6 — doc-register metadata for per-page footer + watermark.
  revisionLetter?: string; // e.g. "A" (falls back to '—' when unsaved)
  docNumber?: string; // e.g. "DC-ALPHA-H2VENT-001" (falls back to '(unsaved)')
  savedAt?: string; // ISO date string for the footer (falls back to today)
  status?: DocStatus; // S0 draft → shows watermark; S3+ → no watermark
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
  projectName?: string;
  location?: string;
  batteryParams: {
    batteryType: string;
    chargingMethod: string;
    numCells: number;
    capacity: number;
    dilutionFactor: number;
    gasEvolutionCurrent: number;
  };
  roomParams: {
    length: number;
    width: number;
    height: number;
    roomVolume: number;
    ventilationType: string;
    heightDifference: number;
    ambientTemp: number;
    altitude: number;
  };
  fanConfig?: {
    fanFlowRate: number;
    fanFlowMargin: number;
    fansInParallel: number;
    fanRedundancy: number;
  };
  results: {
    hydrogenProduction: string;
    naturalVentFlow: string;
    forcedVentFlow: string;
    naturalAirChanges: string;
    forcedAirChanges: string;
    apertureArea: string;
    /** A = 28·Q with eBatt's 100 cm² floor, i.e. max(100, 28·Q) (amendment 3), shown alongside the reported value. */
    standardApertureArea?: string;
    /** True when the reported aperture used eBatt's stack-effect method (OD-5). */
    stackEffectApplied?: boolean;
    /** EN 50272-2:2001 cl. 8.7 / Annex B safety distance d (N = 1), mm; absent on older stored results. */
    safetyDistanceMm?: string;
    requiredDiameter: string;
    adjustedOneFanFlow: string;
    perFanFlow: string;
    totalFansWithRedundancy: string;
    isCompliant: boolean;
    safetyMargin: string;
    recommendations: string[];
  };
}
