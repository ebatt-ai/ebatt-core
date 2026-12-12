/**
 * EBATT-547 (P15, PRD D6, #1135): assemble a project package. Every filed PDF of the
 * project, in stage order, merged behind a cover sheet (project-package-pdf.ts), filed
 * as ONE PROJECT_PACKAGE document (E6) and charged LAST (EBATT-537, #1133):
 *   filed docs → size limit → balance pre-flight (skipped on a waived site, EBATT-897) → R2 reads → compose → file → charge.
 * Every step before the charge fails with nothing charged. A refused charge withdraws
 * the filed package to S5, the soft-delete status every register read excludes
 * (precedent src/lib/expert/queries.ts:229-235). An unknown charge error propagates and
 * keeps the package: whether it was charged is unknown. Zero filed PDFs is a valid
 * package: the cover sheet alone. Not server-only, matching document-set.ts.
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { DocTypeV2 } from '@/lib/doc-register/types';
import { getDocFilesForPackage } from './assembler';
import { atomicDeductForDocumentSet } from './queries';
import type { DocFile, DocumentSetDeductResult } from './types';
import {
  composeProjectPackage, type ComposedPackage, type PackageSkippedDoc, type PackageSourcePdf,
} from './project-package-pdf';
import { saveGeneratedDocument, type SaveResult } from '@/lib/doc-register/save';
import { intToRevisionLetter } from '@/lib/doc-register/doc-number';
import { stageForDocType } from '@/lib/project-context/doc-type-stage';
import { getCreditBalance } from '@/lib/credits/manager';
import { CREDIT_COSTS } from '@/lib/credits/types';

export const PACKAGE_DOC_TYPE: DocTypeV2 = 'PROJECT_PACKAGE';
export const MAX_PACKAGE_INPUT_BYTES = 25 * 1024 * 1024;

export interface ProjectPackageResult {
  docRegisterId: string;
  docNumber: string;
  pageCount: number;
  merged: string[];
  skipped: PackageSkippedDoc[];
  missing: string[];
  purchaseId: number;
  creditsDeducted: number;
  /** `/api/v1/doc-register/{docRegisterId}/download?projectId={projectId}` */
  downloadUrl: string;
}

export type AssembleOutcome =
  | { kind: 'assembled'; result: ProjectPackageResult }
  | { kind: 'too_large'; totalBytes: number }
  | { kind: 'insufficient_credits'; available: number }
  | { kind: 'failed_before_charge'; error: string }
  | { kind: 'charge_refused'; raced: boolean };

export interface AssembleProjectPackageArgs {
  db: D1Database;
  r2: R2Bucket;
  tenantId: string;
  userId: string;
  project: { id: string; name: string; projectCode: string | null };
  /** Slot labels computed by the route from computePackageChecklist. */
  missing: string[];
  notApplicable: string[];
  now: Date;
  /** EBATT-897: the site waives credits — no balance pre-flight, 0-credit purchase row. */
  waived?: boolean;
}

const PDF = 'application/pdf';
/** Sort key for doc types with no workflow stage (legacy, CHAT_TRANSCRIPT): last (D-10). */
const NO_STAGE = 99;

/** Filed, non-withdrawn documents other than earlier packages, in stage then docNumber order. */
async function listFiledDocs(db: D1Database, projectId: string): Promise<DocFile[]> {
  return (await getDocFilesForPackage(db, projectId))
    .filter((d) => d.currentStatus !== 'S5' && d.docType !== PACKAGE_DOC_TYPE)
    .sort((x, y) =>
      (stageForDocType(x.docType) ?? NO_STAGE) - (stageForDocType(y.docType) ?? NO_STAGE) ||
      x.docNumber.localeCompare(y.docNumber));
}

/** Reads the PDFs from R2, composes the package and files it. Throws on any failure. */
async function composeAndFile(
  a: AssembleProjectPackageArgs,
  docs: readonly DocFile[],
  pdfs: readonly DocFile[],
): Promise<{ composed: ComposedPackage; saved: SaveResult }> {
  const notMerged: PackageSkippedDoc[] = docs
    .filter((d) => d.fileType !== PDF)
    .map((d) => ({ docNumber: d.docNumber, title: d.title, reason: 'not a PDF' }));
  const sources: PackageSourcePdf[] = [];
  for (const d of pdfs) {
    const obj = await a.r2.get(d.r2Key);
    if (!obj) {
      notMerged.push({ docNumber: d.docNumber, title: d.title, reason: 'file missing from storage' });
      continue;
    }
    sources.push({
      docNumber: d.docNumber, title: d.title,
      revisionLetter: intToRevisionLetter(d.revNumber), bytes: new Uint8Array(await obj.arrayBuffer()),
    });
  }
  const composed = await composeProjectPackage({
    projectName: a.project.name, projectCode: a.project.projectCode, assembledAt: a.now.toISOString(),
    missing: a.missing, notApplicable: a.notApplicable, notMerged,
  }, sources);
  const { bytes } = composed;
  const saved = await saveGeneratedDocument({
    db: a.db, r2: a.r2, tenantId: a.tenantId, userId: a.userId, projectId: a.project.id,
    docType: PACKAGE_DOC_TYPE, status: 'S0', title: 'Project package',
    // Same ArrayBuffer conversion as document-set.ts:98-101 (SharedArrayBuffer typing).
    pdfBytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer,
  });
  return { composed, saved };
}

/** Soft-deletes a filed package whose charge was refused. A failure is logged, not thrown. */
async function withdrawPackage(db: D1Database, docRegisterId: string, tenantId: string): Promise<void> {
  await db
    .prepare("UPDATE doc_register SET current_status = 'S5', updated_at = unixepoch() WHERE id = ? AND tenant_id = ?")
    .bind(docRegisterId, tenantId)
    .run()
    .catch((e: unknown) => console.error(JSON.stringify({
      event: 'project_package_withdraw_failed', docRegisterId,
      error: e instanceof Error ? e.message : String(e),
    })));
}

/** Assembles, files and then charges the project package; see the module docblock for the order. */
export async function assembleProjectPackage(a: AssembleProjectPackageArgs): Promise<AssembleOutcome> {
  const cost = CREDIT_COSTS.project_package;
  const docs = await listFiledDocs(a.db, a.project.id);
  const pdfs = docs.filter((d) => d.fileType === PDF);
  const totalBytes = pdfs.reduce((sum, d) => sum + d.fileSizeBytes, 0);
  if (totalBytes > MAX_PACKAGE_INPUT_BYTES) return { kind: 'too_large', totalBytes };

  if (!a.waived) {
    const balance = await getCreditBalance(a.userId, { DB: a.db });
    if (!balance || balance.total_credits < cost) {
      return { kind: 'insufficient_credits', available: balance?.total_credits ?? 0 };
    }
  }

  let filed: { composed: ComposedPackage; saved: SaveResult };
  try {
    filed = await composeAndFile(a, docs, pdfs);
  } catch (err) {
    return { kind: 'failed_before_charge', error: err instanceof Error ? err.message : String(err) };
  }
  const { composed, saved } = filed;

  let deduct: DocumentSetDeductResult;
  try {
    deduct = await atomicDeductForDocumentSet({
      db: a.db, userId: a.userId, projectId: a.project.id, creditsToDeduct: cost, waived: a.waived,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const raced = msg.includes('raced');
    if (!raced && !msg.startsWith('Insufficient credits')) throw err;
    await withdrawPackage(a.db, saved.docRegisterId, a.tenantId);
    return { kind: 'charge_refused', raced };
  }

  return {
    kind: 'assembled',
    result: {
      docRegisterId: saved.docRegisterId, docNumber: saved.docNumber, pageCount: composed.pageCount,
      merged: composed.merged, skipped: composed.skipped, missing: a.missing,
      purchaseId: deduct.purchaseId, creditsDeducted: deduct.creditsDeducted,
      downloadUrl: `/api/v1/doc-register/${saved.docRegisterId}/download?projectId=${encodeURIComponent(a.project.id)}`,
    },
  };
}
