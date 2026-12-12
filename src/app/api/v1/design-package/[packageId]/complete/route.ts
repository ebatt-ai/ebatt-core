/**
 * POST /api/v1/design-package/[packageId]/complete — Finalize package + assemble ZIP.
 * GET  /api/v1/design-package/[packageId]/complete — Poll package status + progress.
 *
 * Auth-gated. Project ownership enforced.
 * EBATT-061 Sprint 2.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import {
  getPackageById,
  getPackageItems,
  markPackageComplete,
  markPackageFailed,
} from '@/lib/design-package/package-queries';
import { TERMINAL_STATUSES } from '@/lib/design-package/types';
import {
  getDocFilesForPackage,
  assemblePackageZip,
  buildManifest,
  buildRegisterCsvs,
} from '@/lib/packages/assembler';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

/** Verify user owns the project via project_workflows table. */
async function verifyProjectOwnership(
  db: D1Database,
  projectId: string,
  userId: string,
): Promise<boolean> {
  const row = await db
    .prepare('SELECT id FROM project_workflows WHERE id = ? AND user_id = ?')
    .bind(projectId, userId)
    .first<{ id: string }>();
  return row !== null;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ packageId: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as Record<symbol, Record<string, unknown>>)[
      Symbol.for('__cloudflare-context__')
    ]?.env as Env | undefined;

    if (!env?.DB) {
      return apiError('internal_error', 'Database not configured', { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, { status: auth.status, requestId });
    }

    const { packageId } = await params;

    const pkg = await getPackageById(env.DB, packageId);
    if (!pkg) {
      return apiError('validation_error', 'Package not found', { status: 404, requestId });
    }

    const ownsProject = await verifyProjectOwnership(env.DB, pkg.projectId, auth.context.userId);
    if (!ownsProject) {
      return apiError('authorization_error', 'Access denied', { status: 403, requestId });
    }

    return apiSuccess(
      {
        packageId: pkg.id,
        status: pkg.status,
        docCountExpected: pkg.docCountExpected,
        docCountGenerated: pkg.docCountGenerated,
        completedAt: pkg.completedAt,
        errorMessage: pkg.errorMessage,
      },
      { standard: 'EBATT-061', requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: 'design_package_status_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ packageId: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as Record<symbol, Record<string, unknown>>)[
      Symbol.for('__cloudflare-context__')
    ]?.env as Env | undefined;

    if (!env?.DB) {
      return apiError('internal_error', 'Database not configured', { status: 503, requestId });
    }
    if (!env?.PROJECT_DOCS) {
      return apiError('internal_error', 'Storage not configured', { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, { status: auth.status, requestId });
    }

    const { packageId } = await params;

    // 1. Validate package state
    const pkg = await getPackageById(env.DB, packageId);
    if (!pkg) {
      return apiError('validation_error', 'Package not found', { status: 404, requestId });
    }
    if (TERMINAL_STATUSES.has(pkg.status)) {
      return apiError('validation_error', `Package is already ${pkg.status}`, {
        status: 409,
        requestId,
      });
    }

    const ownsProject = await verifyProjectOwnership(env.DB, pkg.projectId, auth.context.userId);
    if (!ownsProject) {
      return apiError('authorization_error', 'Access denied', { status: 403, requestId });
    }

    // 2. Check if all docs have been filed
    if (pkg.docCountGenerated < pkg.docCountExpected) {
      return apiSuccess(
        {
          complete: false,
          packageId: pkg.id,
          status: pkg.status,
          docCountExpected: pkg.docCountExpected,
          docCountGenerated: pkg.docCountGenerated,
          message: `${pkg.docCountGenerated}/${pkg.docCountExpected} documents filed`,
        },
        { standard: 'EBATT-061', requestId, status: 409 },
      );
    }

    // 3. Assemble ZIP from filed documents (filtered to this package only)
    const items = await getPackageItems(env.DB, packageId);
    const docIds = items.map(item => item.doc_id);
    const docs = await getDocFilesForPackage(env.DB, pkg.projectId, { docIds });
    const registerCsvs = await buildRegisterCsvs(env.DB, pkg.projectId);
    const manifest = buildManifest(pkg.projectId, 'CUSTOM_SELECTION', docs, Array.from(registerCsvs.keys()));
    const zipBytes = await assemblePackageZip(env.PROJECT_DOCS, manifest, registerCsvs);

    // 4. Store ZIP in R2 for later download
    const zipKey = `packages/${pkg.projectId}/${packageId}.zip`;
    await env.PROJECT_DOCS.put(zipKey, zipBytes.buffer as ArrayBuffer, {
      httpMetadata: { contentType: 'application/zip' },
    });

    // 5. Mark package complete
    await markPackageComplete(env.DB, packageId);

    return apiSuccess(
      {
        complete: true,
        packageId: pkg.id,
        status: 'COMPLETE',
        zipKey,
        docCount: docs.length,
        zipSizeBytes: zipBytes.length,
      },
      { standard: 'EBATT-061', requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: 'design_package_complete_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));

    // Try to mark package as failed if we can get the ID
    try {
      const { packageId } = await params;
      const env = (globalThis as Record<symbol, Record<string, unknown>>)[
        Symbol.for('__cloudflare-context__')
      ]?.env as Env | undefined;
      if (env?.DB) {
        await markPackageFailed(env.DB, packageId, error instanceof Error ? error.message : 'ZIP assembly failed');
      }
    } catch (failErr) {
      console.error(JSON.stringify({
        event: 'design_package_mark_failed_error',
        requestId,
        error: failErr instanceof Error ? failErr.message : String(failErr),
      }));
    }

    return apiError('internal_error', 'Failed to complete package', { requestId });
  }
}
