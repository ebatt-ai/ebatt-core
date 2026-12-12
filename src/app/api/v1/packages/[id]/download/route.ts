/**
 * GET /api/v1/packages/[id]/download?token=... — EBATT-215 Sprint 3.
 *
 * HMAC-token-gated ZIP download for a package purchase. No session auth —
 * the HMAC token IS the auth (matches existing /api/download/[token] pattern).
 * Defence-in-depth: the route-param `id` must match the token's fileKey
 * suffix `/{id}.zip` so a token leaked for one purchase cannot be used with
 * a different purchase ID in the URL.
 *
 * DO NOT add `export const runtime = 'edge'` — opennextjs-cloudflare incompatible.
 */
import { NextRequest, NextResponse } from 'next/server';
import { verifyDownloadToken } from '@/lib/delivery/pdf-storage';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;

  const token = request.nextUrl.searchParams.get('token');
  if (!token) {
    return NextResponse.json({ error: 'Missing token' }, { status: 400 });
  }

  const { fileKey, isValid } = verifyDownloadToken(token);
  if (!isValid) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  // Defence-in-depth: reject token/route mismatch.
  if (!fileKey.endsWith(`/${id}.zip`)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
  if (!env?.PROJECT_DOCS) {
    return NextResponse.json({ error: 'Storage not configured' }, { status: 503 });
  }

  const obj = await env.PROJECT_DOCS.get(fileKey);
  if (!obj) {
    return NextResponse.json({ error: 'Not found' }, { status: 404 });
  }

  return new Response(obj.body, {
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': `attachment; filename="package-${id}.zip"`,
      'Cache-Control': 'private, no-store',
      'X-Build-Version': 'EBATT-215',
    },
  });
}
