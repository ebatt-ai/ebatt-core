/**
 * Document text indexer stub (EBATT-061 Sprint 4).
 *
 * FTS5 on D1 is unverified. This is a no-op stub that can be activated
 * once FTS5 support is confirmed and migration 0024 is applied.
 *
 * The interface is stable — callers pass document text and metadata,
 * and the function handles indexing (or gracefully skips it).
 */
import type { D1Database } from '@/lib/cloudflare-types';

/**
 * Index document text for full-text search.
 *
 * Currently a no-op — FTS5 support on D1 is unverified.
 * When activated, this will INSERT into a doc_text_index FTS5 virtual table.
 *
 * @param _db - D1 database handle (unused in stub)
 * @param _docId - Document register ID
 * @param _projectId - Project ID for scoping
 * @param _title - Document title
 * @param _content - Document text content
 * @param _docType - Document type for filtering
 */
export async function indexDocumentText(
  _db: D1Database,
  _docId: string,
  _projectId: string,
  _title: string,
  _content: string,
  _docType: string
): Promise<void> {
  // No-op: FTS5 deferred until D1 support is verified.
  // When activated, this will:
  // 1. INSERT INTO doc_text_index (doc_id, project_id, title, content, doc_type) VALUES (...)
  // 2. Fall back to no-op if FTS5 table does not exist (catch D1 error)
}
