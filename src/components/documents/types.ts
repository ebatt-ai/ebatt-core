/**
 * Client-side display types for Document Register UI.
 * Derived from actual GET /api/v1/doc-register API response shape.
 *
 * EBATT-029D Sprint 1.
 */
import type { DocStatus, DocType, DocOriginator } from '@/lib/doc-register/types';

/** Document entry as returned by GET /api/v1/doc-register?projectId=X */
export interface DocRegisterDisplayEntry {
  id: string;
  projectId: string;
  docNumber: string;
  title: string;
  docType: DocType;
  originator: DocOriginator;
  currentRev: number;
  currentStatus: DocStatus;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

/** Version entry as returned by GET /api/v1/doc-register/[docId] */
export interface DocVersionDisplay {
  id: string;
  docId: string;
  revNumber: number;
  status: DocStatus;
  sha256: string;
  filename: string;
  fileType: string;
  fileSizeBytes: number;
  changeReason: string | null;
  changeCategory: string | null;
  sealedExternally?: number;
  createdBy: string;
  createdAt: number;
}

/** Status filter options for the document table. */
export const DOC_STATUS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'S0', label: 'Draft' },
  { value: 'S1', label: 'IFR' },
  { value: 'S2', label: 'IFA' },
  { value: 'S3', label: 'IFC' },
  { value: 'S4', label: 'As-Built' },
  { value: 'S5', label: 'Archived' },
] as const;
