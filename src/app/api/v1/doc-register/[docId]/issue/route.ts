/**
 * POST /api/v1/doc-register/[docId]/issue — Promote a doc to S3 (EBATT-217 Sprint 2).
 *
 * Replaces the legacy "save with status=S3" workaround with a dedicated
 * endpoint. Accepts a JSON body `{ projectId: string }` — the doc ID is
 * bound from the URL and ownership is verified against `project_contexts`
 * (the FK target of `doc_register.project_id` post-migration 0030).
 *
 * Guard chain: authenticateRequest → requireNonRecipient → ownership.
 * Irreversibility: S3/S4/S5 docs are rejected with 409 `already_s3_or_higher`.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { requireNonRecipient } from '@/lib/api/authorization';
import { apiSuccess, apiError } from '@/lib/api/response';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { promoteToIssued } from '@/lib/doc-register/issue-promote';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const issueBodySchema = z.object({
  projectId: z.string().min(1, 'projectId is required'),
});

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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const parsed = issueBodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid issue payload', {
        requestId,
        details: {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const owns = await verifyProjectContextOwnership(
      env.DB,
      auth.context.tenantId,
      parsed.data.projectId,
      auth.context.userId,
    );
    if (!owns) {
      return apiError('authorization_error', 'Project not found or access denied', {
        status: 403,
        requestId,
      });
    }

    const result = await promoteToIssued({
      db: env.DB,
      tenantId: auth.context.tenantId,
      projectId: parsed.data.projectId,
      docId,
      actorId: auth.context.userId,
    });

    if (!result.success) {
      if (result.error === 'doc_not_found') {
        return apiError('validation_error', 'Document not found', {
          status: 404,
          requestId,
        });
      }
      if (result.error === 'already_s3_or_higher') {
        return apiError(
          'validation_error',
          `Document is already at ${result.currentStatus}; cannot re-issue`,
          { status: 409, requestId },
        );
      }
      return apiError('validation_error', `Cannot issue from ${result.currentStatus}`, {
        status: 422,
        requestId,
      });
    }

    return apiSuccess(
      {
        docId,
        fromStatus: result.fromStatus,
        toStatus: result.toStatus,
        currentRev: result.currentRev,
      },
      { standard: 'EBATT-217', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'doc_register_issue_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
