/**
 * TypeScript types for Project Vault & Packages (EBATT-029C).
 * Package assembly, manifest generation, and download support.
 */
import type { DocType } from '@/lib/doc-register/types';
import type { TransmittalCoverInput } from '@/lib/packages/transmittal';

/** Package types supported by the download API. */
export type PackageType =
  | 'SINGLE_DOC'
  | 'CATEGORY_BUNDLE'
  | 'CUSTOM_SELECTION'
  | 'FULL_PROJECT';

/**
 * Folder mapping for document types in ZIP packages.
 * Includes legacy 13-item enum and new 15-item enum (EBATT-214 Sprint 2)
 * during the Sprint 5/6 rewiring window.
 */
export const DOC_TYPE_FOLDERS: Record<DocType, string> = {
  // legacy 13-item enum
  CALCULATION: '01-Calculations',
  SPECIFICATION: '02-Specifications',
  RFQ: '03-RFQs',
  QUOTATION: '04-Quotations',
  EVALUATION: '05-Evaluations',
  TEST_CERTIFICATE: '06-Test-Certificates',
  COMPLIANCE: '07-Compliance',
  DRAWING: '08-Drawings',
  DATASHEET: '09-Datasheets',
  INSTALLATION: '10-Installation',
  MAINTENANCE: '11-Maintenance',
  SHIPPING: '12-Shipping',
  OTHER: '13-Other',
  // new 15-item PRD enum (EBATT-214 Sprint 2 — migration 0030)
  IEEE485: '01-Calculations',
  H2VENT: '01-Calculations',
  HYBRID: '01-Calculations',
  FLOOR: '08-Drawings',
  SLD: '08-Drawings',
  CERT485: '07-Compliance',
  CERT50272: '07-Compliance',
  INSTALL: '10-Installation',
  MAINT: '11-Maintenance',
  CONTAINER: '12-Shipping',
  LOGISTICS: '12-Shipping',
  PO: '04-Quotations',
  SDS: '13-Other',
  SHIP: '12-Shipping',
  HAZMAT: '13-Other',
  // EBATT-224 Sprint 1 — quote/clarification artefacts as documents.
  QUOTE_RFQ: '03-RFQs',
  QUOTE_RESPONSE: '04-Quotations',
  VENDOR_CLARIFICATION: '13-Other',
  // EBATT-225 — sealed expert advice ships under its own folder.
  EXPERT_ADVICE: '14-Expert-Advice',
  // EBATT-226 Sprint 5 — 3D snapshot + 2D side elevation share the Drawings folder.
  FLOOR3D: '08-Drawings',
  ELEVATION_2D: '08-Drawings',
  // EBATT-221: AI chat transcript export.
  CHAT_TRANSCRIPT: '13-Other',
  // EBATT-324 (P13) — UX-workflow deliverables. Folder placement follows the
  // existing taxonomy: calculations/reports → Calculations, schedule →
  // Specifications, linking diagram → Drawings.
  DCSC_REPORT: '01-Calculations',
  TECH_SCHEDULE: '02-Specifications',
  VENDOR_CALC_IEEE485: '01-Calculations',
  VENDOR_CALC_H2: '01-Calculations',
  LINKING_DIAGRAM: '08-Drawings',
  // EBATT-539 (P03, D3) — customer requirement documents file next to
  // SPECIFICATION (promoted to DOC_TYPES_V2; its key stays above) and TECH_SCHEDULE.
  CUSTOMER_REQUIREMENTS: '02-Specifications',
  // EBATT-547 (P15, D6) — the assembled project package gets its own folder.
  PROJECT_PACKAGE: '15-Project-Package',
  // EBATT-874 — the buyer-authorised Letter of Intent files with procurement documents.
  LETTER_OF_INTENT: '04-Quotations',
} as const;

/** File entry in the package manifest. */
export interface ManifestFileEntry {
  docNumber: string;
  title: string;
  docType: DocType;
  filename: string;
  sha256: string;
  fileSizeBytes: number;
  revNumber: number;
  folder: string;
  zipPath: string;
}

/** Register CSV entry in the manifest. */
export interface ManifestRegisterEntry {
  name: string;
  zipPath: string;
}

/** Package manifest included as manifest.json in ZIP. */
export interface PackageManifest {
  projectId: string;
  packageType: PackageType;
  generatedAt: string;
  documentCount: number;
  totalSizeBytes: number;
  files: ManifestFileEntry[];
  registers: ManifestRegisterEntry[];
  /** Event chain verification result (closeout packages only). */
  eventChainValid?: boolean;
  /** Latest event hash at time of package generation. */
  latestEventHash?: string | null;
}

/** Result row from doc_register + doc_versions JOIN query. */
export interface DocFileRow {
  id: string;
  project_id: string;
  doc_number: string;
  title: string;
  doc_type: string;
  originator: string;
  current_rev: number;
  current_status: string;
  sha256: string;
  r2_key: string;
  file_size_bytes: number;
  filename: string;
  file_type: string;
  rev_number: number;
}

/** Package job status for async assembly tracking. */
export type PackageJobStatus = 'PENDING' | 'PROCESSING' | 'COMPLETE' | 'FAILED';

/** Raw D1 row for package_jobs table. */
export interface PackageJobRow {
  id: string;
  project_id: string;
  package_type: string;
  status: string;
  total_files: number;
  processed_files: number;
  r2_key: string | null;
  error_message: string | null;
  created_by: string;
  created_at: number;
  completed_at: number | null;
}

/** Mapped package job for API responses. */
export interface PackageJob {
  id: string;
  projectId: string;
  packageType: PackageType;
  status: PackageJobStatus;
  totalFiles: number;
  processedFiles: number;
  r2Key: string | null;
  errorMessage: string | null;
  createdBy: string;
  createdAt: number;
  completedAt: number | null;
}

/** Mapped document file entry with typed fields. */
export interface DocFile {
  id: string;
  projectId: string;
  docNumber: string;
  title: string;
  docType: DocType;
  currentRev: number;
  currentStatus: string;
  sha256: string;
  r2Key: string;
  fileSizeBytes: number;
  filename: string;
  fileType: string;
  revNumber: number;
}

// ---------------------------------------------------------------------------
// EBATT-215 — Package upgrade + regeneration types (Spec §4.1-4.3)
// ---------------------------------------------------------------------------
import type { DocStatus } from '@/lib/doc-register/types';

/** One draft slated for Pro upgrade. pdfBase64 is the client-rendered Pro PDF. */
export interface PackageUpgradeItem {
  docRegisterId: string;
  pdfBase64: string;
}

/** Request body for POST /api/v1/packages/upgrade. */
export interface PackageUpgradeRequest {
  projectId: string;
  items: PackageUpgradeItem[];
}

/** One upgraded Pro revision returned from the upgrade endpoint. */
export interface PackageUpgradeResultItem {
  docRegisterId: string;
  versionId: string;
  revisionLetter: string;
  docNumber: string;
  sha256: string;
}

/** Response body for POST /api/v1/packages/upgrade (201). */
export interface PackageUpgradeResult {
  purchaseId: number;
  creditsDeducted: number;
  items: PackageUpgradeResultItem[];
  /** null when the ZIP could not be stored or its token minted after the commit (#1870). */
  zipDownloadUrl: string | null;
  /** null together with zipDownloadUrl. */
  zipDownloadToken: string | null;
  regenerationExpiresAt: string;
  transmittalInput: TransmittalCoverInput;
}

/** Request body for POST /api/v1/doc-register/[id]/regenerate. */
export interface RegenerationRequest {
  docRegisterId: string;
  pdfBase64: string;
}

/** Response body for POST /api/v1/doc-register/[id]/regenerate. */
export interface RegenerationResult {
  docRegisterId: string;
  versionId: string;
  revisionLetter: string;
  creditsDeducted: 0;
  daysRemaining: number;
}

/** Upgradable draft projection returned by getUpgradablePackageItems. */
export interface PackageDraft {
  docRegisterId: string;
  docNumber: string;
  docType: DocType;
  title: string;
  currentStatus: Extract<DocStatus, 'S0' | 'S1'>;
  revisionLetter: string;
  updatedAt: number;
}

// ---------------------------------------------------------------------------
// EBATT-338 — Document-set checkout (credits-only) result types (Spec §4.3)
// ---------------------------------------------------------------------------

/** Result of atomicDeductForDocumentSet — the atomic credit-deduct + purchase insert. */
export interface DocumentSetDeductResult {
  purchaseId: number;
  creditsDeducted: number;
}

/** Response body for POST /api/v1/packages/document-set (201) — Sprint 2 route. */
export interface DocumentSetCheckoutResult {
  purchaseId: number;
  creditsDeducted: number;
  documentCount: number;
  zipDownloadUrl: string;
}
