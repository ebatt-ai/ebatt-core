/**
 * EBATT-312 Sprint 3 — POST /api/v1/projects/[id]/drawings/dxf (§4.4).
 *
 * Thin authenticated consumer of the Sprint-1/2 DXF serializer: validates the
 * posted room plan (the SAME `roomSchema` the sibling drawings routes parse —
 * `../_shared.ts`), confirms the caller owns the project within their tenant,
 * and returns the AutoCAD R12 ASCII document as a raw-text attachment.
 * Browser-free by design — DXF is plain text, so the Worker serializes it
 * directly (unlike the PDF sheets, whose `renderToBuffer` cannot run on
 * Workers and must render client-side). ONLY the 200 body is raw DXF text;
 * every error keeps the `apiError` JSON envelope.
 */
import { z } from 'zod';
import { NextRequest } from 'next/server';
import { apiError } from '@/lib/api/response';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { roomPlanToDxf } from '@/lib/drawings/dxf-serializer';
import { roomSchema } from '../_shared';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

/** DXF output scales linearly with cabinets; roomSchema is unbounded (§7). */
const MAX_DXF_CABINETS = 500;
const requestSchema = z.object({ room: roomSchema });

interface RouteEnv {
  DB: D1Database;
}

function readEnv(): RouteEnv | undefined {
  return (globalThis as unknown as Record<symbol, { env: RouteEnv }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const env = readEnv();
  if (!env?.DB) {
    return apiError('internal_error', 'Service temporarily unavailable', { status: 503 });
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError('authentication_error', auth.error, { status: auth.status });
  }

  const { id } = await params;
  const { tenantId, userId } = auth.context;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return apiError('validation_error', 'Invalid JSON body', { status: 400 });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return apiError('validation_error', 'Invalid request body', {
      status: 400,
      details: { issues: parsed.error.issues },
    });
  }

  // Cheap cap BEFORE the DB hit (§4.4 order).
  if (parsed.data.room.cabinets.length > MAX_DXF_CABINETS) {
    return apiError('validation_error', `Too many cabinets (max ${MAX_DXF_CABINETS})`, {
      status: 400,
    });
  }

  try {
    // Tenant- AND owner-scoped existence check → one 404 for cross-tenant,
    // unowned and absent projects alike (no leak). #990: mirrors the save
    // route's EBATT-505 predicate, narrowed to `id` only.
    const project = await env.DB.prepare(
      `SELECT id FROM project_contexts WHERE id = ? AND tenant_id = ? AND user_id = ?`,
    )
      .bind(id, tenantId, userId)
      .first<{ id: string }>();
    if (!project) {
      return apiError('validation_error', 'Project not found', { status: 404 });
    }

    const dxf = roomPlanToDxf(parsed.data.room);
    return new Response(dxf, {
      status: 200,
      headers: {
        'Content-Type': 'application/dxf; charset=utf-8',
        'Content-Disposition': `attachment; filename="floor-plan-${id}.dxf"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'drawings_dxf_error',
        projectId: id,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError('internal_error', 'Failed to generate DXF', { status: 500 });
  }
}
