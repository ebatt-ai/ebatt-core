/**
 * GET /api/v1/doc-register/[docId]/download?projectId=X — Stream a document's
 * current-version PDF to any caller who can see the project.
 *
 * Visibility + tenant + project scoped. The gate is the org-scope read predicate
 * (`verifyProjectContextVisible`: a bare user id keeps the creator rule); the
 * other doc-register routes stay creator-scoped (EBATT-673 SPEC §2). Streams the
 * R2 object body directly from the PROJECT_DOCS bucket with
 * `Content-Disposition: inline` (a Preview affordance — render in-tab, unlike the
 * transmittal route which uses `attachment` for a formal issued download). No PDF
 * is rendered server-side (renderToBuffer is not available on Workers); this
 * route only reads existing content-addressed bytes.
 *
 * The stream-through mirrors transmittals/t/[token]/file/[versionId]/route.ts.
 * EBATT-322 Sprint 1; org read gate EBATT-673 Sprint 4.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiError } from '@/lib/api/response';
import { verifyProjectContextVisible } from '@/lib/doc-register/ownership';
import { projectScope } from '@/lib/data/project-scope';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ docId: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for('__cloudflare-context__')
    ]?.env;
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
    const projectId = request.nextUrl.searchParams.get('projectId');
    if (!projectId) {
      return apiError('validation_error', 'projectId query parameter is required', {
        requestId,
      });
    }

    // Visibility — the org-scope read gate. The new tenant term narrows access
    // (A11); no production rows are affected.
    const visible = await verifyProjectContextVisible(
      env.DB,
      auth.context.tenantId,
      projectId,
      projectScope(auth.context),
    );
    if (!visible) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403,
        requestId,
      });
    }

    // Current version's R2 key, tenant + project scoped (no cross-tenant leak).
    const version = await env.DB
      .prepare(
        `SELECT v.r2_key, v.filename, v.file_type
           FROM doc_register r
           JOIN doc_versions v ON v.doc_id = r.id AND v.rev_number = r.current_rev
          WHERE r.id = ? AND r.tenant_id = ? AND r.project_id = ?`,
      )
      .bind(docId, auth.context.tenantId, projectId)
      .first<{ r2_key: string; filename: string; file_type: string | null }>();
    if (!version) {
      return apiError('validation_error', 'Document not found', {
        status: 404,
        requestId,
      });
    }

    const obj = await env.PROJECT_DOCS.get(version.r2_key);
    if (!obj) {
      // Data-integrity event: doc_versions row references an R2 key that is gone.
      console.warn('[doc-download] r2_miss', { docId, r2Key: version.r2_key });
      return apiError('validation_error', 'Document file not found', {
        status: 404,
        requestId,
      });
    }

    const safeFilename = version.filename.replace(/"/g, '');
    return new Response(obj.body, {
      status: 200,
      headers: {
        'Content-Type': version.file_type ?? 'application/pdf',
        'Content-Disposition': `inline; filename="${safeFilename}"`,
        'Cache-Control': 'private, max-age=900',
      },
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_download_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
