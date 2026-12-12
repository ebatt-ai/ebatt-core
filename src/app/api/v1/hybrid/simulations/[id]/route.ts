/**
 * GET    /api/v1/hybrid/simulations/[id] — Get simulation detail
 * DELETE /api/v1/hybrid/simulations/[id] — Delete simulation + R2 data
 *
 * PUBLIC — no login required (2f0c278b). Auth is OPTIONAL on both handlers, but it
 * does a different job in each:
 *   GET    — auth decides how much of the row the caller may see (#618):
 *              - lead-capture PII (contactEmail/Name/Company/Phone) → authenticated owner only
 *              - ?download=true full R2 output                      → owner only
 *            Everything else (topology, summary, status) is public, which is what
 *            makes the anonymous calculator flow work.
 *   DELETE — auth decides WHETHER the write happens: the resolved scope is passed
 *            to deleteSimulation, which requires the org write rule (a `viewer` or
 *            another org deletes nothing) or, for a signed-out caller,
 *            `user_id = 'anonymous'`. (The residual anonymous→anonymous delete is
 *            out of scope and recorded on #618.)
 * EBATT-101 Sprint 2; hardened by EBATT-391 Sprint 2; header corrected Sprint 7.
 */

import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import {
  getSimulation,
  deleteSimulation,
} from '@/lib/hybrid-calculator/queries';
import {
  retrieveSimulationOutput,
  deleteSimulationOutput,
} from '@/lib/hybrid-calculator/storage';
import { getCloudflareEnv, isLocalDev, DEV_MODE_MESSAGE } from '@/lib/cloudflare-env';
import { projectScope, type ProjectScopeInput } from '@/lib/data/project-scope';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  WORKFLOW_OUTPUTS: R2Bucket;
}

interface RouteContext {
  params: Promise<{ id: string }>;
}

// ── GET ─────────────────────────────────────────────────────────────────────

export async function GET(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB || !env?.WORKFLOW_OUTPUTS) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  const { id } = await context.params;

  // #618 — optional auth, mirroring the sibling POST/DELETE handlers. An
  // unauthenticated caller resolves to the shared 'anonymous' id.
  const auth = await authenticateRequest(request, env).catch(() => null);
  const requesterId = (auth && auth.success) ? auth.context.userId : 'anonymous';

  try {
    const simulation = await getSimulation(env.DB, id);
    if (!simulation) {
      return apiError('validation_error', 'Simulation not found', { status: 404 });
    }

    // Two DELIBERATELY different predicates — see EBATT-391 §2.2.
    // `isOwner` keeps the anonymous download flow working ('anonymous' matches
    // 'anonymous'); `isAuthenticatedOwner` is stricter because that same match
    // would otherwise hand one anonymous caller another's contact details.
    const isOwner = simulation.userId === requesterId;
    const isAuthenticatedOwner =
      auth !== null && auth.success && simulation.userId === auth.context.userId;

    const visible = isAuthenticatedOwner
      ? simulation
      : {
          ...simulation,
          contactEmail: null,
          contactName: null,
          contactCompany: null,
          contactPhone: null,
        };

    // Check if full output download is requested
    const url = new URL(request.url);
    const wantDownload = url.searchParams.get('download') === 'true';

    if (isOwner && wantDownload && simulation.status === 'completed') {
      // Fetch r2_key from raw D1 row (not on mapped HybridSimulation interface)
      const row = await env.DB
        .prepare('SELECT r2_key FROM hybrid_simulations WHERE id = ?')
        .bind(id)
        .first<{ r2_key: string | null }>();

      if (row?.r2_key) {
        const output = await retrieveSimulationOutput(env.WORKFLOW_OUTPUTS, row.r2_key);
        return apiSuccess(
          { ...visible, output },
          { standard: 'EBATT-101' },
        );
      }
    }

    return apiSuccess({ simulation: visible }, { standard: 'EBATT-101' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Failed to retrieve simulation: ${msg}`, { status: 500 });
  }
}

// ── DELETE ───────────────────────────────────────────────────────────────────

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
): Promise<Response> {
  const env = getCloudflareEnv<Env>();
  if (!env?.DB || !env?.WORKFLOW_OUTPUTS) {
    return apiError('internal_error', isLocalDev() ? DEV_MODE_MESSAGE : 'Service temporarily unavailable', { status: 503 });
  }

  const { id } = await context.params;

  // Auth (optional — for ownership filtering)
  const auth = await authenticateRequest(request, env).catch(() => null);
  const who: ProjectScopeInput = auth && auth.success ? projectScope(auth.context) : 'anonymous';

  try {
    const { deleted, r2Key } = await deleteSimulation(env.DB, id, who);

    if (!deleted) {
      return apiError('validation_error', 'Simulation not found or not owned by you', { status: 404 });
    }

    // Best-effort R2 cleanup
    if (r2Key) {
      await deleteSimulationOutput(env.WORKFLOW_OUTPUTS, r2Key);
    }

    return apiSuccess({ deleted: true }, { standard: 'EBATT-101' });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    return apiError('internal_error', `Failed to delete simulation: ${msg}`, { status: 500 });
  }
}
