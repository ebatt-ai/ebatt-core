/**
 * D1 storage for per-page document text (EBATT-925 W1-4).
 * Rows are keyed (upload_id, page); org_id is copied from the upload row so the
 * value is exactly the one migration 0091's triggers maintain.
 *
 * `getPageTexts` is deliberately not user-scoped: every caller must first call
 * `getUploadById(db, uploadId, userId)` and stop on null. The only callers are
 * the pages route, the evidence route and the interpretProjectDocument tool.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import type { ProjectFileType } from "@/lib/project-documents/types";

export interface StoredPageText {
  page: number;
  text: string;
  hasTextLayer: boolean;
}

/** Replaces every stored page for one upload in a single D1 batch. */
export async function replacePageTexts(
  db: D1Database,
  uploadId: string,
  tenantId: string,
  pages: readonly StoredPageText[],
): Promise<void> {
  const statements = [
    db.prepare("DELETE FROM project_document_page_texts WHERE upload_id = ?").bind(uploadId),
  ];
  for (const page of pages) {
    statements.push(
      db
        .prepare(
          `INSERT INTO project_document_page_texts
             (upload_id, page, tenant_id, org_id, text, has_text_layer, char_count)
           SELECT ?1, ?2, ?3, pdu.org_id, ?4, ?5, ?6
             FROM project_document_uploads pdu
            WHERE pdu.id = ?1`,
        )
        .bind(
          uploadId,
          page.page,
          tenantId,
          page.text,
          page.hasTextLayer ? 1 : 0,
          page.text.length,
        ),
    );
  }
  await db.batch(statements);
}

/** Every stored page for one upload, ordered by page. Authorise the upload first. */
export async function getPageTexts(db: D1Database, uploadId: string): Promise<StoredPageText[]> {
  const result = await db
    .prepare(
      `SELECT page, text, has_text_layer
         FROM project_document_page_texts
        WHERE upload_id = ?
        ORDER BY page`,
    )
    .bind(uploadId)
    .all<{ page: number; text: string; has_text_layer: number }>();
  return (result.results ?? []).map((row) => ({
    page: row.page,
    text: row.text,
    hasTextLayer: row.has_text_layer === 1,
  }));
}

/**
 * Upload intake. PDFs only; every other accepted type is skipped. A failure is
 * logged and swallowed: intake must never turn a successful upload into a 500.
 * The unpdf import is dynamic so importing this module does not load pdf.js.
 */
export async function runPageTextIntake(
  db: D1Database,
  uploadId: string,
  tenantId: string,
  buffer: ArrayBuffer,
  fileType: ProjectFileType,
): Promise<void> {
  if (fileType !== "pdf") return;
  try {
    const { extractPdfPageText } = await import("./pdf-text");
    const extracted = await extractPdfPageText(buffer);
    await replacePageTexts(db, uploadId, tenantId, extracted.pages);
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "page_text_intake_error",
        uploadId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
