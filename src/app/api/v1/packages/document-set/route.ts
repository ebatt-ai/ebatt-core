/**
 * POST /api/v1/packages/document-set — EBATT-338 Sprint 2.
 *
 * Credits-only full document-set checkout: auth → ownership → assemble ZIP →
 * empty-set 400 → balance 402 → store the ZIP + mint a 30-day HMAC token
 * (500 `creditsCharged: 0` on failure) → atomic credits deduct LAST (402/409,
 * with the staged ZIP deleted best-effort) → 201 with the reusable
 * `GET /api/v1/packages/[id]/download` URL.
 *
 * EBATT-537 (#1133): the charge is the last fallible step, so a store or mint
 * failure never keeps credits. An unknown deduct error keeps the ZIP (the
 * charge state is unknown) and returns the generic 500, which makes no claim
 * about whether credits were charged.
 *
 * DO NOT add `export const runtime = 'edge'` — opennextjs-cloudflare incompatible.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { atomicDeductForDocumentSet } from '@/lib/packages/queries';
import { documentSetCheckoutSchema } from '@/lib/packages/schemas';
import {
  buildDocumentSetZip,
  storeAndTokenizeDocumentSet,
} from '@/lib/packages/document-set';
import { getCreditBalance } from '@/lib/credits/manager';
import { creditsWaivedFor } from '@/lib/credits/tenant-waiver';
import { CREDIT_COSTS } from '@/lib/credits/types';
import type { DocumentSetCheckoutResult } from '@/lib/packages/types';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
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
    try {
      raw = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }
    const parsed = documentSetCheckoutSchema.safeParse(raw);
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid document-set payload', {
        requestId,
        details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      });
    }
    const { projectId } = parsed.data;

    if (!(await verifyProjectContextOwnership(env.DB, auth.context.tenantId, projectId, auth.context.userId))) {
      return apiError('authorization_error', 'Project not found or access denied', { status: 403, requestId });
    }

    // Assemble BEFORE any credit deduct — a missing R2 object (assembler throws
    // → outer catch → 500) or an empty register (→ 400) fails safe with no charge.
    const zip = await buildDocumentSetZip(env.DB, env.PROJECT_DOCS, projectId);
    if (zip.documentCount === 0) {
      return apiError('validation_error', 'No documents to collate', { status: 400, requestId });
    }

    const waived = creditsWaivedFor(auth.tenant);
    const cost = CREDIT_COSTS.document_set;
    // EBATT-897: a waived site has no balance to check; the deduct records 0 credits.
    if (!waived) {
      const balance = await getCreditBalance(auth.context.userId, env);
      if (!balance || balance.total_credits < cost) {
        return apiError('validation_error', 'Insufficient credits', {
          status: 402,
          requestId,
          details: { creditsNeeded: cost, creditsAvailable: balance?.total_credits ?? 0 },
        });
      }
    }

    // #1133: store the ZIP and mint its download token BEFORE the charge, so
    // every fallible step that is not the charge runs first. No purchase row
    // exists yet, so the key carries a fresh downloadId; the download route
    // only requires the key to end in `/{id}.zip`.
    const downloadId = crypto.randomUUID();
    let stored: { r2Key: string; zipDownloadUrl: string };
    try {
      stored = await storeAndTokenizeDocumentSet({
        r2: env.PROJECT_DOCS,
        projectId,
        downloadId,
        zipBytes: zip.zipBytes,
        email: auth.context.email,
      });
    } catch (err) {
      console.error(
        JSON.stringify({ event: 'packages_document_set_store_failed', requestId, error: err instanceof Error ? err.message : String(err) }),
      );
      return apiError('internal_error', 'Could not prepare the document set. No credits were charged.', {
        status: 500,
        requestId,
        details: { creditsCharged: 0 },
      });
    }

    let deduct;
    try {
      deduct = await atomicDeductForDocumentSet({
        db: env.DB,
        userId: auth.context.userId,
        projectId,
        creditsToDeduct: cost,
        waived,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      const insufficient = msg.startsWith('Insufficient credits');
      const raced = msg.includes('raced');
      if (insufficient || raced) {
        // The charge was refused: drop the unpaid ZIP (best-effort, logged).
        await env.PROJECT_DOCS.delete(stored.r2Key).catch((e: unknown) => {
          console.error(
            JSON.stringify({ event: 'packages_document_set_cleanup_failed', requestId, r2Key: stored.r2Key, error: e instanceof Error ? e.message : String(e) }),
          );
        });
      }
      if (insufficient) {
        return apiError('validation_error', msg, { status: 402, requestId, details: { creditsNeeded: cost } });
      }
      if (raced) {
        return apiError('validation_error', msg, { status: 409, requestId });
      }
      throw err; // charge state unknown: keep the ZIP
    }

    console.log(
      JSON.stringify({ event: 'packages_document_set_charged', requestId, purchaseId: deduct.purchaseId, r2Key: stored.r2Key }),
    );

    return apiSuccess(
      {
        purchaseId: deduct.purchaseId,
        creditsDeducted: deduct.creditsDeducted,
        documentCount: zip.documentCount,
        zipDownloadUrl: stored.zipDownloadUrl,
      } satisfies DocumentSetCheckoutResult,
      { status: 201, requestId, standard: 'EBATT-338' },
    );
  } catch (err) {
    console.error(
      JSON.stringify({ event: 'packages_document_set_error', requestId, error: err instanceof Error ? err.message : String(err) }),
    );
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
