/**
 * GET /api/v1/rfis?projectId=X&status=OPEN — List RFIs for a project.
 * POST /api/v1/rfis — Create a new RFI with linked document versions.
 *
 * Auth-gated. Project ownership enforced by the comms project gate (src/lib/comms/project-gate.ts).
 * The query layer also enforces ownership, with the tenant, via
 * createRfiForUser / listRfisForUser (EBATT-514).
 * EBATT-029B Sprint 3.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import {
  listRfisForUser,
  createRfiForUser,
  createRfiSchema,
  rfiStatusEnum,
} from '@/lib/comms';
import { verifyCommsProjectOwnership } from '@/lib/comms/project-gate';
import type { D1Database } from '@/lib/cloudflare-types';
import type { RfiStatus } from '@/lib/comms';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

/**
 * Single denial literal for every project-authorization refusal in this route
 * (GET gate, POST route gate, POST query-layer gate — EBATT-514), so the sources
 * cannot drift into an EBATT-499 AC#2 discriminator.
 */
const PROJECT_DENIED_MESSAGE = 'Project not found or access denied';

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

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const projectId = request.nextUrl.searchParams.get('projectId');
    if (!projectId) {
      return apiError('validation_error', 'projectId query parameter is required', {
        requestId,
      });
    }

    const statusParam = request.nextUrl.searchParams.get('status');
    let statusFilter: RfiStatus | undefined;
    if (statusParam) {
      const statusValidation = rfiStatusEnum.safeParse(statusParam);
      if (!statusValidation.success) {
        return apiError('validation_error', 'Invalid status filter. Must be OPEN, ANSWERED, CLOSED, or VOID', {
          requestId,
        });
      }
      statusFilter = statusValidation.data;
    }

    const ownsProject = await verifyCommsProjectOwnership(
      env.DB,
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
      projectId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', PROJECT_DENIED_MESSAGE, {
        status: 403,
        requestId,
      });
    }

    const rfis = await listRfisForUser(
      env.DB,
      projectId,
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
      statusFilter,
    );

    return apiSuccess(
      { rfis, count: rfis.length },
      { standard: 'EBATT-029B', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'rfis_list_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = createRfiSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid RFI input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const ownsProject = await verifyCommsProjectOwnership(
      env.DB,
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
      validation.data.projectId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', PROJECT_DENIED_MESSAGE, {
        status: 403,
        requestId,
      });
    }

    const created = await createRfiForUser(
      env.DB,
      { ...validation.data, createdBy: auth.context.userId },
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
    );
    if (!created.ok) {
      return apiError('authorization_error', PROJECT_DENIED_MESSAGE, {
        status: 403,
        requestId,
      });
    }

    return apiSuccess(
      { rfiId: created.rfiId },
      { standard: 'EBATT-029B', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'rfi_create_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
