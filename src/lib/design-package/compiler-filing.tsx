/**
 * Client-side design package filing pipeline (EBATT-061 Sprint 2).
 * Generates PDFs via @react-pdf/renderer and files each into the document register
 * via POST /api/v1/design-package/{packageId}/file.
 *
 * Reuses generatePdfBlob, buildMetadata, buildComplianceCertProps, buildFloorPlanInput
 * from compiler.tsx to avoid code duplication.
 *
 * Must be imported with dynamic({ ssr: false }) — @react-pdf requires browser.
 */
import React from 'react';
import { zipSync, strToU8 } from 'fflate';
import type { WorkflowPackageData, CompileResult } from './compiler';
import {
  generatePdfBlob,
  buildMetadata,
  buildComplianceCertProps,
  buildFloorPlanInput,
} from './compiler';
import type { SharedReportMetadata } from '@/lib/reports/types';
import {
  CALCULATION_RECORD_TITLE,
  CALCULATION_RECORD_LABEL,
  CALCULATION_RECORD_FILENAME_SLUG,
} from '@/lib/reports/calculation-record-naming';
import { reportFileStamp } from '@/lib/reports/report-date';
import { buildLogisticsInputSummary, buildContainerLoadingPlanInput } from './logistics-input-summary';

/** Map package item types to doc_register DocType values. */
const ITEM_TO_DOC_TYPE: Record<string, string> = {
  compliance_cert: 'COMPLIANCE',
  floor_plan: 'DRAWING',
  sld: 'DRAWING',
  logistics_report: 'SHIPPING',
  installation_checklist: 'INSTALLATION',
  maintenance_schedule: 'MAINTENANCE',
  container_loading_plan: 'SHIPPING',
};

/** Map package item types to human-readable titles. */
const ITEM_TITLES: Record<string, string> = {
  // EBATT-424 §2.2. NOTE: this title is POSTed to the file API and persisted into
  // D1 `doc_register.title` (:112). No migration is written — rows already filed
  // are a truthful record of what was filed under the old genre; only new filings
  // take the calculation-record title.
  compliance_cert: CALCULATION_RECORD_LABEL,
  floor_plan: 'Battery Room Floor Plan',
  sld: 'Single Line Diagram',
  logistics_report: 'Logistics Assessment Report',
  installation_checklist: 'Installation Checklist',
  maintenance_schedule: 'Maintenance Schedule',
  container_loading_plan: 'Container Loading Plan',
};

/** Map package item types to filenames. */
const ITEM_FILENAMES: Record<string, string> = {
  compliance_cert: `${CALCULATION_RECORD_FILENAME_SLUG}.pdf`,
  floor_plan: 'floor-plan.pdf',
  sld: 'single-line-diagram.pdf',
  logistics_report: 'logistics-report.pdf',
  installation_checklist: 'installation-checklist.pdf',
  maintenance_schedule: 'maintenance-schedule.pdf',
  container_loading_plan: 'container-loading-plan.pdf',
};

/** Filing progress states. */
export type FilingStatus = 'generating' | 'uploading' | 'filed' | 'failed';
export interface FilingProgress {
  current: number;
  total: number;
  item: string;
  status: FilingStatus;
}

/**
 * Compile PDFs and file each into the document register via the filing endpoint.
 * Falls back to client-side-only ZIP if filing fails for >50% of docs.
 *
 * @param data - Workflow data from GET /api/v1/design-package/data
 * @param selectedItems - Item type strings to generate
 * @param packageId - Design package ID from the data route response
 * @param onProgress - Optional progress callback for UI updates
 * @returns CompileResult — same shape as compilePackageBlob for backwards compatibility
 */
export async function compileAndFilePackage(
  data: WorkflowPackageData,
  selectedItems: string[],
  packageId: string,
  onProgress?: (progress: FilingProgress) => void,
): Promise<CompileResult> {
  const files: Record<string, Uint8Array> = {};
  const available = data.availableItems.filter(
    (item) => item.available && selectedItems.includes(item.type),
  );
  const total = available.length;
  let completed = 0;
  let filingFailures = 0;

  for (const item of available) {
    onProgress?.({ current: completed, total, item: item.type, status: 'generating' });

    let pdfBytes: Uint8Array | null = null;
    const fileKey = ITEM_FILENAMES[item.type] ?? `${item.type}.pdf`;

    try {
      pdfBytes = await generatePdfForItem(data, item.type);
    } catch (err) {
      console.error(`Failed to generate PDF for ${item.type}:`, err);
    }

    if (!pdfBytes) {
      completed++;
      continue;
    }

    files[fileKey] = pdfBytes;

    // Upload to filing endpoint
    onProgress?.({ current: completed, total, item: item.type, status: 'uploading' });
    try {
      const formData = new FormData();
      formData.append('file', new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' }), fileKey);
      formData.append('docType', ITEM_TO_DOC_TYPE[item.type] ?? 'OTHER');
      formData.append('title', ITEM_TITLES[item.type] ?? item.type);
      formData.append('filename', fileKey);
      formData.append('idempotencyKey', `${data.workflowId}:${item.type}:v1`);

      const res = await fetch(`/api/v1/design-package/${packageId}/file`, {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        filingFailures++;
        console.error(`Filing failed for ${item.type}: ${res.status}`);
      } else {
        onProgress?.({ current: completed, total, item: item.type, status: 'filed' });
      }
    } catch (err) {
      filingFailures++;
      console.error(`Filing error for ${item.type}:`, err);
    }

    completed++;
  }

  // If >50% failed, this is a degraded experience — still return ZIP
  if (filingFailures > total / 2) {
    console.error(`Filing degraded: ${filingFailures}/${total} failures. Client-side ZIP only.`);
  }

  // Try to mark package as complete if any docs were filed
  if (filingFailures < total) {
    try {
      await fetch(`/api/v1/design-package/${packageId}/complete`, { method: 'POST' });
    } catch {
      // Best-effort — ZIP still available client-side
    }
  }

  // Build client-side ZIP (always available, regardless of filing success)
  const manifest: Record<string, unknown> = {
    workflowId: data.workflowId,
    projectType: data.projectType,
    generatedAt: new Date().toISOString(),
    generatedBy: 'eBatt.ai',
    files: Object.keys(files),
    packageId,
    filingFailures,
  };
  files['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  const zipData = zipSync(files);
  const blob = new Blob([zipData.buffer as ArrayBuffer], { type: 'application/zip' });
  const filename = `ebatt-design-package-${reportFileStamp()}.zip`;

  return { blob, filename, itemCount: Object.keys(files).length - 1 };
}

/**
 * Generate a single PDF blob for a given item type.
 * Uses shared helper functions imported from compiler.tsx.
 */
async function generatePdfForItem(
  data: WorkflowPackageData,
  itemType: string,
): Promise<Uint8Array | null> {
  if (itemType === 'compliance_cert' && data.sizingResult) {
    const { default: IEEE485ComplianceCert } = await import(
      '@/components/tools/IEEE485ComplianceCert'
    );
    const props = buildComplianceCertProps(data.sizingResult, data.requirements);
    // EBATT-424 §3.8 — mirrors compiler.tsx's compliance_cert branch. See the
    // comment there: buildMetadata derived both the rendered title and the
    // header badge from an old-genre slug that is not a valid ReportType.
    // These are two parallel compilers with independent literals.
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
    return generatePdfBlob(element);
  }

  if (itemType === 'floor_plan' && data.spatialResult) {
    const { default: FloorPlanPDF } = await import('@/components/tools/FloorPlanPDF');
    const floorPlanInput = buildFloorPlanInput(data.spatialResult);
    const metadata = buildMetadata(data.workflowId, 'floor_plan');
    const element = React.createElement(FloorPlanPDF, {
      metadata,
      pro: true,
      floorPlanInput: floorPlanInput as unknown as Parameters<typeof FloorPlanPDF>[0]['floorPlanInput'],
    });
    return generatePdfBlob(element);
  }

  if (itemType === 'sld' && data.sizingResult) {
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
    return generatePdfBlob(element);
  }

  if (itemType === 'logistics_report') {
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
      return generatePdfBlob(element);
    }
  }

  if (itemType === 'container_loading_plan') {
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
      return generatePdfBlob(element);
    }
  }

  if (itemType === 'installation_checklist' && data.sizingResult && data.spatialResult) {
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
    return generatePdfBlob(element);
  }

  if (itemType === 'maintenance_schedule' && data.sizingResult) {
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
    return generatePdfBlob(element);
  }

  return null;
}
