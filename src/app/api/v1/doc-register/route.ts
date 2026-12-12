/**
 * GET /api/v1/doc-register?projectId=X — List register entries for a project.
 * POST /api/v1/doc-register — Create a new document in the register.
 *
 * Auth-gated. Project ownership enforced via project_contexts.user_id.
 * EBATT-029A Sprint 2.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { listRegister, createDocInRegister } from '@/lib/doc-register';
import { createDocSchema, listRegisterQuerySchema } from '@/lib/doc-register/schemas';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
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

export async function GET(request: NextRequest): Promise<Response> {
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

    const projectId = request.nextUrl.searchParams.get('projectId');
    const queryValidation = listRegisterQuerySchema.safeParse({ projectId });
    if (!queryValidation.success) {
      return apiError('validation_error', 'projectId query parameter is required', {
        requestId,
      });
    }

    const ownsProject = await verifyProjectOwnership(
      env.DB,
      queryValidation.data.projectId,
      auth.context.userId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403,
        requestId,
      });
    }

    const documents = await listRegister(
      env.DB,
      auth.context.tenantId,
      queryValidation.data.projectId,
    );

    return apiSuccess(
      { documents, count: documents.length },
      { standard: 'EBATT-029A', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_list_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = createDocSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid document input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const ownsProject = await verifyProjectOwnership(
      env.DB,
      validation.data.projectId,
      auth.context.userId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403,
        requestId,
      });
    }

    const document = await createDocInRegister(env.DB, {
      tenantId: auth.context.tenantId,
      projectId: validation.data.projectId,
      title: validation.data.title,
      docType: validation.data.docType,
      originator: validation.data.originator,
      createdBy: auth.context.userId,
    });

    return apiSuccess(
      { document },
      { standard: 'EBATT-029A', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_create_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
