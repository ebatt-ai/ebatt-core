/**
 * POST /api/v1/packages/upgrade/cover — EBATT-266 Sprint 2 (#323).
 * Attaches a CLIENT-rendered transmittal cover (00-Transmittal.pdf) to the
 * package ZIP already stored by the upgrade route. Workers-safe: only R2
 * fetch → fflate unzipSync → insert/overwrite the cover entry → zipSync →
 * R2 put to the same key. NO @react-pdf, NO renderToBuffer (that crashes on
 * CloudFlare Workers — the whole point of this spec). Idempotent: re-attaching
 * overwrites the cover entry.
 * DO NOT add `runtime = 'edge'` (opennextjs-cloudflare incompatible).
 */
import { NextRequest } from 'next/server';
import { unzipSync, zipSync } from 'fflate';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { getPackagePurchaseProject } from '@/lib/packages/queries';
import { coverAttachRequestSchema } from '@/lib/packages/schemas';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

/** The 503 guard requires only DB+PROJECT_DOCS (mirrors upgrade/route.ts). */
interface Env { DB: D1Database; PROJECT_DOCS: R2Bucket }

/** 50 MB defensive ZIP ceiling (spec §7) — reject covers that blow the bundle. */
const MAX_ZIP_BYTES = 50 * 1024 * 1024;

/** base64 → bytes (mirrors b64ToAb in upgrade/route.ts:42). */
function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const u8 = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
  return u8;
}

/** Uint8Array → exact-window ArrayBuffer for R2 put (mirrors upgrade/route.ts:234). */
function u8ToAb(u8: Uint8Array): ArrayBuffer {
  return u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength) as ArrayBuffer;
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = (globalThis as unknown as Record<symbol, { env: Env }>)[Symbol.for('__cloudflare-context__')]?.env;
    if (!env?.DB || !env?.PROJECT_DOCS) {
      return apiError('internal_error', 'Service temporarily unavailable', { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, { status: auth.status, requestId });
    }

    let raw: unknown;
    try { raw = await request.json(); } catch { return apiError('validation_error', 'Invalid JSON body', { requestId }); }
    const parsed = coverAttachRequestSchema.safeParse(raw);
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid cover-attach payload', {
        requestId, details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })) },
      });
    }
    const purchaseId = Number(parsed.data.purchaseId);

    // Resolve the purchase's project, scoped to the caller (own-purchase only).
    const purchase = await getPackagePurchaseProject(env.DB, auth.context.userId, purchaseId);
    if (!purchase) {
      return apiError('validation_error', 'Package purchase not found', { status: 404, requestId });
    }
    const { projectId } = purchase;

    // Tenant boundary: package_purchases has no tenant_id, so enforce it on the
    // resolved project (matches upgrade/route.ts:103).
    if (!(await verifyProjectContextOwnership(env.DB, auth.context.tenantId, projectId, auth.context.userId))) {
      return apiError('authorization_error', 'Project not found or access denied', { status: 403, requestId });
    }

    // Same key shape the upgrade route stored under (route.ts:233). purchaseId is
    // Number()-coerced above so `${purchaseId}` matches Sprint 1's `${result.purchaseId}`.
    const r2Key = `packages/${projectId}/${purchaseId}.zip`;
    const obj = await env.PROJECT_DOCS.get(r2Key);
    if (!obj) {
      return apiError('validation_error', 'Package archive not found', { status: 404, requestId });
    }

    const zipBytes = new Uint8Array(await obj.arrayBuffer());
    const entries = unzipSync(zipBytes);
    const coverBytes = b64ToBytes(parsed.data.coverBase64);

    // Defensive bundle-size guard: reject if adding/replacing the cover pushes the
    // (uncompressed) total past the ceiling. Skip any existing cover so a re-attach
    // is measured against the replacement, not the sum.
    let total = coverBytes.byteLength;
    for (const [name, bytes] of Object.entries(entries)) {
      if (name === '00-Transmittal.pdf') continue;
      total += bytes.byteLength;
    }
    if (total > MAX_ZIP_BYTES) {
      return apiError('validation_error', 'Cover exceeds package size limit', { status: 413, requestId });
    }

    // Insert/overwrite → idempotent re-attach.
    entries['00-Transmittal.pdf'] = coverBytes;
    const out = zipSync(entries);
    await env.PROJECT_DOCS.put(r2Key, u8ToAb(out), {
      httpMetadata: { contentType: 'application/zip' },
    });

    return apiSuccess({ attached: true }, { status: 200, requestId, standard: 'EBATT-266' });
  } catch (err) {
    console.error(JSON.stringify({ event: 'packages_upgrade_cover_error', requestId, error: err instanceof Error ? err.message : String(err) }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
