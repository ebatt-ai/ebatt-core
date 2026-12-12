/**
 * POST /api/v1/doc-register/[docId]/versions — Create a new document version/revision.
 *
 * Auth-gated. Project ownership enforced via project_contexts.user_id.
 * EBATT-029A Sprint 2.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { createDocVersion } from '@/lib/doc-register';
import { createVersionSchema } from '@/lib/doc-register/schemas';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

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
    if (!env?.DB || !env?.PROJECT_DOCS) {
      return apiError('internal_error', 'Service temporarily unavailable', {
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = createVersionSchema.safeParse(body);
    if (!validation.success) {
      // EBATT-BUGFIX-2965: only the r2Key content-address rule is 422; every other
      // invalid body keeps the route's existing 400 so the change stays scoped.
      const invalidR2Key = validation.error.issues.some(
        (issue) => issue.path[0] === 'r2Key',
      );
      return apiError('validation_error', 'Invalid version input', {
        requestId,
        ...(invalidR2Key ? { status: 422 } : {}),
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    // projectId required in body for ownership check
    const projectId = (body as Record<string, unknown>)?.projectId;
    if (typeof projectId !== 'string' || projectId.length === 0) {
      return apiError('validation_error', 'projectId is required in request body', {
        requestId,
      });
    }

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

    // EBATT-BUGFIX-2965: the schema has pinned r2Key to `objects/${sha256}`, so it
    // is safe to probe the bucket for the object the caller claims to have uploaded.
    const object = await env.PROJECT_DOCS.head(validation.data.r2Key);
    if (!object) {
      return apiError('validation_error', 'Uploaded file not found', {
        status: 422,
        requestId,
      });
    }

    const result = await createDocVersion(env.DB, {
      tenantId: auth.context.tenantId,
      docId,
      projectId,
      sha256: validation.data.sha256,
      r2Key: validation.data.r2Key,
      fileSizeBytes: validation.data.fileSizeBytes,
      filename: validation.data.filename,
      fileType: validation.data.fileType,
      changeReason: validation.data.changeReason,
      changeCategory: validation.data.changeCategory,
      uploadId: validation.data.uploadId,
      createdBy: auth.context.userId,
    });

    if (!result.success) {
      return apiError('validation_error', result.error!, {
        status: 422,
        requestId,
      });
    }

    return apiSuccess(
      { version: result.version },
      { standard: 'EBATT-029A', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_version_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
