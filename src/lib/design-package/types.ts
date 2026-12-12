/**
 * TypeScript types for Design Document Packages (EBATT-061).
 * Mirrors D1 schema from migration 0023.
 */

import type { DocType } from '@/lib/doc-register/types';
import type { VendorMatchSummary } from '@/lib/vendor-listings/types';

/** Design package types. */
export type DesignPackageType =
  | 'TECHNICAL_DOCS'
  | 'PRICE_ESTIMATE'
  | 'WORKFLOW_OUTPUT'
  | 'CUSTOM';

/** Design package status state machine: PENDING → GENERATING → COMPLETE/FAILED. */
export type DesignPackageStatus =
  | 'PENDING'
  | 'GENERATING'
  | 'COMPLETE'
  | 'FAILED'
  | 'PARTIAL_RETRY';

/** Terminal statuses that cannot be transitioned from. */
export const TERMINAL_STATUSES: ReadonlySet<DesignPackageStatus> = new Set([
  'COMPLETE',
  'FAILED',
]);

/** Raw D1 row from design_packages table. */
export interface DesignPackageRow {
  id: string;
  project_id: string;
  workflow_id: string | null;
  purchase_id: number | null;
  package_type: string;
  status: string;
  doc_count_expected: number;
  doc_count_generated: number;
  created_by: string;
  created_at: number;
  completed_at: number | null;
  updated_at: number;
  error_message: string | null;
}

/** Raw D1 row from design_package_items table. */
export interface DesignPackageItemRow {
  id: string;
  package_id: string;
  doc_id: string;
  doc_type: string;
  generation_status: string;
  idempotency_key: string;
  created_at: number;
}

/** Raw D1 row from project_knowledge table. */
export interface ProjectKnowledgeRow {
  id: string;
  project_id: string;
  key: string;
  scope: string;
  value_text: string;
  value_num: number | null;
  unit: string | null;
  source: string;
  source_doc_id: string | null;
  rev_number: number;
  captured_at: number;
}

/** Mapped design package for API responses. */
export interface DesignPackage {
  id: string;
  projectId: string;
  workflowId: string | null;
  purchaseId: number | null;
  packageType: DesignPackageType;
  status: DesignPackageStatus;
  docCountExpected: number;
  docCountGenerated: number;
  createdBy: string;
  createdAt: number;
  completedAt: number | null;
  errorMessage: string | null;
}

/** Input for registering a generated document into the project register. */
export interface RegisterDocumentInput {
  tenantId: string;
  projectId: string;
  packageId: string;
  docType: DocType;
  title: string;
  filename: string;
  fileType: string;
  pdfBlob: ArrayBuffer;
  createdBy: string;
  /** Structured outputs extracted from the document for project knowledge. */
  knowledgePayload?: Record<string, unknown>;
  /** Deterministic idempotency key to prevent duplicates on retry. */
  idempotencyKey: string;
}

/** Result of auto-filing a document. */
export interface RegisterDocumentResult {
  success: boolean;
  docId?: string;
  versionId?: string;
  sha256?: string;
  r2Key?: string;
  error?: string;
}

/** Input for creating a design package. */
export interface CreateDesignPackageInput {
  projectId: string;
  workflowId?: string;
  purchaseId?: number;
  packageType: DesignPackageType;
  docCountExpected: number;
  createdBy: string;
}

/** Project context summary for AI system prompt injection (Sprint 3). */
export interface ProjectContextSummary {
  projectId: string;
  projectName: string;
  projectType: string | null;
  phase: string;
  keyParameters: Record<string, unknown>;
  documentSummary: {
    total: number;
    byType: Record<string, number>;
    byStatus: Record<string, number>;
  };
  packages: Array<{
    id: string;
    type: DesignPackageType;
    status: DesignPackageStatus;
    docCount: number;
  }>;
  knowledge: Array<{
    key: string;
    scope: string;
    valueText: string;
    valueNum: number | null;
    unit: string | null;
    source: string;
    revNumber: number;
    capturedAt: number;
  }>;
  /** EBATT-225 Sprint 5: latest EXPERT_ADVICE summaries for AI deference. Empty array when none. */
  expertAdvice: Array<{
    docRegisterId: string;
    docNumber: string;
    answeredAt: number;
    /** Truncated to ~200 tokens (~800 chars) of cleartext markdown reply. */
    summaryText: string;
  }>;
  /** EBATT-230: top-3 vendor listings matching project country. Empty/absent if no matches or fetch failed. */
  localVendorMatches?: VendorMatchSummary[];
  /** EBATT-230: per-country compliance text (operator-curated, NOT legally vetted). */
  regionalCompliance?: string | null;
}
