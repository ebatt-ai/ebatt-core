/**
 * Logistics report input summary for the design-package compilers (EBATT-653).
 *
 * `compilePackageBlob` (compiler.tsx) and `compileAndFilePackage`
 * (compiler-filing.tsx) both render `LogisticsReportPDF` from a stored
 * logistics step. `destinationCountry` is what `formatDutyRate` keys the
 * "(indicative)" label off (LogisticsReportPDF.tsx:242). It is present only on
 * steps stored by `executeLogisticsStep` after EBATT-653; older steps print no
 * Destination row, and any Duty Rate cell keeps '(indicative)' until the step
 * is re-run.
 *
 * EBATT-661: the summary now carries only what the stored row holds. The exact
 * calculator input is read from `calculationInput` (written by the fixed
 * executor); a pre-change step's only stored battery count is
 * `containerization.totalBatteriesLoaded`. Anything the row does not carry is
 * left undefined and rendered as an em dash by the PDF — no literal fallback.
 * EBATT-663: `buildContainerLoadingPlanInput` is the container loading plan's
 * reader over the same stored row (estimate flags: sibling `estimatedInputs`).
 * Pure module: no `server-only`, no @react-pdf import.
 */
import type { BatteryDimensions, ContainerLoadResult, LogisticsChemistry, PalletType, TransportMode } from '@/lib/logistics/types';
import { buildContainerLayout, type ContainerLayoutResult } from '@/lib/deliverables/container-layout';
import type { LogisticsInputSummary } from '@/lib/reports/logistics-report-props';

/** Container types `CONTAINER_SPECS` can resolve (`src/lib/logistics/constants.ts`). */
const CONTAINER_TYPES = ['20ft', '40ft', '40ft_hc'] as const;

const CONTAINER_NUMERIC_KEYS = ['batteriesPerPallet', 'stackingLevels', 'palletsRequired', 'containersRequired', 'totalBatteriesLoaded', 'volumeUtilizationPercent', 'weightUtilizationPercent', 'palletsPerContainer', 'wastedCapacity'] as const;

/** Props `ContainerLoadingPlanPDF` receives from a stored logistics step. */
export interface ContainerLoadingPlanInput {
  containerLayout?: ContainerLayoutResult;
  containerizationData?: ContainerLoadResult;
  batteryInfo: {
    model?: string;
    chemistry?: string;
    dimensions?: BatteryDimensions;
    weightKg?: number;
    dimensionsEstimated?: boolean;
    weightEstimated?: boolean;
  };
  projectSummary: {
    projectName?: string;
    systemVoltage?: number;
    quantity?: number;
    quantityEstimated?: boolean;
  };
}

/** The three values the logistics bridge may substitute a literal default for. */
interface StoredEstimate {
  weight: boolean;
  dimensions: boolean;
  quantity: boolean;
}

/** The stored destination, or undefined when absent, empty or not a string. */
function storedDestination(lr: Record<string, unknown>): string | undefined {
  const value = lr.destinationCountry;
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** An object-valued stored field, or undefined for anything else. */
function storedRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function storedString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function storedNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function storedDimensions(value: unknown): BatteryDimensions | undefined {
  const dims = storedRecord(value);
  if (!dims) return undefined;
  const lengthMm = storedNumber(dims.lengthMm);
  const widthMm = storedNumber(dims.widthMm);
  const heightMm = storedNumber(dims.heightMm);
  if (lengthMm === undefined || widthMm === undefined || heightMm === undefined) return undefined;
  return { lengthMm, widthMm, heightMm };
}

/** A positive finite stored number; a numeric string is accepted (form-saved requirements). */
function storedPositiveNumber(value: unknown): number | undefined {
  const n =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && value.trim() !== ''
        ? Number(value)
        : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** A1: the flags live in `input_params.estimatedInputs`; only an explicit `true` counts. */
function storedEstimated(value: unknown): StoredEstimate {
  const e = storedRecord(value);
  return { weight: e?.weight === true, dimensions: e?.dimensions === true, quantity: e?.quantity === true };
}

function storedPalletType(value: unknown): PalletType | undefined {
  return value === 'EUR' || value === 'US' ? value : undefined;
}

/** A2: the stored containerization result, or undefined unless every key is real. */
function storedContainerization(value: unknown): ContainerLoadResult | undefined {
  const c = storedRecord(value);
  if (!c) return undefined;
  const containerType = CONTAINER_TYPES.find((t) => t === c.containerType);
  if (!containerType) return undefined;
  const numbers: number[] = [];
  for (const key of CONTAINER_NUMERIC_KEYS) {
    const n = storedNumber(c[key]);
    if (n === undefined) return undefined;
    numbers.push(n);
  }
  const [batteriesPerPallet, stackingLevels, palletsRequired, containersRequired, totalBatteriesLoaded, volumeUtilizationPercent, weightUtilizationPercent, palletsPerContainer, wastedCapacity] = numbers;
  return { containerType, batteriesPerPallet, stackingLevels, palletsRequired, containersRequired, totalBatteriesLoaded, volumeUtilizationPercent, weightUtilizationPercent, palletsPerContainer, wastedCapacity };
}

/**
 * Build `ContainerLoadingPlanPDF`'s props from a stored logistics step.
 *
 * D1: both compilers call this and keep no copy of the field mapping.
 * D2: `calculationInput` first, then only keys the stored row really carries;
 * a value with no stored source is undefined (printed as an em dash). The only
 * legacy value is `containerization.totalBatteriesLoaded` as the quantity.
 * A5: no pallet default — no stored pallet type means no layout.
 */
export function buildContainerLoadingPlanInput(
  lr: Record<string, unknown>,
  requirements: Record<string, unknown> | null,
): ContainerLoadingPlanInput {
  const calc = storedRecord(lr.calculationInput);
  const container = storedRecord(lr.containerization);
  const req = requirements ?? {};
  const estimated = storedEstimated(lr.estimatedInputs);

  const raw = storedDimensions(calc?.batteryDimensions);
  const dimensions =
    raw && raw.lengthMm > 0 && raw.widthMm > 0 && raw.heightMm > 0 ? raw : undefined;

  const containerizationData = storedContainerization(lr.containerization);
  const palletType = storedPalletType(calc?.palletType);

  return {
    containerizationData,
    containerLayout:
      containerizationData && dimensions && palletType
        ? buildContainerLayout(containerizationData, dimensions, palletType)
        : undefined,
    batteryInfo: {
      model: storedString(req.batteryModel),
      chemistry: storedString(calc?.chemistry) ?? storedString(req.chemistry),
      dimensions,
      weightKg: storedPositiveNumber(calc?.batteryWeightKg),
      dimensionsEstimated: estimated.dimensions,
      weightEstimated: estimated.weight,
    },
    projectSummary: {
      projectName: storedString(req.projectName),
      systemVoltage: storedPositiveNumber(req.systemVoltage) ?? storedPositiveNumber(req.dcVoltage),
      quantity:
        storedPositiveNumber(calc?.quantity) ?? storedPositiveNumber(container?.totalBatteriesLoaded),
      quantityEstimated: estimated.quantity,
    },
  };
}

/**
 * Build `LogisticsReportPDF`'s `inputSummary` from a stored logistics step's
 * `input_params`.
 *
 * @param lr - the logistics step's `input_params`
 * @returns the summary; every field the stored row does not carry is undefined
 */
export function buildLogisticsInputSummary(lr: Record<string, unknown>): LogisticsInputSummary {
  const calc = storedRecord(lr.calculationInput);
  const container = storedRecord(lr.containerization);
  const estimated = storedEstimated(lr.estimatedInputs);
  const hasEstimate = estimated.weight || estimated.dimensions || estimated.quantity;
  return {
    chemistry: storedString(calc?.chemistry) as LogisticsChemistry | undefined,
    batteryWeightKg: storedNumber(calc?.batteryWeightKg),
    // D2: a pre-change step's only stored battery count is totalBatteriesLoaded,
    // which containerizer.ts:158-161 defines as min(capacity, quantity) = quantity.
    quantity: storedNumber(calc?.quantity) ?? storedNumber(container?.totalBatteriesLoaded),
    batteryDimensions: storedDimensions(calc?.batteryDimensions),
    transportMode: storedString(calc?.transportMode) as TransportMode | undefined,
    originCountry: storedString(calc?.originCountry),
    destinationCountry: storedDestination(lr),
    ...(hasEstimate ? { estimated } : {}),
  };
}
