/**
 * POST /api/v1/design-package/[packageId]/file
 * Files a generated PDF document into the project register and links it to the package.
 *
 * Auth-gated. Project ownership enforced via design_packages → project_workflows.
 * Idempotent via design_package_items.idempotency_key UNIQUE index.
 *
 * EBATT-061 Sprint 2.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { getPackageById, updatePackageStatus } from '@/lib/design-package/package-queries';
import { registerGeneratedDocument } from '@/lib/design-package/auto-file';
import { TERMINAL_STATUSES } from '@/lib/design-package/types';
import type { DocType } from '@/lib/doc-register/types';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

const VALID_DOC_TYPES: ReadonlySet<string> = new Set<DocType>([
  'CALCULATION', 'SPECIFICATION', 'RFQ', 'QUOTATION', 'EVALUATION',
  'TEST_CERTIFICATE', 'COMPLIANCE', 'DRAWING', 'DATASHEET',
  'INSTALLATION', 'MAINTENANCE', 'SHIPPING', 'OTHER',
]);

const MAX_FILE_SIZE = 20 * 1024 * 1024; // 20MB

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

/** In-memory rate limiter. */
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 30;
const RATE_WINDOW_MS = 60_000;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  entry.count++;
  return entry.count <= RATE_LIMIT;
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

    if (!checkRateLimit(auth.context.userId)) {
      return apiError('rate_limit_exceeded', 'Too many requests', { status: 429, requestId });
    }

    const { packageId } = await params;

    // 1. Validate package exists and is not terminal
    const pkg = await getPackageById(env.DB, packageId);
    if (!pkg) {
      return apiError('validation_error', 'Package not found', { status: 404, requestId });
    }
    if (TERMINAL_STATUSES.has(pkg.status)) {
      return apiError('validation_error', `Package is ${pkg.status} and cannot accept new documents`, {
        status: 409,
        requestId,
      });
    }

    // 2. Verify project ownership
    const ownsProject = await verifyProjectOwnership(env.DB, pkg.projectId, auth.context.userId);
    if (!ownsProject) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403,
        requestId,
      });
    }

    // 3. Parse multipart form data
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return apiError('validation_error', 'Invalid multipart form data', { requestId });
    }

    const file = formData.get('file');
    if (!file || !(file instanceof File)) {
      return apiError('validation_error', 'Missing file field in form data', { requestId });
    }
    if (file.size > MAX_FILE_SIZE) {
      return apiError('validation_error', `File too large (${(file.size / (1024 * 1024)).toFixed(1)}MB). Maximum is 20MB`, { requestId });
    }

    const docType = formData.get('docType');
    if (!docType || typeof docType !== 'string' || !VALID_DOC_TYPES.has(docType)) {
      return apiError('validation_error', 'Missing or invalid docType', { requestId });
    }

    const title = formData.get('title');
    if (!title || typeof title !== 'string') {
      return apiError('validation_error', 'Missing title', { requestId });
    }

    const filename = formData.get('filename');
    if (!filename || typeof filename !== 'string') {
      return apiError('validation_error', 'Missing filename', { requestId });
    }

    const idempotencyKey = formData.get('idempotencyKey');
    if (!idempotencyKey || typeof idempotencyKey !== 'string') {
      return apiError('validation_error', 'Missing idempotencyKey', { requestId });
    }

    // 4. Transition to GENERATING on first doc filed
    if (pkg.status === 'PENDING') {
      await updatePackageStatus(env.DB, packageId, 'GENERATING');
    }

    // 5. Read file and register document
    const fileData = await file.arrayBuffer();

    const result = await registerGeneratedDocument(env.DB, env.PROJECT_DOCS, {
      tenantId: auth.context.tenantId,
      projectId: pkg.projectId,
      packageId,
      docType: docType as DocType,
      title,
      filename,
      fileType: file.type || 'application/pdf',
      pdfBlob: fileData,
      createdBy: auth.context.userId,
      idempotencyKey,
    });

    if (!result.success) {
      return apiError('internal_error', result.error ?? 'Failed to file document', { requestId });
    }

    return apiSuccess(
      {
        docId: result.docId,
        versionId: result.versionId,
        sha256: result.sha256,
      },
      { standard: 'EBATT-061', requestId, status: 201 },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: 'design_package_file_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
