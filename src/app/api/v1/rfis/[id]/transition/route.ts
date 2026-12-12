/**
 * POST /api/v1/rfis/[id]/transition — Transition RFI status.
 *
 * Auth-gated. Project ownership enforced by the comms project gate (src/lib/comms/project-gate.ts), and
 * again, with the tenant, by transitionRfiStatusForUser (EBATT-523), which
 * also runs the state machine. A missing RFI and an unowned one answer the
 * same 403 (EBATT-523 D-2, EBATT-499 AC#2).
 * EBATT-029B Sprint 3.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { transitionRfiStatusForUser, rfiStatusEnum } from '@/lib/comms';
import { verifyCommsProjectOwnership } from '@/lib/comms/project-gate';
import type { D1Database } from '@/lib/cloudflare-types';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const transitionSchema = z.object({
  newStatus: rfiStatusEnum,
});

/**
 * Single denial literal for every refusal in this route: RFI missing, project
 * not owned, and the query layer's RFI_NOT_FOUND (EBATT-523). Before EBATT-523
 * a missing RFI answered 404 'RFI not found', which told a non-owner which
 * RFI ids exist.
 */
const PROJECT_DENIED_MESSAGE = 'Project not found or access denied';

function projectDenied(requestId: string): Response {
  return apiError('authorization_error', PROJECT_DENIED_MESSAGE, { status: 403, requestId });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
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

    const { id: rfiId } = await params;
    if (!rfiId) {
      return apiError('validation_error', 'RFI ID is required', {
        requestId,
      });
    }

    // Ownership check: look up the RFI's project_id, then verify the user owns
    // that project. Missing and unowned exit through the same response.
    const rfiRow = await env.DB
      .prepare('SELECT project_id FROM rfis WHERE id = ?')
      .bind(rfiId)
      .first<{ project_id: string }>();
    const ownsProject = rfiRow
      ? await verifyCommsProjectOwnership(
          env.DB,
          { userId: auth.context.userId, tenantId: auth.context.tenantId },
          rfiRow.project_id,
        )
      : false;
    if (!ownsProject) {
      return projectDenied(requestId);
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = transitionSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid transition input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const result = await transitionRfiStatusForUser(
      env.DB,
      // The URL names only the RFI, so no project is bound (EBATT-523 D-1).
      { rfiId, newStatus: validation.data.newStatus, projectId: null },
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
    );

    if (!result.ok) {
      return result.reason === 'RFI_NOT_FOUND'
        ? projectDenied(requestId)
        : apiError('validation_error', result.error, { requestId });
    }

    return apiSuccess(
      { transitioned: true, newStatus: validation.data.newStatus },
      { standard: 'EBATT-029B', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'rfi_transition_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
