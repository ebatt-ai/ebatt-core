/**
 * POST /api/v1/doc-register/[docId]/upload — Upload file revision.
 *
 * Accepts multipart file upload, computes SHA-256, stores at content-addressed
 * R2 key (objects/{sha256}), creates a new document version.
 *
 * Auth-gated. Project ownership enforced via project_contexts.user_id.
 * EBATT-029A Sprint 3.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { createDocVersion, getDocWithVersions } from '@/lib/doc-register';
import { uploadAndFinalize, MAX_UPLOAD_BYTES } from '@/lib/doc-register/storage';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import { stageForDocType } from '@/lib/project-context/doc-type-stage';
import { applyStageProgress } from '@/lib/project-context/stage-progress';
import type { WorkflowStage, StageStatus } from '@/lib/project-context/types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

/** Verify user owns the project via project_contexts table. */
async function verifyProjectOwnership(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT id FROM project_contexts WHERE id = ? AND user_id = ?')
    .bind(projectId, userId)
    .first<{ id: string }>();
  return row !== null;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ docId: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for('__cloudflare-context__')]
      ?.env as Env;
    if (!env?.DB) {
      return apiError('internal_error', 'Service temporarily unavailable', {
        status: 503,
        requestId,
      });
    }
    if (!env?.PROJECT_DOCS) {
      return apiError('internal_error', 'Storage not configured', {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const { docId } = await params;

    // Check Content-Length before reading body
    const contentLength = parseInt(
      request.headers.get('content-length') ?? '0',
      10,
    );
    if (contentLength > MAX_UPLOAD_BYTES) {
      return apiError(
        'validation_error',
        `File too large. Maximum size is ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB`,
        { requestId },
      );
    }

    // Read multipart form data
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return apiError('validation_error', 'Invalid multipart form data', {
        requestId,
      });
    }

    const file = formData.get('file');
    if (!file || !(file instanceof File)) {
      return apiError('validation_error', 'Missing file field in form data', {
        requestId,
      });
    }

    // Enforce size limit on actual file
    if (file.size > MAX_UPLOAD_BYTES) {
      return apiError(
        'validation_error',
        `File too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum is ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB`,
        { requestId },
      );
    }

    // Read projectId from form data
    const projectId = formData.get('projectId');
    if (!projectId || typeof projectId !== 'string') {
      return apiError('validation_error', 'Missing projectId in form data', {
        requestId,
      });
    }

    // Verify project ownership
    const ownsProject = await verifyProjectOwnership(
      env.DB,
      projectId,
      auth.context.userId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403,
        requestId,
      });
    }

    // Verify document exists and is not immutable
    const docData = await getDocWithVersions(
      env.DB,
      auth.context.tenantId,
      docId,
      projectId,
    );
    if (!docData) {
      return apiError('validation_error', 'Document not found', {
        status: 404,
        requestId,
      });
    }

    // Read file content
    const data = await file.arrayBuffer();

    // Upload to content-addressed R2 storage
    const { sha256, r2Key, fileSizeBytes } = await uploadAndFinalize(
      env.PROJECT_DOCS,
      docId,
      data,
      file.type || undefined,
    );

    // Optional metadata from form
    const changeReason = formData.get('changeReason');
    const changeCategory = formData.get('changeCategory');

    // Create version record in D1
    const result = await createDocVersion(env.DB, {
      tenantId: auth.context.tenantId,
      docId,
      projectId,
      sha256,
      r2Key,
      fileSizeBytes,
      filename: file.name,
      fileType: file.type || 'application/octet-stream',
      changeReason: typeof changeReason === 'string' ? changeReason : undefined,
      changeCategory: typeof changeCategory === 'string'
        ? (changeCategory as any)
        : undefined,
      createdBy: auth.context.userId,
    });

    if (!result.success) {
      return apiError('validation_error', result.error ?? 'Failed to create version', {
        requestId,
      });
    }

    // EBATT-327 S3a / EBATT-545: advance the stage high-water mark to the stage
    // owning this DocType. No stage status is written — `statuses` is ignored
    // since PRD D5; statuses are derived on read. Best-effort — wrapped in its OWN
    // try/catch so an emit failure cannot 500 a successful upload (the outer
    // handler catch returns 500). projectId ownership already verified above.
    try {
      const st = stageForDocType(docData.doc.docType);
      if (st !== null) {
        await applyStageProgress(env.DB, projectId, auth.context.userId, {
          targetStage: st,
          statuses: { [st]: 'touched' } as Partial<
            Record<WorkflowStage, StageStatus>
          >,
        });
      }
    } catch (stageErr) {
      console.error(
        JSON.stringify({
          event: 'doc_upload_stage_emit_failed',
          requestId,
          projectId,
          error: stageErr instanceof Error ? stageErr.message : String(stageErr),
        }),
      );
    }

    return apiSuccess(
      { version: result.version },
      { standard: 'EBATT-029A', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_upload_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
