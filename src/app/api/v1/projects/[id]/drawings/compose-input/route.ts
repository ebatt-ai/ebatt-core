/**
 * GET /api/v1/projects/[id]/drawings/compose-input — EBATT-672 Sprint 3.
 *
 * Returns the R2-persisted `ComposeDrawingSetInput` (`drawing-inputs/{projectId}/{inputsHash}.json`,
 * written best-effort by the P07 drawings route) for the caller's OWN project, so the BROWSER
 * package-upgrade modal can render the composed drawing sheets (FLOOR / ELEVATION_2D / FLOOR3D)
 * instead of the legacy placeholder layouts. This route renders nothing: `@react-pdf/renderer`
 * compiles WebAssembly at runtime, which Workers forbid (#1834).
 *
 * One 404 answers every way the input can be absent — unowned project, no `drawingSet`, and a
 * missing/corrupt R2 object — so the route never says whether someone else's project exists.
 *
 * DO NOT add `runtime = 'edge'` (opennextjs-cloudflare incompatible).
 */
import { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/api/response';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { getProjectContext } from '@/lib/project-context/queries';
import { loadDrawingComposeInput } from '@/lib/packages/drawing-source';
import { getSelectedBatteryReviewStatus } from '@/lib/batteries/review-status-lookup';
import type { ComposeDrawingSetInput } from '@/lib/drawings/sheet-composer';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface RouteEnv {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

function readEnv(): RouteEnv | undefined {
  return (globalThis as unknown as Record<symbol, { env: RouteEnv }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
}

const NO_INPUT = 'No persisted drawing input';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  const env = readEnv();
  if (!env?.DB || !env?.PROJECT_DOCS) {
    return apiError('internal_error', 'Service temporarily unavailable', { status: 503, requestId });
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError('authentication_error', auth.error, { status: auth.status, requestId });
  }

  const { id } = await params;
  try {
    const owns = await verifyProjectContextOwnership(
      env.DB,
      auth.context.tenantId,
      id,
      auth.context.userId,
    );
    if (!owns) {
      return apiError('validation_error', 'Project not found', { status: 404, requestId });
    }

    const ctx = await getProjectContext(env.DB, id, auth.context.userId);
    const inputsHash = ctx?.drawingSet?.inputsHash;
    if (typeof inputsHash !== 'string' || inputsHash.length === 0) {
      return apiError('validation_error', NO_INPUT, { status: 404, requestId });
    }

    const composeInput = await loadDrawingComposeInput(env.PROJECT_DOCS, id, inputsHash);
    if (!composeInput) {
      return apiError('validation_error', NO_INPUT, { status: 404, requestId });
    }

    // EBATT-719 (A2, §4.7): the persisted input names the status of ITS save; replace it with a read
    // made now, and keep `inputsHash` — it identifies which persisted input was loaded (the upgrade
    // never re-hashes it). A null state omits the key, never null (hash invariant §4.6).
    const { batteryReviewStatus: _stored, ...rest } = composeInput;
    const batteryReviewStatus = await getSelectedBatteryReviewStatus(
      env,
      auth.context.tenantId,
      ctx?.selectedBattery?.batteryId,
    );
    const current: ComposeDrawingSetInput = batteryReviewStatus
      ? { ...rest, batteryReviewStatus }
      : rest;

    return apiSuccess(
      { composeInput: current, inputsHash },
      {
        standard: 'EBATT-672',
        requestId,
        responseTimeMs: Math.round(performance.now() - startTime),
      },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'drawing_compose_input_read_failed',
        requestId,
        projectId: id,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
