/**
 * Client-side design package compiler (EBATT-050 Sprint 6).
 * Generates PDFs via @react-pdf/renderer pdf().toBlob() and bundles into ZIP via fflate.
 * Must be imported with dynamic({ ssr: false }) — @react-pdf requires browser.
 *
 * @deprecated EBATT-332 Sprint 3 — legacy `project_workflows`-keyed client-ZIP path
 * (`compilePackageBlob` / `WorkflowPackageData` keyed by `workflowId`). Superseded by
 * the canonical server-side doc_register package model (`src/lib/packages/*`). Full
 * removal deferred to P19.
 */
import React from 'react';
import { pdf } from '@react-pdf/renderer';
import { zipSync, strToU8 } from 'fflate';
import type { SharedReportMetadata } from '@/lib/reports/types';
import type { PackageItem } from '@/lib/ai/tools/package-tools';
import { BATTERY_SPECS_DISPLAY } from '@/lib/calculations/shared/constants-public';
import { SIZING_PROVENANCE_COPY, type SizingProvenance } from '@/lib/calculations/shared/sizing-provenance';
import { readStoredPeriodTimes, type PeriodTime } from '@/lib/calculations/shared/kt-hours';
import { readCapacityRatingBasis } from '@/lib/calculations/shared/capacity-rating-basis';
import { isLfpMethodVersion } from '@/lib/calculations/shared/lithium-sizing-types';
import type { IEEE485LithiumSizing } from '@/lib/calculations/shared/ieee485-lithium-result';
import type { CapacityRatingBasis } from '@/lib/calculations/shared/types';
import { CALCULATION_RECORD_TITLE, CALCULATION_RECORD_FILENAME_SLUG } from '@/lib/reports/calculation-record-naming';
import { reportFileStamp } from '@/lib/reports/report-date';
import { buildLogisticsInputSummary, buildContainerLoadingPlanInput } from './logistics-input-summary';

/** Workflow data shape returned by GET /api/v1/design-package/data. */
export interface WorkflowPackageData {
  workflowId: string;
  projectType: string;
  requirements: Record<string, unknown> | null;
  sizingResult: Record<string, unknown> | null;
  spatialResult: Record<string, unknown> | null;
  quoteRequestId: string | null;
  steps: Array<{ step: string; status: string; input_params?: Record<string, unknown> }>;
  availableItems: PackageItem[];
}

/** Result of package compilation. */
export interface CompileResult {
  blob: Blob;
  filename: string;
  itemCount: number;
}

/** Build shared metadata for PDF headers. */
export function buildMetadata(workflowId: string, reportType: string): SharedReportMetadata {
  return {
    title: `eBatt.ai ${reportType.replace(/[_-]/g, ' ')}`,
    reportId: `${workflowId}-${reportType}-${Date.now()}`,
    reportType: reportType as SharedReportMetadata['reportType'],
    generatedAt: new Date().toISOString(),
  };
}

/** Generate a single PDF blob from a React element. */
export async function generatePdfBlob(element: React.ReactElement): Promise<Uint8Array> {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const blob = await pdf(element as any).toBlob();
  const buffer = await blob.arrayBuffer();
  return new Uint8Array(buffer);
}

/**
 * #756 — appended to `ieee485Result.warnings` when the stored sizing record has
 * no finite `temperatureFactor`. The Calculation Record prints
 * `calculations.temperatureFactors.Kt`, the temperature correction factor
 * (§6.3.2); without the stored value it now prints the neutral 1.0000 (25 °C),
 * and this advisory says so instead of presenting a default as measured data.
 */
export const TEMPERATURE_FACTOR_FALLBACK_WARNING =
  'Temperature correction factor not recorded in the stored sizing result; 1.0000 (the 25 °C value) is shown in its place.';

/**
 * #1987: a stored number, or undefined. Deliberately NO default: the Calculation
 * Record prints "Not recorded" for an absent figure instead of a plausible-looking
 * one. `typeof`-strict on purpose — `Number(true)` is 1, and JSON-parsed engine
 * output is always a real number.
 */
function storedNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * EBATT-913 Sprint 2 — structural guard for a stored LFP result block
 * (`IEEE485LithiumSizing`, ADR-077 / EBATT-912). The design package rebuilds the
 * Calculation Record from `sizing_result_json`; the record's LFP branch reads
 * every field validated here, so a malformed block must yield `undefined` and
 * take the generic path rather than render undefined figures.
 */
const LITHIUM_FACTOR_KEYS = [
  'designMargin', 'usableFraction', 'coldCapacityFraction', 'endOfLifeFraction',
  'continuousC', 'shortTimeTiers', 'recoverySeconds', 'lowChargeContinuousC', 'rackAh',
] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const hasNumbers = (value: unknown, keys: readonly string[]): boolean =>
  isRecord(value) && keys.every((key) => typeof value[key] === 'number' && Number.isFinite(value[key]));

const hasStrings = (value: unknown, keys: readonly string[]): boolean =>
  isRecord(value) && keys.every((key) => typeof value[key] === 'string');

function isFactor(value: unknown): boolean {
  if (!isRecord(value)) return false;
  return (value.source === 'default' || value.source === 'entered') && value.value !== undefined;
}

function isStep(value: unknown): boolean {
  return hasNumbers(value, ['startTime', 'endTime', 'amperes', 'durationMinutes', 'ahRemoved', 'stateOfCharge']);
}

function readStoredLithiumSizing(value: unknown): IEEE485LithiumSizing | undefined {
  if (!isRecord(value)) return undefined;
  const block = value as Partial<IEEE485LithiumSizing>;
  if (!isLfpMethodVersion(block.methodVersion)) return undefined;
  if (!hasNumbers(block, ['headlineAh', 'ratedAhOneDecimal', 'ratedAh', 'cellsInSeries', 'systemVoltage', 'totalAhRemoved', 'minDischargeTemperature'])) {
    return undefined;
  }
  if (block.governedBy !== 'ampere-hours' && block.governedBy !== 'current' && block.governedBy !== 'low-charge') {
    return undefined;
  }
  if (typeof block.provisional !== 'string' && block.provisional !== null) return undefined;
  if (typeof block.voltageNote !== 'string') return undefined;
  for (const key of ['manufacturer', 'model', 'datasheetRevision'] as const) {
    if (block[key] !== null && typeof block[key] !== 'string') return undefined;
  }
  if (!block.factors || !LITHIUM_FACTOR_KEYS.every((key) => isFactor(block.factors?.[key]))) return undefined;
  if (!hasNumbers(block.ampereHours, ['removedAh', 'ratedAh', 'coldFraction'])) return undefined;
  if (!hasNumbers(block.racks, ['rackAh', 'racksRequired', 'racksInstalled', 'cRateOnRequiredRacks'])) return undefined;
  if (!isRecord(block.current) || !isRecord(block.lowCharge)) return undefined;
  if (block.current.governingRun !== null && !hasNumbers(block.current.governingRun, ['amperes', 'runSeconds', 'ratingC', 'ratedAh'])) {
    return undefined;
  }
  if (!hasStrings(block.working, ['ampereHours', 'current', 'sizedBy'])) return undefined;
  if (!Array.isArray(block.steps) || !block.steps.every(isStep)) return undefined;
  if (!Array.isArray(block.warnings) || !block.warnings.every((warning) => typeof warning === 'string')) return undefined;
  return block as IEEE485LithiumSizing;
}

/** Build IEEE 485 compliance cert props from workflow data. */
export function buildComplianceCertProps(
  sizingResult: Record<string, unknown>,
  requirements: Record<string, unknown> | null,
): {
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
    temperatureFactors: { Kt: number; adjustedPeukertN: number; tempRateFactor: number };
    loadAnalysis: { totalDuration: number; avgCurrent: number; peakCurrent: number; peakToAverageRatio: number };
    capacityFactors: { tempMarginAdjustment: number; effectiveAgingFactor: number; effectiveEfficiency: number; totalMargin: number };
  };
  ieee485Result: {
    uncorrectedCellSize: number;
    temperatureFactor: number;
    designMargin: number;
    agingFactor: number;
    requiredCellCapacity: number;
    cellsInSeries: number;
    stringCapacity: number;
    energyCapacity: number;
    warnings: string[];
    complianceNotes: string[];
    totalDurationHours?: number;
    effectiveEfficiency?: number;
    avgCurrent?: number;
    peakToAverageRatio?: number;
    worstCaseKt?: number;
    worstCaseKtPeriod?: number;
    periods?: PeriodTime[];
    sizingProvenance?: SizingProvenance;
    capacityRatingBasis?: CapacityRatingBasis;
    lithiumSizing?: IEEE485LithiumSizing;
  };
} {
  const r = sizingResult;
  const req = requirements ?? {};
  const systemVoltage = Number(req.systemVoltage ?? req.dcVoltage ?? 125);
  const temperature = Number(req.temperature ?? req.ambientTemperature ?? 25);
  const batteryType = String(req.chemistry ?? 'vrla');

  // #756: `temperatureFactor` is the TEMPERATURE CORRECTION factor (§6.3.2),
  // not the capacity rating factor (§6.4.3) that `worstCaseKt` carries — the two
  // are different physical quantities and must not substitute for each other.
  // A record without a finite value gets the neutral 1 (25 °C) and the advisory.
  const hasStoredTemperatureFactor =
    r.temperatureFactor !== null &&
    r.temperatureFactor !== undefined &&
    Number.isFinite(Number(r.temperatureFactor));

  return {
    batterySpecs: {
      capacity: Number(r.requiredCellCapacity ?? 0),
      voltage: systemVoltage,
      type: batteryType,
      typeName: batteryType.toUpperCase(),
      // EBATT-440 Sprint 3: was a hardcoded `80`, the PERCENTAGE convention.
      // Every other producer in this repo carries maxDOD as a FRACTION
      // (BATTERY_SPECS_DISPLAY in constants-public.ts, BATTERY_SPECS in
      // server/tables/battery-specs.ts — both 0.7/0.8/0.9/0.85), and
      // IEEE485PDFReport renders `(batterySpecs.maxDOD * 100).toFixed(0)` + '%',
      // so `80` would print "8000%".
      //
      // This correction is LATENT, not a fix to rendered output: both callers of
      // this builder (the `compliance_cert` branch below, and compiler-filing.tsx)
      // feed IEEE485ComplianceCert, which references `maxDOD` zero times
      // (verified by grep on the component). The value is sourced per-chemistry
      // rather than replaced with a flat 0.8 because this call site defaults
      // `batteryType` to 'vrla', whose real maxDOD is 0.7 — a flat 0.8 would swap
      // an obvious 8000% for a plausible-but-wrong 80% on a procurement document.
      // Same treatment, same reasoning as `adjustedPeukertN` below (EBATT-413).
      //
      // EBATT-458 (P10) Sprint 4: `maxDOD` is now classified `checked-not-sized`
      // in src/lib/calculations/shared/reference-only-parameters.ts (ADR-018
      // b.11; EBATT-457/P09) — the sized result is compared against it, never
      // sized from it. IEEE485PDFReport.tsx discloses this via
      // CHECKED_NOT_SIZED_NOTE beside the System Configuration entry.
      maxDOD: BATTERY_SPECS_DISPLAY[batteryType]?.maxDOD ?? 0.7,
      temperature,
      industry: 'general',
      industryName: 'General',
      designMargin: Number(r.designMargin ?? 1.15),
    },
    calculations: {
      temperatureFactors: {
        Kt: hasStoredTemperatureFactor ? Number(r.temperatureFactor) : 1,
        // EBATT-413: was a hardcoded 1.2, which matches no chemistry in the table
        // (vrla 1.15, vla 1.12, lithium 1.05, nicad 1.08); it is now sourced from
        // BATTERY_SPECS_DISPLAY, the client-safe mirror of the server table (which
        // is marked server-only).
        //
        // This correction is PRE-EMPTIVE, not a fix to rendered output: no
        // design-package artifact prints this field today. Both call sites of this
        // builder (the `compliance_cert` branch below, and compiler-filing.tsx)
        // feed IEEE485ComplianceCert, which reads only `temperatureFactors.Kt`;
        // the one component that renders the Peukert number is BatteryReport, and
        // the `sizing_report` producer is skipped in the branch just above that
        // one. The literal is replaced so the value is right if either fact
        // changes. (Anchored on content, not line numbers, which drifted once
        // already.)
        //
        // EBATT-458 (P10) Sprint 4: this field feeds the PDF's §1.2 readout,
        // where the underlying `peukertN` is classified `not-read` in
        // reference-only-parameters.ts. The field name retaining "adjusted"
        // while no adjustment occurs is a known, deliberately-unactioned
        // follow-up — the rendered *label* was the defect and Sprint 2 fixed
        // it (SPEC.md §12); renaming this field is out of scope here.
        adjustedPeukertN: BATTERY_SPECS_DISPLAY[batteryType]?.peukertN ?? 1.15,
        tempRateFactor: 1,
      },
      loadAnalysis: {
        totalDuration: Number(r.totalDurationHours ?? 0) * 60,
        avgCurrent: Number(r.avgCurrent ?? 0),
        peakCurrent: Number(r.peakCurrent ?? 0),
        peakToAverageRatio: Number(r.peakToAverageRatio ?? 1),
      },
      capacityFactors: {
        // #756: multiplicative (engine: 1 + 0.05 × deviation); neutral is 1.
        tempMarginAdjustment: Number(r.tempMarginAdjustment ?? 1),
        effectiveAgingFactor: Number(r.agingFactor ?? 1.25),
        effectiveEfficiency: Number(r.effectiveEfficiency ?? 1),
        totalMargin: Number(r.designMargin ?? 1.15),
      },
    },
    ieee485Result: {
      uncorrectedCellSize: Number(r.uncorrectedCellSize ?? 0),
      temperatureFactor: Number(r.temperatureFactor ?? 1),
      designMargin: Number(r.designMargin ?? 1.15),
      agingFactor: Number(r.agingFactor ?? 1.25),
      requiredCellCapacity: Number(r.requiredCellCapacity ?? 0),
      cellsInSeries: Number(r.cellsInSeries ?? 0),
      stringCapacity: Number(r.stringCapacity ?? 0),
      energyCapacity: Number(r.energyCapacity ?? 0),
      warnings: [
        ...(Array.isArray(r.warnings) ? r.warnings.map(String) : []),
        ...(hasStoredTemperatureFactor ? [] : [TEMPERATURE_FACTOR_FALLBACK_WARNING]),
      ],
      complianceNotes: Array.isArray(r.complianceNotes) ? r.complianceNotes.map(String) : [],
      // #1987: every further field IEEE485ComplianceCert reads, copied from the
      // stored engine result (step-executors.ts writes it verbatim). Absent stays
      // absent: the Sizing Results rows print "Not recorded" rather than a
      // defaulted figure.
      totalDurationHours: storedNumber(r.totalDurationHours),
      effectiveEfficiency: storedNumber(r.effectiveEfficiency),
      avgCurrent: storedNumber(r.avgCurrent),
      peakToAverageRatio: storedNumber(r.peakToAverageRatio),
      worstCaseKt: storedNumber(r.worstCaseKt),
      worstCaseKtPeriod: storedNumber(r.worstCaseKtPeriod),
      periods: readStoredPeriodTimes(r.periods), // EBATT-788: Kt (h) needs each period's time to section end
      sizingProvenance:
        typeof r.sizingProvenance === 'string' &&
        Object.prototype.hasOwnProperty.call(SIZING_PROVENANCE_COPY, r.sizingProvenance)
          ? (r.sizingProvenance as SizingProvenance)
          : undefined,
      capacityRatingBasis: readCapacityRatingBasis(r) ?? undefined,
      lithiumSizing: readStoredLithiumSizing(r.lithiumSizing),
    },
  };
}

/** Build floor plan input from spatial result. */
export function buildFloorPlanInput(spatialResult: Record<string, unknown>): {
  room: { length: number; width: number };
  positions: Array<{ x: number; y: number; rotation: number; rackId: string }>;
  rackWidth: number;
  rackDepth: number;
  violations: Array<{ rackId: string; type: string; required: number; actual: number }>;
} {
  const s = spatialResult;
  const room = (s.room ?? s.roomDimensions ?? {}) as Record<string, unknown>;
  const positions = Array.isArray(s.positions) ? s.positions : [];
  const violations = Array.isArray(s.violations) ? s.violations : [];

  return {
    room: {
      length: Number(room.length ?? 6),
      width: Number(room.width ?? 4),
    },
    positions: positions.map((p: Record<string, unknown>) => ({
      x: Number(p.x ?? 0),
      y: Number(p.y ?? 0),
      rotation: Number(p.rotation ?? 0),
      rackId: String(p.rackId ?? p.id ?? ''),
    })),
    rackWidth: Number(s.rackWidth ?? s.batteryWidth ?? 0.5),
    rackDepth: Number(s.rackDepth ?? s.batteryDepth ?? 0.3),
    violations: violations.map((v: Record<string, unknown>) => ({
      rackId: String(v.rackId ?? ''),
      type: String(v.type ?? ''),
      required: Number(v.required ?? 0),
      actual: Number(v.actual ?? 0),
    })),
  };
}

/**
 * Compile a design package ZIP from workflow data.
 * Dynamically imports PDF components to avoid SSR issues.
 * Returns a Blob for browser download.
 */
export async function compilePackageBlob(
  data: WorkflowPackageData,
  selectedItems: string[],
  onProgress?: (current: number, total: number) => void,
): Promise<CompileResult> {
  const files: Record<string, Uint8Array> = {};
  const available = data.availableItems.filter(
    (item) => item.available && selectedItems.includes(item.type),
  );
  let completed = 0;
  const total = available.length;
  let riskData: Record<string, unknown> | null = null;

  for (const item of available) {
    onProgress?.(completed, total);

    if (item.type === 'sizing_report' && data.sizingResult) {
      // IEEE 485 sizing report — skip (requires full calculator input data
      // not stored in workflow; compliance cert covers sizing output)
    }

    if (item.type === 'compliance_cert' && data.sizingResult) {
      const { default: IEEE485ComplianceCert } = await import(
        '@/components/tools/IEEE485ComplianceCert'
      );
      const props = buildComplianceCertProps(data.sizingResult, data.requirements);
      // EBATT-424 §3.8: built explicitly rather than via buildMetadata, which
      // derived BOTH the rendered title and the header badge from an old-genre
      // slug that was not even a valid ReportType — so the badge fell through
      // ReportHeader's `?? metadata.reportType` and printed the raw slug.
      // `ieee485_compliance` is the existing, valid key (§4.2: keep the key,
      // only its LABEL moved), so the badge now resolves to the Calculation
      // Record via REPORT_TYPE_LABELS.
      const metadata: SharedReportMetadata = {
        title: CALCULATION_RECORD_TITLE,
        reportType: 'ieee485_compliance',
        generatedAt: new Date().toISOString(),
        reportId: `${data.workflowId}-${CALCULATION_RECORD_FILENAME_SLUG}-${Date.now()}`,
      };
      const element = React.createElement(IEEE485ComplianceCert, {
        metadata,
        pro: true,
        batterySpecs: props.batterySpecs,
        calculations: props.calculations as Parameters<typeof IEEE485ComplianceCert>[0]['calculations'],
        ieee485Result: props.ieee485Result as Parameters<typeof IEEE485ComplianceCert>[0]['ieee485Result'],
      });
      const pdfBytes = await generatePdfBlob(element);
      // EBATT-424 §2.2: zip entry name. compiler-filing.tsx keeps its own parallel
      // ITEM_FILENAMES literal — both move together or the two compilers emit
      // differently-named entries for the same document.
      files[`${CALCULATION_RECORD_FILENAME_SLUG}.pdf`] = pdfBytes;
    }

    if (item.type === 'floor_plan' && data.spatialResult) {
      const { default: FloorPlanPDF } = await import(
        '@/components/tools/FloorPlanPDF'
      );
      const floorPlanInput = buildFloorPlanInput(data.spatialResult);
      const metadata = buildMetadata(data.workflowId, 'floor_plan');
      const element = React.createElement(FloorPlanPDF, {
        metadata,
        pro: true,
        floorPlanInput: floorPlanInput as unknown as Parameters<typeof FloorPlanPDF>[0]['floorPlanInput'],
      });
      const pdfBytes = await generatePdfBlob(element);
      files['floor-plan.pdf'] = pdfBytes;
    }

    if (item.type === 'sld' && data.sizingResult) {
      const { default: SingleLineDiagramPDF } = await import(
        '@/components/tools/SingleLineDiagramPDF'
      );
      const r = data.sizingResult;
      const req = data.requirements ?? {};
      const systemVoltage = Number(req.systemVoltage ?? req.dcVoltage ?? 125);
      const batteryType = String(req.chemistry ?? 'vrla');
      const metadata = buildMetadata(data.workflowId, 'single_line_diagram');
      const element = React.createElement(SingleLineDiagramPDF, {
        metadata,
        pro: true,
        systemVoltage,
        batteryType,
        ieee485Result: {
          cellsInSeries: Number(r.cellsInSeries ?? 0),
          stringCapacity: Number(r.stringCapacity ?? 0),
          requiredCellCapacity: Number(r.requiredCellCapacity ?? 0),
          peakCurrent: Number(r.peakCurrent ?? 0),
          avgCurrent: Number(r.avgCurrent ?? 0),
        },
      });
      const pdfBytes = await generatePdfBlob(element);
      files['single-line-diagram.pdf'] = pdfBytes;
    }

    if (item.type === 'risk_report') {
      const riskStep = data.steps.find(s => s.step === 'risk_assessment');
      if (riskStep?.input_params) {
        riskData = riskStep.input_params;
      }
    }

    if (item.type === 'logistics_report') {
      const logisticsStep = data.steps.find(s => s.step === 'logistics');
      if (logisticsStep?.input_params) {
        const { default: LogisticsReportPDF } = await import(
          '@/components/tools/LogisticsReportPDF'
        );
        const lr = logisticsStep.input_params;
        const inputSummary = buildLogisticsInputSummary(lr);
        const metadata = buildMetadata(data.workflowId, 'logistics_assessment');
        const element = React.createElement(LogisticsReportPDF, {
          result: lr,
          inputSummary,
          metadata,
          pro: true,
        } as unknown as Parameters<typeof LogisticsReportPDF>[0]);
        const pdfBytes = await generatePdfBlob(element);
        files['logistics-report.pdf'] = pdfBytes;
      }
    }

    if (item.type === 'container_loading_plan') {
      const logisticsStep = data.steps.find(s => s.step === 'logistics');
      if (logisticsStep?.input_params) {
        const { default: ContainerLoadingPlanPDF } = await import(
          '@/components/tools/ContainerLoadingPlanPDF'
        );
        const clpMetadata = buildMetadata(data.workflowId, 'container_loading_plan');
        const element = React.createElement(ContainerLoadingPlanPDF, {
          metadata: clpMetadata,
          pro: true,
          ...buildContainerLoadingPlanInput(logisticsStep.input_params, data.requirements),
        });
        const pdfBytes = await generatePdfBlob(element);
        files['container-loading-plan.pdf'] = pdfBytes;
      }
    }

    if (item.type === 'installation_checklist' && data.sizingResult && data.spatialResult) {
      const { default: InstallationChecklist } = await import(
        '@/components/tools/InstallationChecklist'
      );
      const { getInstallationContent, buildInstallationContext } = await import(
        '@/lib/deliverables/installation-content'
      );
      const context = buildInstallationContext(data);
      const content = getInstallationContent(context.chemistry, context);
      const metadata = buildMetadata(data.workflowId, 'installation_checklist');
      const element = React.createElement(InstallationChecklist, {
        metadata,
        pro: true,
        projectSummary: {
          batteryModel: context.batteryModel,
          chemistry: context.chemistryName,
          quantity: context.quantity,
          systemVoltage: context.systemVoltage,
          capacity: context.capacity,
        },
        content,
      });
      const pdfBytes = await generatePdfBlob(element);
      files['installation-checklist.pdf'] = pdfBytes;
    }

    if (item.type === 'maintenance_schedule' && data.sizingResult) {
      const { default: MaintenanceSchedule } = await import(
        '@/components/tools/MaintenanceSchedule'
      );
      const { getMaintenanceContent, buildInstallationContext } = await import(
        '@/lib/deliverables/installation-content'
      );
      const context = buildInstallationContext(data);
      const content = getMaintenanceContent(context.chemistry);
      const metadata = buildMetadata(data.workflowId, 'maintenance_schedule');
      const element = React.createElement(MaintenanceSchedule, {
        metadata,
        pro: true,
        projectSummary: {
          batteryModel: context.batteryModel,
          chemistry: context.chemistryName,
          quantity: context.quantity,
          systemVoltage: context.systemVoltage,
          capacity: context.capacity,
        },
        content,
      });
      const pdfBytes = await generatePdfBlob(element);
      files['maintenance-schedule.pdf'] = pdfBytes;
    }

    completed++;
  }

  onProgress?.(total, total);

  // Add a manifest file
  const manifest: Record<string, unknown> = {
    workflowId: data.workflowId,
    projectType: data.projectType,
    generatedAt: new Date().toISOString(),
    generatedBy: 'eBatt.ai',
    files: Object.keys(files),
  };
  if (riskData) {
    manifest.riskAssessment = riskData;
  }
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  const zipData = zipSync(files);
  const blob = new Blob([zipData.buffer as ArrayBuffer], { type: 'application/zip' });
  const filename = `ebatt-design-package-${reportFileStamp()}.zip`;

  return { blob, filename, itemCount: Object.keys(files).length - 1 };
}
