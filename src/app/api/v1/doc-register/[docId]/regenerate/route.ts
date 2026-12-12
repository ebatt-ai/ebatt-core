/**
 * POST /api/v1/doc-register/[docId]/regenerate — EBATT-215 Sprint 3.
 * 0-credit re-save of a Pro (S3) deliverable, gated by the 30-day
 * regeneration window. Delegates to EBATT-214 saveGeneratedDocument
 * with isProUpgrade:true + parentDocRegisterId — docNumber preserved,
 * new revision letter issued.
 * DO NOT add `runtime = 'edge'` (opennextjs-cloudflare incompatible).
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { saveGeneratedDocument, SaveValidationError } from '@/lib/doc-register/save';
import { isWithinRegenerationWindow } from '@/lib/packages/queries';
import { regenerationRequestSchema } from '@/lib/packages/schemas';
import type { DocType } from '@/lib/doc-register/types';
import type { RegenerationResult } from '@/lib/packages/types';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env { DB: D1Database; PROJECT_DOCS: R2Bucket }

function b64ToAb(b64: string): ArrayBuffer {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ docId: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  const { docId: docRegisterId } = await params;
  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
      Symbol.for('__cloudflare-context__')
    ]?.env;
    if (!env?.DB || !env?.PROJECT_DOCS) {
      return apiError('internal_error', 'Service temporarily unavailable', { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, { status: auth.status, requestId });
    }

    let raw: unknown;
    try { raw = await request.json(); } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }
    const parsed = regenerationRequestSchema.safeParse({
      docRegisterId, ...(typeof raw === 'object' && raw ? raw : {}),
    });
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid regeneration payload', {
        requestId,
        details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      });
    }

    const row = await env.DB.prepare(
      `SELECT tenant_id, user_id, project_id, doc_type, current_status
         FROM doc_register WHERE id = ?`,
    ).bind(docRegisterId).first<{
      tenant_id: string; user_id: string; project_id: string;
      doc_type: string; current_status: string;
    }>();

    if (!row || row.tenant_id !== auth.context.tenantId) {
      return apiError('validation_error', 'Not found', { status: 404, requestId });
    }
    if (row.user_id !== auth.context.userId) {
      return apiError('authorization_error', 'Access denied', { status: 403, requestId });
    }
    if (row.current_status !== 'S3') {
      return apiError('validation_error', 'regenerate_requires_pro_status', { requestId });
    }

    const state = await isWithinRegenerationWindow({
      db: env.DB, userId: auth.context.userId, projectId: row.project_id,
    });
    if (!state.within) {
      return apiError('validation_error', 'regeneration_window_expired', {
        status: 402, requestId, details: { daysRemaining: state.daysRemaining },
      });
    }

    try {
      const saved = await saveGeneratedDocument({
        db: env.DB, r2: env.PROJECT_DOCS,
        tenantId: auth.context.tenantId, userId: auth.context.userId,
        projectId: row.project_id, docType: row.doc_type as DocType,
        pdfBytes: b64ToAb(parsed.data.pdfBase64),
        status: 'S3', isProUpgrade: true, parentDocRegisterId: docRegisterId,
      });
      const body: RegenerationResult = {
        docRegisterId,
        versionId: saved.docVersionId,
        revisionLetter: saved.revisionLetter,
        creditsDeducted: 0,
        daysRemaining: state.daysRemaining,
      };
      return apiSuccess(body, { status: 200, requestId, standard: 'EBATT-215' });
    } catch (err) {
      if (err instanceof SaveValidationError) {
        return apiError('validation_error', err.message, { requestId });
      }
      throw err;
    }
  } catch (err) {
    console.error(JSON.stringify({
      event: 'doc_register_regenerate_error', requestId,
      error: err instanceof Error ? err.message : String(err),
    }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
