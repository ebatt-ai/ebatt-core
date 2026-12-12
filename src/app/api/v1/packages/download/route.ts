/**
 * GET /api/v1/packages/download — Download document package.
 *
 * Three modes via query params:
 * - ?docId=X&projectId=X → single document (direct PDF stream from R2)
 * - ?category=X&projectId=X → category bundle (ZIP with folder structure)
 * - ?docIds=X,Y,Z&projectId=X → custom selection (ZIP with folder structure)
 *
 * Auth-gated. Project ownership enforced via project_contexts
 * (the canonical project key; re-keyed from legacy project_workflows in EBATT-332 Sprint 1).
 * EBATT-029C Sprint 1.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { apiError } from '@/lib/api/response';
import {
  getSingleDocFile,
  getDocFilesForPackage,
  buildManifest,
  assemblePackageZip,
  buildRegisterCsvs,
} from '@/lib/packages';
import {
  singleDocSchema,
  categoryBundleSchema,
  customSelectionSchema,
} from '@/lib/packages/schemas';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { DocType } from '@/lib/doc-register/types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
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

    const url = new URL(request.url);
    const docId = url.searchParams.get('docId');
    const category = url.searchParams.get('category');
    const docIds = url.searchParams.get('docIds');
    const projectId = url.searchParams.get('projectId');

    // --- Single document download ---
    if (docId && projectId) {
      const parsed = singleDocSchema.safeParse({ docId, projectId });
      if (!parsed.success) {
        return apiError('validation_error', 'Invalid docId or projectId', { requestId });
      }

      const ownsProject = await verifyProjectContextOwnership(
        env.DB, auth.context.tenantId, parsed.data.projectId, auth.context.userId,
      );
      if (!ownsProject) {
        return apiError('authorization_error', 'Project not found or access denied', {
          status: 403, requestId,
        });
      }

      const file = await getSingleDocFile(
        env.DB, env.PROJECT_DOCS, parsed.data.docId, parsed.data.projectId,
      );
      if (!file) {
        return apiError('validation_error', 'Document or file not found', {
          status: 404, requestId,
        });
      }

      return new Response(file.body, {
        headers: {
          'Content-Type': file.fileType,
          'Content-Disposition': `attachment; filename="${file.filename}"`,
          'Content-Length': String(file.fileSizeBytes),
          'Cache-Control': 'no-store',
        },
      });
    }

    // --- Category bundle download ---
    if (category && projectId) {
      const parsed = categoryBundleSchema.safeParse({ category, projectId });
      if (!parsed.success) {
        return apiError('validation_error', 'Invalid category or projectId', { requestId });
      }

      const ownsProject = await verifyProjectContextOwnership(
        env.DB, auth.context.tenantId, parsed.data.projectId, auth.context.userId,
      );
      if (!ownsProject) {
        return apiError('authorization_error', 'Project not found or access denied', {
          status: 403, requestId,
        });
      }

      const docs = await getDocFilesForPackage(env.DB, parsed.data.projectId, {
        docType: parsed.data.category as DocType,
      });
      if (docs.length === 0) {
        return apiError('validation_error', 'No documents found for category', {
          status: 404, requestId,
        });
      }

      const registerCsvs = await buildRegisterCsvs(env.DB, parsed.data.projectId);
      const manifest = buildManifest(
        parsed.data.projectId,
        'CATEGORY_BUNDLE',
        docs,
        Array.from(registerCsvs.keys()),
      );
      const zip = await assemblePackageZip(env.PROJECT_DOCS, manifest, registerCsvs);

      const filename = `${parsed.data.category.toLowerCase()}-bundle.zip`;
      return new Response(zip.buffer as ArrayBuffer, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': `attachment; filename="${filename}"`,
          'Content-Length': String(zip.byteLength),
          'Cache-Control': 'no-store',
        },
      });
    }

    // --- Custom selection download ---
    if (docIds && projectId) {
      const parsed = customSelectionSchema.safeParse({ docIds, projectId });
      if (!parsed.success) {
        return apiError('validation_error', 'Invalid docIds or projectId', { requestId });
      }

      const ownsProject = await verifyProjectContextOwnership(
        env.DB, auth.context.tenantId, parsed.data.projectId, auth.context.userId,
      );
      if (!ownsProject) {
        return apiError('authorization_error', 'Project not found or access denied', {
          status: 403, requestId,
        });
      }

      const docs = await getDocFilesForPackage(env.DB, parsed.data.projectId, {
        docIds: parsed.data.docIds,
      });
      if (docs.length === 0) {
        return apiError('validation_error', 'No documents found for specified IDs', {
          status: 404, requestId,
        });
      }

      const registerCsvs = await buildRegisterCsvs(env.DB, parsed.data.projectId);
      const manifest = buildManifest(
        parsed.data.projectId,
        'CUSTOM_SELECTION',
        docs,
        Array.from(registerCsvs.keys()),
      );
      const zip = await assemblePackageZip(env.PROJECT_DOCS, manifest, registerCsvs);

      return new Response(zip.buffer as ArrayBuffer, {
        headers: {
          'Content-Type': 'application/zip',
          'Content-Disposition': 'attachment; filename="custom-selection.zip"',
          'Content-Length': String(zip.byteLength),
          'Cache-Control': 'no-store',
        },
      });
    }

    return apiError(
      'validation_error',
      'Missing required params. Use ?docId=&projectId= or ?category=&projectId= or ?docIds=&projectId=',
      { requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'package_download_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}

