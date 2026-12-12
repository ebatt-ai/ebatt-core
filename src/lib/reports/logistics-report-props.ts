/**
 * Logistics Assessment Report — Props and input summary types.
 * Used by LogisticsReportPDF component (EBATT-043 Sprint 2).
 */
import type { LogisticsResult, BatteryDimensions, LogisticsChemistry, TransportMode } from '../logistics/types';
import type { SharedReportMetadata } from './types';

/** EBATT-663: which echoed inputs the logistics bridge estimated, not received. */
export interface LogisticsEstimateFlags { weight?: boolean; dimensions?: boolean; quantity?: boolean; }

/** Summary of user-provided inputs echoed back in the PDF report header. */
export interface LogisticsInputSummary {
  /** Undefined when the stored step carries no `calculationInput` (pre-EBATT-661). */
  chemistry?: LogisticsChemistry;
  batteryWeightKg?: number;
  quantity?: number;
  batteryDimensions?: BatteryDimensions;
  transportMode?: TransportMode;
  originCountry?: string;
  destinationCountry?: string;
  /** Present only when at least one stored estimate flag is true (EBATT-663). */
  estimated?: LogisticsEstimateFlags;
}

/** Props for the LogisticsReportPDF @react-pdf Document component. */
export interface LogisticsReportProps {
  result: LogisticsResult;
  inputSummary: LogisticsInputSummary;
  metadata: SharedReportMetadata;
  /** NEW (EBATT-226): when true, drops DRAFT watermark for Pro renders. */
  pro?: boolean;
}
