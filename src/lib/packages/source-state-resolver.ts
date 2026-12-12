/**
 * Source-state resolver for the package-upgrade producer dispatcher
 * (EBATT-226 Sprint 3).
 *
 * Maps each supported DocType to a `sourceState` object derived from the
 * project's canonical `project_contexts` record. The resolver is the bridge
 * between the modal (which fetches one `ProjectContext` via
 * `GET /api/v1/projects/{id}`) and the per-DocType producers in
 * `producer-dispatch.ts` (which spread `sourceState` into the underlying
 * @react-pdf template).
 *
 * Per spec §2.4 + §11.2: not every DocType has a clean `sourceStateJson` on
 * its draft row — `doc_register` has no such column. The canonical state lives
 * in `project_contexts` (migration 0027) and includes ieee485_result_json,
 * h2_vent_result_json, room_dimensions_json, layout_artifacts_json,
 * selected_battery_json, hybrid_selected_design_json, etc. AI-deliverable
 * DocTypes (CONTAINER/LOGISTICS/SDS/SHIP/HAZMAT/CERT485/CERT50272) receive a
 * derived `aiContext` payload synthesised here from project metadata + the
 * draft row. EBATT-547 found that their templates do NOT tolerate that sparse
 * shape (a real render throws); INSTALL and MAINT now get full template props
 * — see `hasCompleteSourceStateForDocType`.
 *
 * The `default` branch THROWS — this mirrors the dispatcher's no-silent-fallback
 * contract (§2.2). Unsupported DocTypes are caller bugs, not silent placeholders.
 */
import type { DocType } from '@/lib/doc-register/types';
import type { ProjectContext, SelectedBattery } from '@/lib/project-context/types';
import type { ReportType, SharedReportMetadata } from '@/lib/reports/types';
import { mapChemistry } from '@/lib/deliverables/chemistry-helpers';
import {
  chemistryDisplayName,
  getInstallationContent,
  getMaintenanceContent,
  type InstallationContext,
} from '@/lib/deliverables/installation-content';
import type { PackageDraft } from './types';
import type { BatteryReviewState } from '@/lib/batteries/review-caveat';

/**
 * EBATT-547: DocTypes whose case below yields the COMPLETE props of its template, so
 * the producer renders from any project. Every other case is the sparse `aiContext`
 * shape (or a raw calculator result) that the templates dereference without guards —
 * they throw on a project without that data. Regenerate is offered only for these.
 */
const COMPLETE_SOURCE_STATE_DOC_TYPES: ReadonlySet<DocType> = new Set<DocType>([
  'INSTALL',
  'MAINT',
]);

/** True when `resolveSourceStateForDocType` yields renderable props for this DocType. */
export function hasCompleteSourceStateForDocType(docType: DocType): boolean {
  return COMPLETE_SOURCE_STATE_DOC_TYPES.has(docType);
}

/** Narrow read of the stored IEEE 485 result: only the two sizing numbers used here. */
function ieee485Sizing(result: unknown): { cellsInSeries: number; capacityAh: number } {
  const r = (result && typeof result === 'object' ? result : {}) as Record<string, unknown>;
  const num = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return { cellsInSeries: num(r.cellsInSeries), capacityAh: num(r.requiredCellCapacity) };
}

/** InstallationContext from the project record (mirrors buildInstallationContext for workflows; also reused by the chat tool generateInstallationDocs, EBATT-552). */
export function installationContextFor(ctx: ProjectContext): InstallationContext {
  const battery = ctx.selectedBattery as SelectedBattery | null;
  const snap = battery?.snapshot ?? null;
  const chemistry = mapChemistry(snap?.chemistry ?? ctx.chemistryPreference);
  const sizing = ieee485Sizing(ctx.ieee485Result);
  const room = ctx.roomDimensions;
  return {
    batteryModel: snap
      ? `${snap.manufacturer} ${snap.model}`.trim()
      : (battery?.batteryId ?? 'Selected Battery'),
    chemistry,
    chemistryName: chemistryDisplayName(chemistry),
    quantity: battery?.quantity ?? sizing.cellsInSeries,
    systemVoltage: ctx.systemVoltageV ?? 0,
    capacity: snap?.capacityAh ?? sizing.capacityAh,
    cellsInSeries: sizing.cellsInSeries,
    roomDimensions:
      room?.lengthM && room?.widthM
        ? { length: room.lengthM, width: room.widthM, height: room.heightM ?? 0 }
        : undefined,
    seismicZone: ctx.seismicZone ?? undefined,
  };
}

/** Full InstallationChecklist / MaintenanceSchedule props (metadata, projectSummary, content). */
function installOrMaintPropsFor(
  docType: 'INSTALL' | 'MAINT',
  ctx: ProjectContext,
  draft: Pick<PackageDraft, 'docNumber' | 'title'>,
  batteryReviewStatus: BatteryReviewState | null,
): Record<string, unknown> {
  const ic = installationContextFor(ctx);
  const reportType: ReportType =
    docType === 'INSTALL' ? 'installation_checklist' : 'maintenance_schedule';
  const metadata: SharedReportMetadata = {
    title: draft.title,
    reportType,
    generatedAt: new Date().toISOString(),
    projectName: ctx.name,
    reportId: draft.docNumber,
  };
  return {
    metadata,
    projectSummary: {
      batteryModel: ic.batteryModel,
      chemistry: ic.chemistryName,
      quantity: ic.quantity,
      systemVoltage: ic.systemVoltage,
      capacity: ic.capacity,
      ...(batteryReviewStatus ? { batteryReviewStatus } : {}),
    },
    content:
      docType === 'INSTALL'
        ? getInstallationContent(ic.chemistry, ic)
        : getMaintenanceContent(ic.chemistry),
    ...aiContextFor(ctx, draft),
  };
}

/**
 * Minimal `aiContext` envelope: project metadata + the draft's identity. It is
 * NOT enough for a non-crashing render on its own (EBATT-547: the templates
 * dereference their own props without guards) — only INSTALL/MAINT, which
 * also receive full template props, are listed as complete.
 */
function aiContextFor(
  ctx: ProjectContext,
  draft: Pick<PackageDraft, 'docNumber' | 'title'>,
): Record<string, unknown> {
  const battery = ctx.selectedBattery as SelectedBattery | null;
  return {
    aiContext: {
      projectName: ctx.name,
      projectId: ctx.id,
      chemistry: ctx.chemistryPreference ?? 'unknown',
      backupMinutes: ctx.backupTimeMinutes,
      voltage: ctx.systemVoltageV,
      batteryId: battery?.batteryId ?? null,
      draftDocNumber: draft.docNumber,
      draftTitle: draft.title,
    },
  };
}

/**
 * Build the producer `sourceState` for one upgradable draft.
 *
 * Reads from `projectContext` only — no D1 / R2 IO. Caller (the modal) fetches
 * the project once and reuses the result across the whole upgrade batch.
 *
 * Throws on unsupported DocType. Drafts of CHAT_TRANSCRIPT / QUOTE_RFQ /
 * QUOTE_RESPONSE / VENDOR_CLARIFICATION / EXPERT_ADVICE are out of scope for
 * the package-upgrade flow (spec §1.4) and should never reach this resolver.
 *
 * EBATT-547: the draft needs only `docNumber` and `title`, so Regenerate can pass a `DocumentsCardRow`.
 */
export function resolveSourceStateForDocType(
  docType: DocType,
  projectContext: ProjectContext,
  draft: Pick<PackageDraft, 'docNumber' | 'title'>,
  batteryReviewStatus: BatteryReviewState | null = null,
): unknown {
  const ctx = projectContext;
  switch (docType) {
    // -----------------------------------------------------------------------
    // Calculator-backed DocTypes — sourced from explicit ProjectContext fields
    // -----------------------------------------------------------------------

    /** IEEE 485 sizing report — reads `ieee485_result_json` (Stage 4). */
    case 'IEEE485':
      return ctx.ieee485Result ?? aiContextFor(ctx, draft);

    /** EN 50272-2 hydrogen venting — reads `h2_vent_result_json` (Stage 4b). */
    case 'H2VENT':
      return ctx.h2VentResult ?? aiContextFor(ctx, draft);

    /** Single-line diagram — derived from system topology + selected battery. */
    case 'SLD':
      return {
        systemVoltageV: ctx.systemVoltageV,
        selectedBattery: ctx.selectedBattery,
        ieee485Result: ctx.ieee485Result,
        ...aiContextFor(ctx, draft),
      };

    /** 2D floor plan — reads room dimensions + cabinet placements (Stage 9). */
    case 'FLOOR':
      return {
        roomDimensions: ctx.roomDimensions,
        cabinetPlacements: ctx.cabinetPlacements,
        layoutArtifacts: ctx.layoutArtifacts,
        ...aiContextFor(ctx, draft),
      };

    /** Hybrid simulation report — reads `hybrid_selected_design_json`. */
    case 'HYBRID':
      return ctx.hybridSelectedDesign ?? aiContextFor(ctx, draft);

    // -----------------------------------------------------------------------
    // Quotation / purchase
    // -----------------------------------------------------------------------

    /** Purchase order — reads `selected_quote_id` (Stage 8). */
    case 'PO':
      return {
        selectedQuoteId: ctx.selectedQuoteId,
        ...aiContextFor(ctx, draft),
      };

    // -----------------------------------------------------------------------
    // Installation checklist / maintenance schedule — full template props
    // (EBATT-547: the sparse aiContext crashed both templates on render).
    // -----------------------------------------------------------------------

    case 'INSTALL':
    case 'MAINT':
      return installOrMaintPropsFor(docType, ctx, draft, batteryReviewStatus);

    // -----------------------------------------------------------------------
    // AI-deliverable DocTypes — synthesised aiContext only. NOTE (EBATT-547):
    // these templates do NOT accept the sparse shape; a render throws. They
    // are excluded from COMPLETE_SOURCE_STATE_DOC_TYPES for that reason.
    // -----------------------------------------------------------------------

    case 'CONTAINER':
    case 'LOGISTICS':
    case 'CERT485':
    case 'CERT50272':
      return aiContextFor(ctx, draft);

    /** Safety Data Sheet — keyed by battery chemistry/model. */
    case 'SDS':
      return {
        battery: {
          chemistry: ctx.chemistryPreference ?? 'VRLA',
          model: ctx.selectedBattery?.batteryId ?? draft.title,
        },
        ...aiContextFor(ctx, draft),
      };

    /** Shipping declaration — battery + project metadata. */
    case 'SHIP':
      return {
        battery: {
          chemistry: ctx.chemistryPreference ?? 'VRLA',
          model: ctx.selectedBattery?.batteryId ?? draft.title,
        },
        ...aiContextFor(ctx, draft),
      };

    /** Hazmat declaration — same minimal shape as SHIP. */
    case 'HAZMAT':
      return {
        battery: {
          chemistry: ctx.chemistryPreference ?? 'VRLA',
          model: ctx.selectedBattery?.batteryId ?? draft.title,
        },
        ...aiContextFor(ctx, draft),
      };

    /**
     * EBATT-226 Sprint 5 — 3D floor-plan snapshot. Reads room dimensions +
     * cabinet count from project_contexts. Snapshot PNG is supplied by the
     * room-layout client when present; absent here (snapshot lives client-side).
     */
    case 'FLOOR3D':
      return {
        data: {
          roomLengthM: ctx.roomDimensions?.lengthM ?? undefined,
          roomWidthM: ctx.roomDimensions?.widthM ?? undefined,
          roomHeightM: ctx.roomDimensions?.heightM ?? undefined,
          cabinetCount: ctx.cabinetPlacements?.length ?? 0,
        },
      };

    /**
     * EBATT-226 Sprint 5 — 2D side elevation. Derives rack height + cells in
     * series from `ieee485Result` (typed `unknown` on ProjectContext, narrowed
     * with a single optional cast since the upstream result shape is documented
     * in IEEE485PDFReport). Empty cases render as "—" placeholders.
     */
    case 'ELEVATION_2D': {
      const ieee = ctx.ieee485Result as { cellsInSeries?: number } | null;
      return {
        data: {
          rackHeightM: ctx.roomDimensions?.heightM ?? undefined,
          cellsInSeries: ieee?.cellsInSeries,
        },
      };
    }

    default:
      throw new Error(
        `resolveSourceStateForDocType: unsupported docType ${docType}`,
      );
  }
}
