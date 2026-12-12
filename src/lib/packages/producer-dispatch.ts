/**
 * Per-DocType PDF producer dispatcher (EBATT-226 Sprints 1 + 2).
 *
 * Maps each DocType in the package-upgrade flow to its rendering function.
 * Used in the browser by PackageUpgradeModal and by DocumentsCard's Regenerate
 * (render-regenerated-pdf.ts); never imported by a Worker server
 * surface — `pdf()` aborts on Workers (EBATT-672, #1834; enforced by
 * `npm run guard:worker`). Each upgraded item renders as a real Pro PDF (no
 * DRAFT watermark) instead of the legacy `DraftUpgradePlaceholderPDF`.
 *
 * Sprint 2 wires the 15 DocTypes whose templates exist today:
 *   IEEE485, H2VENT, SLD, FLOOR, INSTALL, MAINT, CONTAINER, LOGISTICS, PO,
 *   HYBRID, CERT485, CERT50272, SDS, SHIP, HAZMAT.
 * Sprint 5 adds FLOOR3D + ELEVATION_2D Pro variants (originally expected from
 * EBATT-223; authored in EBATT-226 Sprint 5 since EBATT-223 hasn't shipped).
 *
 * Per spec §2.2, `producePDFForDocType` THROWS for any DocType not in
 * `PRODUCERS` — there is no silent fallback to a placeholder.
 */
import React from 'react';
import { pdf } from '@react-pdf/renderer';
import type { DocType, DocStatus } from '@/lib/doc-register/types';
import { composeDrawingSet } from '@/lib/drawings/sheet-composer';
import type { ComposeDrawingSetInput } from '@/lib/drawings/sheet-composer';
import { DrawingSheetPDF } from '@/components/pdf/drawing/DrawingSheetPDF';

import { BatteryReport } from '@/components/tools/IEEE485PDFReport';
import { HydrogenReport } from '@/components/tools/HydrogenVentingPDFReport';
import SingleLineDiagramPDF from '@/components/tools/SingleLineDiagramPDF';
import FloorPlanPDF from '@/components/tools/FloorPlanPDF';
import InstallationChecklist from '@/components/tools/InstallationChecklist';
import MaintenanceSchedule from '@/components/tools/MaintenanceSchedule';
import ContainerLoadingPlanPDF from '@/components/tools/ContainerLoadingPlanPDF';
import LogisticsReportPDF from '@/components/tools/LogisticsReportPDF';
import PurchaseOrderPDF from '@/components/quotes/PurchaseOrderPDF';
import HybridSimulationReport from '@/components/hybrid/HybridSimulationReport';
import IEEE485ComplianceCert from '@/components/tools/IEEE485ComplianceCert';
import EN50272ComplianceCert from '@/components/tools/EN50272ComplianceCert';
import SafetyDataSheetPDF from '@/components/sds/SafetyDataSheetPDF';
import ShippingDeclarationPDF from '@/components/shipping/ShippingDeclarationPDF';
import HazmatDeclarationPDF from '@/components/hazmat/HazmatDeclarationPDF';
import FloorPlan3DSnapshotPDF from '@/components/3d/FloorPlan3DSnapshotPDF';
import Elevation2DPDF from '@/components/3d/Elevation2DPDF';
import DcSystemConfigReportPDF from '@/components/tools/DcSystemConfigReportPDF';

export interface ProducerInput {
  docType: DocType;
  /** Calculator state / AI deliverable payload — typed in producer-types.ts. */
  sourceState: unknown;
  /** When true, drops the DRAFT watermark for Pro renders. */
  pro: boolean;
  project: { name: string; code: string; id: string };
  user: { name: string; email: string };
}

export type Producer = (input: ProducerInput) => Promise<Uint8Array>;

/** `pdf()` typings reject our wrapper components even though they render
 *  Documents at runtime; cast through `never` per the existing PackageUpgradeModal
 *  pattern. */
async function renderToBytes(element: React.ReactElement): Promise<Uint8Array> {
  const blob = await pdf(element as never).toBlob();
  return new Uint8Array(await blob.arrayBuffer());
}

/** Narrow runtime check: is this sourceState a drawing-engine compose input
 *  (the upgrade modal's composed path, fed by the compose-input GET — EBATT-672)
 *  rather than the legacy ProjectContext shape the package-upgrade modal still
 *  produces client-side? The three keys are present
 *  on `ComposeDrawingSetInput` (sheet-composer.ts:30-40) and disjoint from all
 *  legacy resolver shapes (source-state-resolver.ts:92/163/179). */
function isComposeDrawingSetInput(s: unknown): s is ComposeDrawingSetInput {
  return (
    !!s &&
    typeof s === 'object' &&
    'systemData' in s &&
    'room' in s &&
    'electrical' in s
  );
}

/** New P06/P07 engine when sourceState is a ComposeDrawingSetInput (reached
 *  from the browser upgrade modal, never from a Worker — EBATT-672); legacy
 *  stub fallback for the current client-modal sourceState. The legacy fallback
 *  serves projects without a persisted compose input. `pro` drives the status
 *  only: S3 ("Issued for Construction", clean) when paid, S0 (watermarked)
 *  otherwise. */
function drawingProducer(
  group: 'floor' | 'elevation' | 'floor3d',
  legacy: Producer,
): Producer {
  return (i) => {
    if (!isComposeDrawingSetInput(i.sourceState)) return legacy(i);
    const composed = composeDrawingSet(i.sourceState);
    const status: DocStatus = i.pro ? 'S3' : 'S0';
    return renderToBytes(
      React.createElement(DrawingSheetPDF, { sheets: composed[group], status }),
    );
  };
}

const PRODUCERS: Partial<Record<DocType, Producer>> = {
  IEEE485: (i) =>
    renderToBytes(
      React.createElement(BatteryReport, {
        ...(i.sourceState as React.ComponentProps<typeof BatteryReport>),
        pro: i.pro,
      }),
    ),
  H2VENT: (i) =>
    renderToBytes(
      React.createElement(HydrogenReport, {
        ...(i.sourceState as React.ComponentProps<typeof HydrogenReport>),
        pro: i.pro,
      }),
    ),
  SLD: (i) =>
    renderToBytes(
      React.createElement(SingleLineDiagramPDF, {
        ...(i.sourceState as React.ComponentProps<typeof SingleLineDiagramPDF>),
        pro: i.pro,
      }),
    ),
  FLOOR: drawingProducer('floor', (i) =>
    renderToBytes(
      React.createElement(FloorPlanPDF, {
        ...(i.sourceState as React.ComponentProps<typeof FloorPlanPDF>),
        pro: i.pro,
      }),
    ),
  ),
  INSTALL: (i) =>
    renderToBytes(
      React.createElement(InstallationChecklist, {
        ...(i.sourceState as React.ComponentProps<typeof InstallationChecklist>),
        pro: i.pro,
      }),
    ),
  MAINT: (i) =>
    renderToBytes(
      React.createElement(MaintenanceSchedule, {
        ...(i.sourceState as React.ComponentProps<typeof MaintenanceSchedule>),
        pro: i.pro,
      }),
    ),
  CONTAINER: (i) =>
    renderToBytes(
      React.createElement(ContainerLoadingPlanPDF, {
        ...(i.sourceState as React.ComponentProps<typeof ContainerLoadingPlanPDF>),
        pro: i.pro,
      }),
    ),
  LOGISTICS: (i) =>
    renderToBytes(
      React.createElement(LogisticsReportPDF, {
        ...(i.sourceState as React.ComponentProps<typeof LogisticsReportPDF>),
        pro: i.pro,
      }),
    ),
  PO: (i) =>
    renderToBytes(
      React.createElement(PurchaseOrderPDF, {
        ...(i.sourceState as React.ComponentProps<typeof PurchaseOrderPDF>),
        pro: i.pro,
      }),
    ),
  HYBRID: (i) =>
    renderToBytes(
      React.createElement(HybridSimulationReport, {
        ...(i.sourceState as React.ComponentProps<typeof HybridSimulationReport>),
        pro: i.pro,
      }),
    ),
  CERT485: (i) =>
    renderToBytes(
      React.createElement(IEEE485ComplianceCert, {
        ...(i.sourceState as React.ComponentProps<typeof IEEE485ComplianceCert>),
        pro: i.pro,
      }),
    ),
  CERT50272: (i) =>
    renderToBytes(
      React.createElement(EN50272ComplianceCert, {
        ...(i.sourceState as React.ComponentProps<typeof EN50272ComplianceCert>),
        pro: i.pro,
      }),
    ),
  SDS: (i) =>
    renderToBytes(
      React.createElement(SafetyDataSheetPDF, {
        ...(i.sourceState as React.ComponentProps<typeof SafetyDataSheetPDF>),
        pro: i.pro,
      }),
    ),
  SHIP: (i) =>
    renderToBytes(
      React.createElement(ShippingDeclarationPDF, {
        ...(i.sourceState as React.ComponentProps<typeof ShippingDeclarationPDF>),
        pro: i.pro,
      }),
    ),
  HAZMAT: (i) =>
    renderToBytes(
      React.createElement(HazmatDeclarationPDF, {
        ...(i.sourceState as React.ComponentProps<typeof HazmatDeclarationPDF>),
        pro: i.pro,
      }),
    ),
  FLOOR3D: drawingProducer('floor3d', (i) =>
    renderToBytes(
      React.createElement(FloorPlan3DSnapshotPDF, {
        ...(i.sourceState as React.ComponentProps<typeof FloorPlan3DSnapshotPDF>),
        pro: i.pro,
      }),
    ),
  ),
  ELEVATION_2D: drawingProducer('elevation', (i) =>
    renderToBytes(
      React.createElement(Elevation2DPDF, {
        ...(i.sourceState as React.ComponentProps<typeof Elevation2DPDF>),
        pro: i.pro,
      }),
    ),
  ),
  DCSC_REPORT: (i) =>
    renderToBytes(
      React.createElement(DcSystemConfigReportPDF, {
        ...(i.sourceState as React.ComponentProps<typeof DcSystemConfigReportPDF>),
        pro: i.pro,
      }),
    ),
};

/** Render the Pro/DRAFT PDF for a single doc-register item. */
export async function producePDFForDocType(
  input: ProducerInput,
): Promise<Uint8Array> {
  const producer = PRODUCERS[input.docType];
  if (!producer) {
    throw new Error(`No producer for docType ${input.docType}`);
  }
  return producer(input);
}

/** True when a real PDF producer is registered for this DocType. Upload-only
 *  DocTypes (no generator) return false; callers iterating a deliverable set
 *  MUST skip them rather than calling producePDFForDocType (which throws). */
export function hasProducerForDocType(docType: DocType): boolean {
  return Boolean(PRODUCERS[docType]);
}

/** Test-only: list of DocTypes the dispatcher currently routes. */
export const SUPPORTED_DOC_TYPES: ReadonlyArray<DocType> = Object.keys(
  PRODUCERS,
) as DocType[];
