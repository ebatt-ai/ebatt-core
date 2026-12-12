/**
 * TypeScript types for Document Register & Lifecycle Management (EBATT-029A).
 * Mirrors D1 schema from migration 0019 + 0029 (EBATT-214 Sprint 1).
 * ISO 19650-aligned status lifecycle: S0 Draft → S5 Archived.
 *
 * Migration 0029 (EBATT-214 Sprint 1) adds `tenant_id` to all three tables
 * and renames `created_by` → `user_id` on `doc_register` and `doc_versions`
 * (per owner decision 2026-04-21, spec §11 item 3 Option B).
 *
 * Level-2 rename boundary (spec §9): row types and mapped-entry types use
 * the new `user_id` / `userId` names. The 2 `queries.ts` insert-parameter
 * interfaces (`CreateDocParams`, `CreateVersionParams`) keep the old
 * `createdBy` parameter name during the deprecation window so dormant API
 * routes (`POST /api/v1/doc-register`, `…/upload`, `…/versions`) compile
 * without churn. Level-3 rename of those public-API params is tracked as
 * follow-up cleanup. Downstream consumers reading `.createdBy` on entries
 * must migrate to `.userId` by end-of-Spec-6.
 */
import { CALCULATION_RECORD_LABEL } from '@/lib/reports/calculation-record-naming';

/** Document status codes (ISO 19650-aligned). */
export type DocStatus = 'S0' | 'S1' | 'S2' | 'S3' | 'S4' | 'S5';

/** Human-readable labels for each status. */
export const DOC_STATUS_LABELS: Record<DocStatus, string> = {
  S0: 'Draft',
  S1: 'Issued for Review',
  S2: 'Issued for Approval',
  S3: 'Issued for Construction',
  S4: 'As-Built',
  S5: 'Archived',
} as const;

/** Whether a status is immutable (no new revisions allowed). */
export const STATUS_IMMUTABLE: Record<DocStatus, boolean> = {
  S0: false,
  S1: false,
  S2: false,
  S3: true,
  S4: true,
  S5: true,
} as const;

/** Valid status transitions. S1↔S2 bidirectional; S3+ immutable. */
export const VALID_TRANSITIONS: Record<DocStatus, readonly DocStatus[]> = {
  S0: ['S1'],
  S1: ['S0', 'S2'],
  S2: ['S1', 'S3'],
  S3: ['S4'],
  S4: ['S5'],
  S5: [],
} as const;

/** Change reason categories for revision tracking. */
export type ChangeReasonCategory =
  | 'DESIGN_CHANGE'
  | 'REVIEWER_COMMENT'
  | 'SUPPLIER_CLARIFICATION'
  | 'ERROR_CORRECTION'
  | 'SCOPE_CHANGE'
  | 'REGULATORY_UPDATE';

/**
 * Document type classification.
 *
 * EBATT-214 Sprint 2 introduces the new 15-item PRD enum (DOC_TYPES_V2 below)
 * via migration 0030 CHECK replacement. The TS `DocType` is temporarily a
 * UNION of the old 13-item enum and the new 15-item enum to avoid cascading
 * churn across ~20 existing callsites in Sprint 2. The new enum values are
 * the only ones accepted by the updated DB CHECK constraint post-migration;
 * legacy values remain in this TS type solely to keep dormant callers
 * compiling during the Sprint 5/6 rewiring window. A future spec will remove
 * the legacy half once all callers migrate.
 */
export const DOC_TYPES_V2 = [
  'IEEE485', 'H2VENT', 'HYBRID', 'FLOOR', 'SLD',
  'CERT485', 'CERT50272', 'INSTALL', 'MAINT',
  'CONTAINER', 'LOGISTICS', 'PO', 'SDS', 'SHIP', 'HAZMAT',
  // EBATT-224 Sprint 1 — quote/clarification artefacts as documents.
  'QUOTE_RFQ', 'QUOTE_RESPONSE', 'VENDOR_CLARIFICATION',
  // EBATT-225 — sealed PDF carrying a licensed consultant's reply to an
  // expert request. Prod doc_register CHECK already accepts this value
  // (see EBATT-225 spec §6 amendment / 2026-05-04 ebatt-users-v3 swap).
  'EXPERT_ADVICE',
  // EBATT-226 Sprint 5 — 3D floor-plan snapshot + 2D side elevation. Spec
  // §6.1 attributed these to EBATT-223 migration 0036, but EBATT-223 has
  // not shipped; they're added here so the producer dispatcher's Pro-aware
  // FLOOR3D/ELEVATION_2D entries (spec §2.2) compile against a typed key.
  'FLOOR3D',
  'ELEVATION_2D',
  'CHAT_TRANSCRIPT', // EBATT-221: AI chat transcript export.
  // EBATT-324 (P13) — UX-workflow deliverables. Upload-only (no PDF producer in
  // this spec); DCSC_REPORT gains a producer in P07, the rest stay upload-only.
  'DCSC_REPORT',
  'TECH_SCHEDULE',
  'VENDOR_CALC_IEEE485',
  'VENDOR_CALC_H2',
  'LINKING_DIAGRAM',
  // EBATT-539 (P03, PRD decision D3) — E1 Requirements documents. SPECIFICATION
  // is promoted from LegacyDocType; an Assistant upload made from a project is
  // filed as SPECIFICATION. CUSTOMER_REQUIREMENTS is filed by hand.
  'SPECIFICATION',
  'CUSTOMER_REQUIREMENTS',
  // EBATT-547 (P15, PRD D6) — the assembled project package: every filed PDF behind
  // a cover sheet, filed under E6 by POST /api/v1/projects/[id]/package.
  'PROJECT_PACKAGE',
  // EBATT-874 — the buyer-authorised Letter of Intent. Upload-only in this spec: the
  // canonical text + SHA-256 in `quote_letters` remain the record (ADR-057 C1).
  'LETTER_OF_INTENT',
] as const;

export type DocTypeV2 = (typeof DOC_TYPES_V2)[number];

export const DOC_TYPE_V2_LABELS: Record<DocTypeV2, string> = {
  IEEE485: 'IEEE 485 Battery Sizing',
  H2VENT: 'EN 50272-2 Hydrogen Venting',
  HYBRID: 'Hybrid System Simulation',
  FLOOR: 'Floor Plan',
  SLD: 'Single-Line Diagram',
  // EBATT-424 §2.2/§4.2: the KEY stays `CERT485` (a persisted DocType identifier);
  // only the display label moves to the calculation-record genre. `CERT50272` is
  // the EN 50272-2 product and is excluded by §4.1 — do not sweep it in.
  CERT485: CALCULATION_RECORD_LABEL,
  CERT50272: 'EN 50272-2 Compliance Certificate',
  INSTALL: 'Installation Checklist',
  MAINT: 'Maintenance Schedule',
  CONTAINER: 'Container Loading Plan',
  LOGISTICS: 'Logistics Assessment',
  PO: 'Purchase Order',
  SDS: 'Safety Data Sheet',
  SHIP: 'Shipping Documents',
  HAZMAT: 'Hazmat Documentation',
  QUOTE_RFQ: 'Request for Quotation',
  QUOTE_RESPONSE: 'Quote Response',
  VENDOR_CLARIFICATION: 'Vendor Clarification',
  EXPERT_ADVICE: 'Expert Advice',
  FLOOR3D: '3D Floor Plan Snapshot',
  ELEVATION_2D: '2D Side Elevation',
  CHAT_TRANSCRIPT: 'AI Chat Transcript',
  DCSC_REPORT: 'DC System Configuration Report',
  TECH_SCHEDULE: 'Technical Schedule',
  VENDOR_CALC_IEEE485: 'Vendor IEEE 485 Calculation',
  VENDOR_CALC_H2: 'Vendor H₂ Venting Calculation',
  LINKING_DIAGRAM: 'Linking Diagram',
  SPECIFICATION: 'Specification',
  CUSTOMER_REQUIREMENTS: 'Customer Requirements',
  PROJECT_PACKAGE: 'Project Package',
  LETTER_OF_INTENT: 'Letter of Intent',
};

/** @deprecated Legacy enum (12 values; SPECIFICATION moved to DOC_TYPES_V2 in EBATT-539). New code must use DocTypeV2 values. */
export type LegacyDocType =
  | 'CALCULATION'
  | 'RFQ'
  | 'QUOTATION'
  | 'EVALUATION'
  | 'TEST_CERTIFICATE'
  | 'COMPLIANCE'
  | 'DRAWING'
  | 'DATASHEET'
  | 'INSTALLATION'
  | 'MAINTENANCE'
  | 'SHIPPING'
  | 'OTHER';

export type DocType = DocTypeV2 | LegacyDocType;

/** Document originator. */
export type DocOriginator = 'USER' | 'SUPPLIER' | 'STAFF' | 'SYSTEM';

/** Event types for the revision event ledger. */
export type EventType =
  | 'DOC_CREATED'
  | 'VERSION_CREATED'
  | 'STATUS_CHANGED'
  | 'DOC_APPROVED'
  | 'DOC_SUPERSEDED'
  | 'TRANSMITTAL_DISPATCHED'
  | 'TRANSMITTAL_DISPATCH_FAILED'
  | 'TRANSMITTAL_ACKED';

/** Raw D1 row from doc_register table. */
export interface DocRegisterRow {
  id: string;
  tenant_id: string;
  project_id: string;
  doc_number: string;
  title: string;
  doc_type: string;
  originator: string;
  current_rev: number;
  current_status: string;
  user_id: string;
  created_at: number;
  updated_at: number;
}

/** Raw D1 row from doc_versions table. */
export interface DocVersionRow {
  id: string;
  tenant_id: string;
  doc_id: string;
  rev_number: number;
  status: string;
  sha256: string;
  r2_key: string;
  file_size_bytes: number;
  filename: string;
  file_type: string;
  change_reason: string | null;
  change_category: string | null;
  is_pro: number;
  sealed_externally: number;
  user_id: string;
  approved_by: string | null;
  approved_at: number | null;
  upload_id: string | null;
  created_at: number;
}

/** Raw D1 row from revision_events table. */
export interface RevisionEventRow {
  id: string;
  tenant_id: string;
  project_id: string;
  doc_id: string | null;
  version_id: string | null;
  event_type: string;
  payload: string;
  actor_id: string;
  event_hash: string;
  prev_event_hash: string | null;
  created_at: number;
}

/** Mapped document register entry with typed fields. */
export interface DocRegisterEntry {
  id: string;
  tenantId: string;
  projectId: string;
  docNumber: string;
  title: string;
  docType: DocType;
  originator: DocOriginator;
  currentRev: number;
  currentStatus: DocStatus;
  userId: string;
  createdAt: number;
  updatedAt: number;
}

/** Mapped document version with typed fields. */
export interface DocVersion {
  id: string;
  tenantId: string;
  docId: string;
  revNumber: number;
  status: DocStatus;
  sha256: string;
  r2Key: string;
  fileSizeBytes: number;
  filename: string;
  fileType: string;
  changeReason: string | null;
  changeCategory: ChangeReasonCategory | null;
  isPro: number;
  sealedExternally: number;
  userId: string;
  approvedBy: string | null;
  approvedAt: number | null;
  uploadId: string | null;
  createdAt: number;
}

/** Result of a status transition attempt. */
export interface TransitionResult {
  success: boolean;
  error?: string;
}

/** Result of a version creation attempt. */
export interface CreateVersionResult {
  success: boolean;
  version?: DocVersion;
  error?: string;
}
