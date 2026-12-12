/**
 * EBATT-337 Sprint 1 — Package Builder deliverable checklist model.
 *
 * The ordered E6 (Package) deliverable catalog plus a pure function mapping a
 * project's `doc_register` card rows to per-slot states. Isomorphic by design:
 * the Sprint-2 `PackageBuilderPanel` client component imports it, so this module
 * MUST NOT declare `import 'server-only'`. Zero side effects, zero I/O.
 *
 * v1 limitation (spec §1.3.1): `doc_register` has no vendor/manufacturer column,
 * so vendor slots render as type-level aggregates, not per-vendor rows. Vendor
 * attribution arrives with P17/P18 downstream; the row model is shaped so a
 * `vendorId` grouping key can be added later without reshaping the rows.
 */
import type { DocTypeV2 } from '@/lib/doc-register/types';
import type { DocumentsCardRow } from '@/lib/doc-register/queries';

/**
 * How a slot is normally produced — drives the primary action + absent-state. `compile` slots
 * carry no action since EBATT-551 (PRD D4) withdrew the compile deep link: no checklist action
 * produces them, so the row offers Upload and N/A, and the Assemble dialog lists them as missing.
 */
export type SlotKind = 'generate' | 'compile' | 'vendor' | 'placeholder';

/**
 * Row state (spec §5.1). `vendor-pending` = an upload-only vendor slot with no
 * doc filed yet; `na` = user-dismissed or a placeholder slot.
 */
export type ChecklistState =
  | 'generated'
  | 'uploaded'
  | 'vendor-pending'
  | 'missing'
  | 'na';

export interface ChecklistSlot {
  /** Stable key — dismissal + test hooks reference this. */
  key: string;
  label: string;
  /** DocTypes that satisfy this slot (a doc of ANY listed type marks it filled). */
  docTypes: readonly DocTypeV2[];
  kind: SlotKind;
  /** Owning-tool action for generate slots (absent for compile, vendor and placeholder slots). */
  action?: { label: string; href: (projectId: string) => string };
}

export interface ChecklistRow {
  slot: ChecklistSlot;
  state: ChecklistState;
  /** The filed documents matching this slot (newest first), for row expansion. */
  docs: DocumentsCardRow[];
}

/** `?projectId=` activation convention (matches phase-model.ts primary actions). */
function toolHref(path: string): (projectId: string) => string {
  return (projectId: string): string =>
    `${path}?projectId=${encodeURIComponent(projectId)}`;
}

/**
 * Ordered E6 deliverable catalog (spec §5.1 table). Each `docTypes` entry is a
 * verified `DocTypeV2`; each `action.href` targets a route dir verified present.
 * Compile, vendor and placeholder slots carry no action (compile since EBATT-551).
 */
export const PACKAGE_CHECKLIST: readonly ChecklistSlot[] = [
  {
    key: 'ieee485',
    label: 'IEEE 485 Battery Sizing (eBatt)',
    docTypes: ['IEEE485'],
    kind: 'generate',
    action: {
      label: 'Open sizing calculator',
      href: toolHref('/tools/ieee-485-battery-sizing'),
    },
  },
  {
    key: 'vendor_calc_ieee485',
    label: 'Vendor IEEE 485 Calculation',
    docTypes: ['VENDOR_CALC_IEEE485'],
    kind: 'vendor',
  },
  {
    key: 'h2vent',
    label: 'H₂ Venting (EN 50272-2)',
    docTypes: ['H2VENT'],
    kind: 'generate',
    action: {
      label: 'Open H₂ venting calculator',
      href: toolHref('/tools/hydrogen-venting-calculator'),
    },
  },
  {
    key: 'vendor_calc_h2',
    label: 'Vendor H₂ Venting Calculation',
    docTypes: ['VENDOR_CALC_H2'],
    kind: 'vendor',
  },
  {
    key: 'dcsc_report',
    label: 'DC System Configuration Report',
    docTypes: ['DCSC_REPORT'],
    kind: 'generate',
    action: {
      label: 'Open DC system configurator',
      href: toolHref('/tools/dc-system-configurator'),
    },
  },
  {
    key: 'floor_elevation',
    label: 'Floor Plan + 2D Elevation',
    docTypes: ['FLOOR', 'ELEVATION_2D'],
    kind: 'generate',
    action: { label: 'Open design studio', href: toolHref('/design-studio') },
  },
  // EBATT-758 (DL-7, OD-2): not issued while no 3D snapshot is captured — planned, always N/A.
  {
    key: 'floor3d',
    label: '3D Floor Plan (planned)',
    docTypes: ['FLOOR3D'],
    kind: 'placeholder',
  },
  {
    key: 'sld',
    label: 'Single-Line Diagram',
    docTypes: ['SLD'],
    kind: 'generate',
    action: { label: 'Open design studio', href: toolHref('/design-studio') },
  },
  {
    key: 'quote_response',
    label: 'Quote Responses',
    docTypes: ['QUOTE_RESPONSE'],
    kind: 'vendor',
  },
  {
    key: 'tech_schedule',
    label: 'Technical Schedules',
    docTypes: ['TECH_SCHEDULE'],
    kind: 'vendor',
  },
  {
    key: 'install_maint',
    label: 'Installation + Maintenance',
    docTypes: ['INSTALL', 'MAINT'],
    kind: 'compile',
  },
  {
    key: 'sds',
    label: 'Safety Data Sheet',
    docTypes: ['SDS'],
    kind: 'compile',
  },
  {
    key: 'certs',
    // EBATT-424 §3.8: this ONE slot aggregates two doc types whose genres now
    // differ — CERT485 is the IEEE 485 Calculation Record, CERT50272 is still
    // the EN 50272-2 Compliance Certificate (§4.1: a separate product, on which
    // the owner has not ruled). The heading therefore names BOTH genres rather
    // than filing the calculation record under a compliance-certificate
    // heading. Do not collapse it back to one genre in either direction. The
    // `certs` key and both docTypes are persisted identifiers — unchanged (§4.2).
    label: 'Calculation Record & Compliance Certificates',
    docTypes: ['CERT485', 'CERT50272'],
    kind: 'compile',
  },
  {
    key: 'linking_diagram',
    label: 'Linking Diagram (planned)',
    docTypes: ['LINKING_DIAGRAM'],
    kind: 'placeholder',
  },
];

/**
 * Pure. Maps each slot to a row state over the project's documents.
 * - `dismissed` (slot keys) → `na`.
 * - `placeholder` slot → always `na`.
 * - any matching doc with originator 'SYSTEM' → `generated`; else `uploaded`.
 *   (generated wins if both exist for a slot.)
 * - no matching doc: `vendor` slot → `vendor-pending`; else → `missing`.
 */
export function computePackageChecklist(
  documents: DocumentsCardRow[],
  dismissed: ReadonlySet<string>,
): ChecklistRow[] {
  return PACKAGE_CHECKLIST.map((slot) => {
    if (slot.kind === 'placeholder' || dismissed.has(slot.key)) {
      return { slot, state: 'na', docs: [] };
    }
    const typeSet = new Set<string>(slot.docTypes);
    const docs = documents
      .filter((d) => typeSet.has(d.docType))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    let state: ChecklistState;
    if (docs.length === 0) {
      state = slot.kind === 'vendor' ? 'vendor-pending' : 'missing';
    } else {
      state = docs.some((d) => d.originator === 'SYSTEM')
        ? 'generated'
        : 'uploaded';
    }
    return { slot, state, docs };
  });
}
