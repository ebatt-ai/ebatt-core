/**
 * GET /api/v1/transmittals/t/[token]/file/[versionId] — EBATT-217 Sprint 3.
 *
 * Token-gated stream-through for a single pinned doc_versions row. Revalidates
 * the token on every call (same HMAC + rate-limit + status mapping as the
 * parent resolver route) and streams the R2 object body back with an
 * attachment content-disposition. Replaces the non-existent
 * `storage.ts::getSignedDownloadUrl` path called out in the parent plan.
 */
import { NextRequest, NextResponse } from 'next/server';
import { resolveTransmittalToken } from '@/lib/comms/transmittal-tokens';
import {
  checkRollingWindow,
  recordHit,
} from '@/lib/rate-limit/rolling-window';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
  TRANSMITTAL_TOKEN_SECRET?: string;
}

const TOKEN_IP_MAX = 60;
const TOKEN_IP_WINDOW_MS = 5 * 60 * 1000;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function resolveClientIp(request: NextRequest): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp;
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return 'unknown';
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string; versionId: string }> },
): Promise<Response> {
  const { token, versionId } = await params;

  // Rate limit (shared bucket with the resolver route).
  const ip = resolveClientIp(request);
  const rl = checkRollingWindow(
    'transmittal_token_ip',
    ip,
    TOKEN_IP_MAX,
    TOKEN_IP_WINDOW_MS,
  );
  if (!rl.allowed) {
    return NextResponse.json(
      { error: 'rate_limited' },
      {
        status: 429,
        headers: { ...NO_STORE, 'Retry-After': String(rl.retryAfterSec) },
      },
    );
  }
  recordHit('transmittal_token_ip', ip);

  const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
  if (!env?.DB || !env?.PROJECT_DOCS) {
    return NextResponse.json(
      { error: 'service_unavailable' },
      { status: 503, headers: NO_STORE },
    );
  }
  const secret = env.TRANSMITTAL_TOKEN_SECRET ?? process.env.TRANSMITTAL_TOKEN_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: 'service_unavailable' },
      { status: 503, headers: NO_STORE },
    );
  }

  const resolved = await resolveTransmittalToken(token, secret);
  if (!resolved.valid) {
    if (resolved.reason === 'malformed') {
      return NextResponse.json(
        { error: 'not_found' },
        { status: 404, headers: NO_STORE },
      );
    }
    if (resolved.reason === 'bad_signature') {
      return NextResponse.json(
        { error: 'bad_signature' },
        { status: 403, headers: NO_STORE },
      );
    }
    return NextResponse.json(
      { error: 'expired' },
      { status: 410, headers: NO_STORE },
    );
  }

  // Defence-in-depth: the versionId MUST belong to a transmittal_item
  // linked to the transmittalId encoded in the token. Prevents a valid
  // token for transmittal A from downloading a version pinned to transmittal B.
  const ownership = await env.DB
    .prepare(
      `SELECT version_id FROM transmittal_items
       WHERE transmittal_id = ? AND version_id = ?`,
    )
    .bind(resolved.payload.transmittalId, versionId)
    .first<{ version_id: string }>();
  if (!ownership) {
    return NextResponse.json(
      { error: 'not_found' },
      { status: 404, headers: NO_STORE },
    );
  }

  // Look up r2_key + filename + file_type for the pinned version.
  const version = await env.DB
    .prepare(
      `SELECT r2_key, filename, file_type FROM doc_versions WHERE id = ?`,
    )
    .bind(versionId)
    .first<{ r2_key: string; filename: string; file_type: string | null }>();
  if (!version) {
    return NextResponse.json(
      { error: 'not_found' },
      { status: 404, headers: NO_STORE },
    );
  }

  const obj = await env.PROJECT_DOCS.get(version.r2_key);
  if (!obj) {
    // Data-integrity event: doc_versions row references an R2 key that is gone.
    console.warn('[transmittal-file] r2_miss', { versionId, r2Key: version.r2_key });
    return NextResponse.json(
      { error: 'not_found' },
      { status: 404, headers: NO_STORE },
    );
  }

  const safeFilename = version.filename.replace(/"/g, '');
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': version.file_type ?? 'application/pdf',
      'Content-Disposition': `attachment; filename="${safeFilename}"`,
      'Cache-Control': 'private, max-age=900',
    },
  });
}
