/**
 * POST /api/v1/doc-register/save — Unified save primitive HTTP route.
 *
 * Accepts multipart upload of a generated PDF, verifies SHA-256 integrity,
 * and delegates to the `saveGeneratedDocument` orchestrator. The single
 * server-side bridge between client hook (`useSaveToProject`) and the
 * doc-register write path. Future AI tools + calculator "Save to project"
 * flows call this route.
 *
 * Auth: session cookie OR API key (via `authenticateRequest`).
 * Tenant: authoritative `auth.context.tenantId` (NOT user-supplied).
 * Ownership: verified against `project_contexts` (FK target of doc_register).
 * Integrity: server re-computes SHA-256 over uploaded bytes; 400 on mismatch.
 * Calculator docTypes (REVISE_IN_PLACE_DOC_TYPES) revise the project's current document of the type (#1263, EBATT-561).
 *
 * EBATT-214 Sprint 3.
 */
import { NextRequest, NextResponse } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import {
  saveGeneratedDocument,
  SaveValidationError,
  REVISE_IN_PLACE_DOC_TYPES,
} from '@/lib/doc-register/save';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { computeSha256, MAX_UPLOAD_BYTES } from '@/lib/doc-register/storage';
import { checkRollingWindow, recordHit } from '@/lib/rate-limit/rolling-window';
import { ensureDefaultProject } from '@/lib/project-context/ensure-default';
import { projectScope } from '@/lib/data/project-scope';
import type { DocType, DocStatus } from '@/lib/doc-register/types';
import { DOC_TYPES_V2 } from '@/lib/doc-register/types';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

// Field-shape validation (the multipart body itself comes from request.formData()).
// Derived from the canonical DocTypeV2 tuple (single source of truth; mirrors
// src/lib/ai/tools/save-deliverable-tool.ts) so the route never drifts from the
// supported doc-type set — incl. CHAT_TRANSCRIPT for client-rendered transcripts.
const docTypeEnum = z.enum(DOC_TYPES_V2 as unknown as [string, ...string[]]);
const docStatusEnum = z.enum(['S0', 'S1', 'S2', 'S3', 'S4']);

const saveFieldsSchema = z.object({
  projectId: z.string().min(1, 'projectId is required'),
  docType: docTypeEnum,
  status: docStatusEnum,
  sha256: z.string().length(64).regex(/^[a-f0-9]+$/, 'sha256 must be 64 lowercase hex chars'),
  isProUpgrade: z.enum(['true', 'false']).optional(),
  parentDocRegisterId: z.string().min(1).optional(),
  title: z.string().max(500).optional(),
});

export async function POST(request: NextRequest): Promise<Response> {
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

    // Auth
    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // EBATT-216 Sprint 6: per-user save velocity cap (20 saves / 60s rolling).
    // recordHit fires on admit below (before 201) so denials don't burn quota.
    const rl = checkRollingWindow('save_user', auth.context.userId, 20, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          success: false,
          error: {
            type: 'rate_limit_exceeded',
            message: 'Too many saves — slow down',
          },
          metadata: { apiVersion: '1.0.0', requestId },
        },
        {
          status: 429,
          headers: {
            'Cache-Control': 'no-store, no-cache, must-revalidate, proxy-revalidate',
            'X-Request-Id': requestId,
            'Retry-After': String(rl.retryAfterSec),
          },
        },
      );
    }

    // Pre-parse size guard (formData() would read the whole body otherwise)
    const contentLength = parseInt(request.headers.get('content-length') ?? '0', 10);
    if (contentLength > MAX_UPLOAD_BYTES) {
      return apiError(
        'validation_error',
        `File too large. Maximum is ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB`,
        { status: 413, requestId },
      );
    }

    // Parse multipart
    let formData: FormData;
    try {
      formData = await request.formData();
    } catch {
      return apiError('validation_error', 'Invalid multipart form data', { requestId });
    }

    const pdfEntry = formData.get('pdfBlob');
    if (!pdfEntry || !(pdfEntry instanceof File)) {
      return apiError('validation_error', 'Missing pdfBlob field', { requestId });
    }
    if (pdfEntry.size > MAX_UPLOAD_BYTES) {
      return apiError(
        'validation_error',
        `File too large (${(pdfEntry.size / (1024 * 1024)).toFixed(1)}MB). Maximum is ${MAX_UPLOAD_BYTES / (1024 * 1024)}MB`,
        { status: 413, requestId },
      );
    }

    // Validate field shape (reject unknown doc_type with 400)
    const fields = {
      projectId: formData.get('projectId'),
      docType: formData.get('docType'),
      status: formData.get('status'),
      sha256: formData.get('sha256'),
      isProUpgrade: formData.get('isProUpgrade') ?? undefined,
      parentDocRegisterId: formData.get('parentDocRegisterId') ?? undefined,
      title: formData.get('title') ?? undefined,
    };
    const parsed = saveFieldsSchema.safeParse(fields);
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid save payload', {
        requestId,
        details: {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    // Project ownership via project_contexts (FK target of doc_register).
    // EBATT-216 Sprint 6: on unowned/missing projectId, fall back to user's own
    // default project (bootstrapping one if needed). Ownership is still
    // guaranteed — just to the authed user's OWN default project, not an
    // attacker-supplied one. Covers first-save-no-project + stale client cache.
    let effectiveProjectId = parsed.data.projectId;
    let bootstrapped = false;
    const owns = await verifyProjectContextOwnership(
      env.DB,
      auth.context.tenantId,
      effectiveProjectId,
      auth.context.userId,
    );
    if (!owns) {
      const { id, created } = await ensureDefaultProject(
        env.DB,
        auth.context.tenantId,
        projectScope(auth.context),
      );
      effectiveProjectId = id;
      bootstrapped = created;
    }

    // SHA-256 integrity: server-side recompute over uploaded bytes
    const pdfBytes = await pdfEntry.arrayBuffer();
    const serverSha = await computeSha256(pdfBytes);
    if (serverSha !== parsed.data.sha256) {
      return apiError('validation_error', 'SHA-256 integrity check failed', {
        requestId,
      });
    }

    // Orchestrate
    try {
      const docType = parsed.data.docType as DocType;
      const result = await saveGeneratedDocument({
        db: env.DB,
        r2: env.PROJECT_DOCS,
        tenantId: auth.context.tenantId,
        userId: auth.context.userId,
        projectId: effectiveProjectId,
        docType,
        pdfBytes,
        clientSha: parsed.data.sha256,
        status: parsed.data.status as DocStatus,
        isProUpgrade: parsed.data.isProUpgrade === 'true',
        parentDocRegisterId: parsed.data.parentDocRegisterId,
        // #1263: a calculator deliverable re-saved into a project revises that project's
        // current document of the type. The orchestrator looks it up, owner-scoped.
        reviseExisting: REVISE_IN_PLACE_DOC_TYPES.has(docType),
        title: parsed.data.title,
      });

      // Sprint 6: structured admission log + recordHit on success
      console.log(
        JSON.stringify({
          event: 'doc_register_save_ok',
          requestId,
          userId: auth.context.userId,
          tenantId: auth.context.tenantId,
          projectId: effectiveProjectId,
          bootstrapped,
          docType: parsed.data.docType,
          status: parsed.data.status,
        }),
      );
      recordHit('save_user', auth.context.userId);

      return apiSuccess(result, {
        standard: 'EBATT-214',
        requestId,
        status: 201,
      });
    } catch (err) {
      if (err instanceof SaveValidationError) {
        return apiError('validation_error', err.message, { requestId });
      }
      throw err;
    }
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'doc_register_save_error',
        requestId,
        route: 'doc-register/save',
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
