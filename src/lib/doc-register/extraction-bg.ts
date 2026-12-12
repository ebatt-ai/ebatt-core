/**
 * Durable, dual-writing background AI-extraction module (EBATT-290).
 *
 * Rebuild-with-reference port of the EBATT-220 Sprint 5 module
 * (`git tag ebatt-220-reference:src/lib/doc-register/extraction-bg.ts`),
 * re-keyed from the branch's `doc_register`/`doc_versions` ids onto main's
 * actual upload surface, `project_document_uploads(id)` (see EBATT-290 SPEC
 * §2/§4 for why: the branch's `upload-v2` route never merged and those rows
 * are never created by main's `POST /api/v1/project-documents/upload`).
 *
 * Inserts a `doc_extractions` row (`status='extracting'`) BEFORE the AI pass so
 * a poller can observe in-flight state, runs extraction, then UPDATEs that row
 * to a terminal state AND mirrors the terminal state into
 * `project_document_uploads` via `updateUploadStatus` — the dual-write that
 * keeps the existing `/status` poller (`useFileUpload.ts`) and the AI reader
 * (`project-context.ts`) working unchanged (SPEC §4.1 "single source of truth"
 * = exactly one `runExtractionInBackground`; the durable table is additive).
 */
import type { D1Database } from '@/lib/cloudflare-types';
import type { ProjectFileType } from '@/lib/project-documents/types';
import {
  extractProjectParameters,
  isDatasheetRouting,
  isExtractionError,
} from '@/lib/project-documents/extraction-engine';
import { extractBatterySpecs } from '@/lib/ai/tools/datasheet-tools';
import { updateUploadStatus } from '@/lib/project-documents/queries';
import {
  extractionFailedMessage,
  extractionFailureCode,
  type ExtractionFailureCode,
} from '@/lib/project-documents/extraction-failure';

export interface RunExtractionParams {
  db: D1Database;
  apiKey: string;
  uploadId: string; // FK -> project_document_uploads(id)  [WAS: docRegisterId + docVersionId]
  fileBuffer: ArrayBuffer;
  fileType: ProjectFileType;
  filename: string;
}

/**
 * Durable, dual-writing extraction. Inserts a doc_extractions row
 * (status='extracting') BEFORE the AI pass so a poller can observe in-flight
 * state, runs extraction, then UPDATEs doc_extractions AND mirrors the terminal
 * state into project_document_uploads (updateUploadStatus) so the existing
 * /status poller + project-context reader keep working.
 */
export async function runExtractionInBackground(
  p: RunExtractionParams,
): Promise<void> {
  const id = crypto.randomUUID();

  await p.db
    .prepare(
      `INSERT INTO doc_extractions (id, upload_id, status, created_at, updated_at)
       VALUES (?, ?, 'extracting', unixepoch(), unixepoch())`,
    )
    .bind(id, p.uploadId)
    .run();

  try {
    const result = await extractProjectParameters(
      p.apiKey,
      p.fileBuffer,
      p.fileType,
      p.filename,
    );

    if (isDatasheetRouting(result)) {
      const battery = await extractBatterySpecs(p.apiKey, p.fileBuffer, {
        manufacturer_name: 'Unknown',
      });
      // FIX vs branch's `'phase' in batteryResult` — extractBatterySpecs returns
      // `{ success: true, data } | { success: false, error }` on both main and
      // the tag, so the branch's `'phase' in` check was always false and a
      // failed datasheet extraction was mis-recorded as `review` (SPEC §4.3).
      if (!battery.success) {
        const params = JSON.stringify({ error: battery.error });
        await p.db
          .prepare(
            `UPDATE doc_extractions
                SET status = 'error', extracted_params = ?, routed_to = 'battery', updated_at = unixepoch()
              WHERE id = ?`,
          )
          .bind(params, id)
          .run();
        await updateUploadStatus(p.db, p.uploadId, {
          status: 'error',
          extractedParams: JSON.stringify({
            error: battery.error,
            _routedTo: 'battery',
          }),
        });
        return;
      }
      const params = JSON.stringify(battery.data);
      await p.db
        .prepare(
          `UPDATE doc_extractions
              SET status = 'review', extracted_params = ?, routed_to = 'battery', updated_at = unixepoch()
            WHERE id = ?`,
        )
        .bind(params, id)
        .run();
      await updateUploadStatus(p.db, p.uploadId, {
        status: 'review',
        extractedParams: JSON.stringify({
          ...battery.data,
          _routedTo: 'battery',
        }),
      });
      return;
    }

    if (isExtractionError(result)) {
      await p.db
        .prepare(
          `UPDATE doc_extractions
              SET status = 'error', error_message = ?, updated_at = unixepoch()
            WHERE id = ?`,
        )
        .bind(result.message, id)
        .run();
      await updateUploadStatus(p.db, p.uploadId, {
        status: 'error',
        extractedParams: JSON.stringify({
          error: result.message,
          phase: result.phase,
          code: result.code,
        }),
      });
      logExtractionFailed(p.uploadId, result.phase, result.code);
      return;
    }

    // success
    await p.db
      .prepare(
        `UPDATE doc_extractions
            SET status = 'review', project_type = ?, extracted_params = ?, extraction_confidence = ?, updated_at = unixepoch()
          WHERE id = ?`,
      )
      .bind(
        result.projectType,
        JSON.stringify(result.params),
        result.confidence,
        id,
      )
      .run();
    await updateUploadStatus(p.db, p.uploadId, {
      status: 'review',
      projectType: result.projectType,
      extractedParams: JSON.stringify(result.params),
      extractionConfidence: result.confidence,
    });
  } catch (err) {
    // EBATT-777 (#1125): the thrown text goes to the Worker log only; the row keeps the neutral message and code.
    const code = extractionFailureCode(err);
    const message = extractionFailedMessage(code);
    await p.db
      .prepare(
        `UPDATE doc_extractions
            SET status = 'error', error_message = ?, updated_at = unixepoch()
          WHERE id = ?`,
      )
      .bind(message, id)
      .run();
    await updateUploadStatus(p.db, p.uploadId, {
      status: 'error',
      extractedParams: JSON.stringify({ error: message, code }),
    });
    logExtractionFailed(p.uploadId, 'unknown', code, err);
  }
}

/** EBATT-777 (A1): ties the upload id the page shows as a reference to the failure's code in the Worker log. */
function logExtractionFailed(
  uploadId: string,
  phase: string,
  code: ExtractionFailureCode,
  err?: unknown,
): void {
  console.error(JSON.stringify({
    event: 'project_extraction_failed',
    uploadId,
    phase,
    code,
    ...(err === undefined ? {} : { detail: err instanceof Error ? err.message : String(err) }),
  }));
}

export interface DocExtractionRow {
  id: string;
  upload_id: string;
  status: 'pending' | 'extracting' | 'review' | 'error';
  project_type: string | null;
  extracted_params: string | null;
  extraction_confidence: number | null;
  routed_to: string | null;
  error_message: string | null;
  created_at: number;
  updated_at: number;
}
