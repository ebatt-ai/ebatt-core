/**
 * POST /api/v1/doc-register/[docId]/upload-sealed — Store externally-sealed PDF (EBATT-217 Sprint 2).
 *
 * Persists an external PE-signer's sealed output as a new version of an existing
 * doc-register document. Uses the EBATT-214 `saveGeneratedDocument` primitive in
 * its Pro-upgrade (new-version) branch so the existing docRegisterId + docNumber
 * are reused and rev_number increments by one.
 *
 * After save.ts writes the version row, this route performs a post-save UPDATE
 * to set `is_pro=1` and stamp `change_reason='sealedExternally=true'` on the
 * new doc_versions row (the save primitive does not accept those params yet —
 * tracked in EBATT-218; the magic token is the temporary marker per spec §5).
 *
 * Guard chain: authenticateRequest → requireNonRecipient → verifyProjectContextOwnership → doc ownership.
 * Max upload: 50MB (MAX_UPLOAD_BYTES).
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { requireNonRecipient } from '@/lib/api/authorization';
import { apiSuccess, apiError } from '@/lib/api/response';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { saveGeneratedDocument, SaveValidationError } from '@/lib/doc-register/save';
import { MAX_UPLOAD_BYTES } from '@/lib/doc-register/storage';
import type { DocType } from '@/lib/doc-register/types';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

interface DocRow {
  id: string;
  doc_type: string;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ docId: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for('__cloudflare-context__')
    ]?.env;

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

    const gate = requireNonRecipient(auth.context);
    if (!gate.authorized) {
      return apiError('authorization_error', gate.error, {
        status: gate.status,
        requestId,
      });
    }

    const { docId } = await params;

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

    if (file.size > MAX_UPLOAD_BYTES) {
      return apiError(
        'validation_error',
        `File too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum is ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB`,
        { requestId },
      );
    }

    const projectIdField = formData.get('projectId');
    if (!projectIdField || typeof projectIdField !== 'string') {
      return apiError('validation_error', 'Missing projectId in form data', {
        requestId,
      });
    }
    const projectId = projectIdField;

    const owns = await verifyProjectContextOwnership(
      env.DB,
      auth.context.tenantId,
      projectId,
      auth.context.userId,
    );
    if (!owns) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403,
        requestId,
      });
    }

    const docRow = await env.DB
      .prepare(
        `SELECT id, doc_type
           FROM doc_register
          WHERE tenant_id = ? AND id = ? AND project_id = ?`,
      )
      .bind(auth.context.tenantId, docId, projectId)
      .first<DocRow>();

    if (!docRow) {
      return apiError('validation_error', 'Document not found', {
        status: 404,
        requestId,
      });
    }

    const pdfBytes = await file.arrayBuffer();

    let result;
    try {
      result = await saveGeneratedDocument({
        db: env.DB,
        r2: env.PROJECT_DOCS,
        tenantId: auth.context.tenantId,
        userId: auth.context.userId,
        projectId,
        docType: docRow.doc_type as DocType,
        pdfBytes,
        status: 'S3',
        isProUpgrade: true,
        parentDocRegisterId: docId,
        isPro: true,
        sealedExternally: true,
      });
    } catch (err) {
      if (err instanceof SaveValidationError) {
        return apiError('validation_error', err.message, {
          status: 422,
          requestId,
        });
      }
      throw err;
    }

    return apiSuccess(
      {
        docRegisterId: result.docRegisterId,
        docVersionId: result.docVersionId,
        revisionLetter: result.revisionLetter,
        docNumber: result.docNumber,
        sha256: result.sha256,
        status: 'S3',
        sealed: true,
      },
      { standard: 'EBATT-217', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_upload_sealed_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
