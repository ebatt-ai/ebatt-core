/**
 * GET /api/v1/doc-register/[docId]?projectId=X — Get document with all versions.
 * PUT /api/v1/doc-register/[docId] — Transition document status.
 *
 * Auth-gated. Project ownership enforced via project_contexts.user_id.
 * EBATT-029A Sprint 2.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { getDocWithVersions, transitionDocStatus } from '@/lib/doc-register';
import { transitionStatusSchema } from '@/lib/doc-register/schemas';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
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

export async function GET(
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

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const { docId } = await params;
    const projectId = request.nextUrl.searchParams.get('projectId');
    if (!projectId) {
      return apiError('validation_error', 'projectId query parameter is required', {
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

    const result = await getDocWithVersions(
      env.DB,
      auth.context.tenantId,
      docId,
      projectId,
    );
    if (!result) {
      return apiError('validation_error', 'Document not found', {
        status: 404,
        requestId,
      });
    }

    return apiSuccess(
      { document: result.doc, versions: result.versions },
      { standard: 'EBATT-029A', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_detail_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}

export async function PUT(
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

    const validation = transitionStatusSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid transition input', {
        requestId,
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

    const result = await transitionDocStatus(
      env.DB,
      auth.context.tenantId,
      docId,
      projectId,
      validation.data.targetStatus,
      auth.context.userId,
    );

    if (!result.success) {
      return apiError('validation_error', result.error!, {
        status: 422,
        requestId,
      });
    }

    return apiSuccess(
      { success: true },
      { standard: 'EBATT-029A', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_transition_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
