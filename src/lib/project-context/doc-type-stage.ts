/**
 * EBATT-327 Sprint 3a: DocType → workflow-stage mapping.
 *
 * Maps each DocType to the 10-stage engineering workflow stage it evidences
 * (§2 owning-surface table). Used by the document-upload emit path to stamp the
 * owning stage `'touched'` when an artifact is filed.
 */
import type { WorkflowStage } from './types';
import type { DocTypeV2 } from '@/lib/doc-register/types';

/**
 * Maps a DocType to the 10-stage workflow stage it evidences. `null` = the
 * DocType is not a stage artifact (e.g. CHAT_TRANSCRIPT). Grounded in the
 * TARGET §2 owning-surface table. EXHAUSTIVE over DocTypeV2 — the Record type
 * enforces it, so every one of the 30 members must appear or `tsc` fails (that
 * is the compile-time guard against a future DocTypeV2 addition being missed).
 */
export const DOC_TYPE_TO_STAGE: Record<DocTypeV2, WorkflowStage | null> = {
  // Stage 2 — Requirements (E1). EBATT-539 / PRD D3. Read only by the manual
  // doc-register upload stamp; the Assistant upload path writes no stage (D5).
  SPECIFICATION: 2,
  CUSTOMER_REQUIREMENTS: 2,
  // Stage 4 — IEEE 485 sizing (+4b H2). Vendor calc mirrors its own artifact.
  IEEE485: 4,
  H2VENT: 4,
  HYBRID: 4,
  VENDOR_CALC_IEEE485: 4,
  VENDOR_CALC_H2: 4,
  // Stage 3 — Technical Spec (standards / chemistry / DC-system config).
  DCSC_REPORT: 3,
  TECH_SCHEDULE: 3,
  // Stage 6 — Risk assessment / expert review.
  EXPERT_ADVICE: 6,
  // Stage 7 — Vendor quotation.
  QUOTE_RFQ: 7,
  VENDOR_CLARIFICATION: 7,
  // Stage 8 — Quote evaluation / acceptance. EBATT-874's Letter of Intent is the
  // buyer's acceptance decision, filed as an upload-only document type.
  QUOTE_RESPONSE: 8,
  LETTER_OF_INTENT: 8,
  // Stage 9 — Layout / interconnection diagrams.
  FLOOR: 9,
  FLOOR3D: 9,
  ELEVATION_2D: 9,
  SLD: 9,
  LINKING_DIAGRAM: 9,
  // Stage 10 — Final documentation, certs, logistics.
  CERT485: 10,
  CERT50272: 10,
  INSTALL: 10,
  MAINT: 10,
  CONTAINER: 10,
  LOGISTICS: 10,
  PO: 10,
  SDS: 10,
  SHIP: 10,
  HAZMAT: 10,
  PROJECT_PACKAGE: 10,
  // Not a stage artifact.
  CHAT_TRANSCRIPT: null,
};

/**
 * Convenience lookup; returns null for unmapped/legacy types. Accepts a plain
 * string (`DocRegisterEntry.docType` is `DocType = DocTypeV2 | LegacyDocType`),
 * so a legacy value not in the table falls through to null — no stamp. Safe
 * because no stage is `0`: stages are `1..10` (all truthy), and both
 * `null ?? null` and `undefined ?? null` yield `null`.
 */
export function stageForDocType(docType: string): WorkflowStage | null {
  return DOC_TYPE_TO_STAGE[docType as DocTypeV2] ?? null;
}
