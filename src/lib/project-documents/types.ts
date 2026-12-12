/**
 * TypeScript types for project document uploads (EBATT-052).
 * Mirrors D1 schema from migration 0015.
 */

/** Valid file types for upload. */
export type ProjectFileType = 'pdf' | 'docx' | 'png' | 'jpg' | 'jpeg' | 'webp' | 'csv';

/** Upload processing status. */
export type UploadStatus = 'pending' | 'extracting' | 'review' | 'confirmed' | 'rejected' | 'error';

/** Detected project type for domain-specific extraction. */
export type ProjectType = 'substation' | 'data_center' | 'telecom_ups' | 'renewable' | 'general';

/** Raw D1 row from project_document_uploads table. */
export interface ProjectDocumentRow {
  id: string;
  user_id: string;
  workflow_id: string | null;
  filename: string;
  file_type: string;
  r2_key: string;
  file_size_bytes: number;
  status: string;
  project_type: string | null;
  extracted_params: string | null;
  extraction_confidence: number | null;
  created_at: number;
  updated_at: number;
  /** EBATT-539 (0076): the project the upload is filed to; NULL when unfiled. Optional so row literals in tests still compile. */
  project_id?: string | null;
}

/** Mapped document record with parsed JSON fields. */
export interface ProjectDocument {
  id: string;
  userId: string;
  workflowId: string | null;
  filename: string;
  fileType: ProjectFileType;
  r2Key: string;
  fileSizeBytes: number;
  status: UploadStatus;
  projectType: ProjectType | null;
  extractedParams: Record<string, unknown> | null;
  extractionConfidence: number | null;
  createdAt: number;
  updatedAt: number;
  /** EBATT-539: set by mapRow; null when the upload is not filed. */
  projectId?: string | null;
}

/** Individual load item extracted from project documents. */
export interface ExtractedLoad {
  name: string;
  type: 'continuous' | 'non_continuous' | 'momentary';
  ratingAmps?: number;
  ratingWatts?: number;
  durationMinutes?: number;
}

/** Result returned by the extraction engine. */
export interface ExtractionResult {
  projectType: ProjectType;
  confidence: number;
  params: Record<string, unknown>;
  gaps: string[];
  warnings: string[];
}

/** MIME types accepted for upload. */
export const ACCEPTED_MIME_TYPES: Record<string, ProjectFileType> = {
  'application/pdf': 'pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'text/csv': 'csv',
} as const;

/** Max file sizes by category. */
export const MAX_FILE_SIZES: Record<string, number> = {
  pdf: 20 * 1024 * 1024,    // 20MB
  docx: 10 * 1024 * 1024,   // 10MB
  image: 10 * 1024 * 1024,  // 10MB
  csv: 2 * 1024 * 1024,     // 2MB — load lists are tiny (EBATT-264)
} as const;

/** Rate limit: uploads per hour per user. */
export const UPLOAD_RATE_LIMIT = 5;

// --- Multi-document merge types (EBATT-052 Sprint 2) ---

/** Source attribution for a single extracted field value. */
export interface FieldSource {
  value: unknown;
  source: string;   // filename
  uploadId: string;
}

/** Conflict when two documents provide different values for the same field. */
export interface ExtractionConflict {
  field: string;
  sources: FieldSource[];
}

/** Result of merging extraction results from multiple documents. */
export interface MergedExtractionResult {
  /** Merged parameter values (latest non-null wins). */
  params: Record<string, unknown>;
  /** Source attribution per field — which document provided each value. */
  sourceMap: Record<string, FieldSource>;
  /** Fields where multiple documents provided different values. */
  conflicts: ExtractionConflict[];
  /** Remaining gaps after merge. */
  gaps: string[];
  /** All project types detected across documents. */
  projectTypes: ProjectType[];
}

/** Gap severity for project workflow readiness. */
export type GapSeverity = 'critical' | 'optional';

/** A single identified gap with severity. */
export interface GapItem {
  field: string;
  severity: GapSeverity;
  description: string;
}

/** Result of analyzing gaps against project type requirements. */
export interface GapAnalysisResult {
  /** Fields required for workflow creation that are missing. */
  criticalGaps: GapItem[];
  /** Nice-to-have fields that are missing. */
  optionalGaps: GapItem[];
  /** Percentage of required fields that are present (0-100). */
  completenessPercent: number;
  /** Whether the extraction has enough data to start a workflow. */
  canStartWorkflow: boolean;
}
