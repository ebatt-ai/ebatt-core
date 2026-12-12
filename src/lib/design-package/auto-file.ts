/**
 * Auto-filing service for design document packages (EBATT-061 Sprint 1).
 *
 * Registers generated documents into the project doc register,
 * stores content-addressed files in R2, and links them to a design package.
 *
 * Uses existing doc-register functions:
 * - createDocInRegister() — creates doc + revision event in one D1 batch
 * - createDocVersion() — creates version + revision event in one D1 batch
 * - uploadAndFinalize() — SHA-256 content-addressed R2 storage with dedup
 */
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { RegisterDocumentInput, RegisterDocumentResult } from './types';
import { createDocInRegister, createDocVersion } from '@/lib/doc-register/queries';
import { uploadAndFinalize } from '@/lib/doc-register/storage';
import { incrementDocCount, saveProjectKnowledge } from './package-queries';
import { extractKnowledge } from './knowledge-extractor';
import { indexDocumentText } from './text-indexer';

/**
 * Register a generated document into the project register and link to a design package.
 *
 * Steps:
 * 1. Idempotency check via design_package_items.idempotency_key UNIQUE index
 * 2. Upload PDF to R2 (content-addressed, dedup via SHA-256)
 * 3. Create doc_register entry via createDocInRegister (handles event chain)
 * 4. Create doc_versions entry via createDocVersion (handles event chain)
 * 5. Link to design package via design_package_items INSERT
 * 6. Increment doc_count_generated on package
 */
export async function registerGeneratedDocument(
  db: D1Database,
  r2: R2Bucket,
  input: RegisterDocumentInput
): Promise<RegisterDocumentResult> {
  // 1. Idempotency check — if this exact doc was already filed, return existing
  const existing = await db
    .prepare(
      'SELECT doc_id FROM design_package_items WHERE idempotency_key = ?'
    )
    .bind(input.idempotencyKey)
    .first<{ doc_id: string }>();

  if (existing) {
    return { success: true, docId: existing.doc_id };
  }

  // 2. Upload content-addressed to R2
  const { sha256, r2Key, fileSizeBytes } = await uploadAndFinalize(
    r2,
    crypto.randomUUID(), // docId placeholder for staging path (not used in content-addressed flow)
    input.pdfBlob,
    input.fileType
  );

  // 3. Create doc_register entry (handles event chain internally in batch)
  const doc = await createDocInRegister(db, {
    tenantId: input.tenantId,
    projectId: input.projectId,
    title: input.title,
    docType: input.docType,
    originator: 'SYSTEM',
    createdBy: input.createdBy,
  });

  // 4. Create doc_versions entry with R2 reference (handles event chain internally)
  const versionResult = await createDocVersion(db, {
    tenantId: input.tenantId,
    docId: doc.id,
    projectId: input.projectId,
    sha256,
    r2Key,
    fileSizeBytes,
    filename: input.filename,
    fileType: input.fileType,
    changeReason: 'Initial generation',
    changeCategory: 'DESIGN_CHANGE',
    createdBy: input.createdBy,
  });

  if (!versionResult.success || !versionResult.version) {
    return {
      success: false,
      error: versionResult.error ?? 'Failed to create document version',
    };
  }

  // 5. Link to design package
  const now = Math.floor(Date.now() / 1000);
  await db
    .prepare(
      `INSERT INTO design_package_items
         (id, package_id, doc_id, doc_type, generation_status, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, 'complete', ?, ?)`
    )
    .bind(
      crypto.randomUUID(),
      input.packageId,
      doc.id,
      input.docType,
      input.idempotencyKey,
      now
    )
    .run();

  // 6. Increment package counter
  await incrementDocCount(db, input.packageId);

  // 7. Extract knowledge from payload if present
  if (input.knowledgePayload) {
    try {
      const entries = extractKnowledge(input.docType, input.knowledgePayload, doc.id, 1);
      if (entries.length > 0) {
        await saveProjectKnowledge(db, input.projectId, entries);
      }
    } catch (extractErr) {
      // Non-fatal: filing succeeds even if knowledge extraction fails
      console.error(JSON.stringify({
        event: 'knowledge_extraction_error',
        docId: doc.id,
        docType: input.docType,
        error: extractErr instanceof Error ? extractErr.message : String(extractErr),
      }));
    }
  }

  // 8. Index document text (no-op stub — FTS5 deferred)
  await indexDocumentText(db, doc.id, input.projectId, input.title, '', input.docType);

  return {
    success: true,
    docId: doc.id,
    versionId: versionResult.version.id,
    sha256,
    r2Key,
  };
}
