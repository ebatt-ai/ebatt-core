/**
 * GET /api/v1/transmittals/t/[token] — EBATT-217 Sprint 3.
 *
 * Session-less token-gated transmittal resolver. Recipients open the emailed
 * link in any browser; the HMAC token is the sole credential.
 *
 * Rate limit: 60 requests / 5 min / IP (token-fishing deterrent). Status
 * mapping: malformed → 404, bad_signature → 403, expired → 410, valid → 200.
 *
 * Response (200) shape:
 * { transmittal: {...}, items: [...], downloadUrls: [{ versionId, url, filename }] }
 *
 * Per-item URLs point at the sibling file-stream sub-route
 * `/api/v1/transmittals/t/[token]/file/[versionId]`. r2_key is NOT included
 * in the response (info-leak prevention).
 */
import { NextRequest, NextResponse } from 'next/server';
import { resolveTransmittalToken } from '@/lib/comms/transmittal-tokens';
import { getTransmittal } from '@/lib/comms/transmittal-queries';
import {
  checkRollingWindow,
  recordHit,
} from '@/lib/rate-limit/rolling-window';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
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
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;

  // 1. Rate limit per IP (count attempts, not just successes).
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
        headers: {
          ...NO_STORE,
          'Retry-After': String(rl.retryAfterSec),
        },
      },
    );
  }
  recordHit('transmittal_token_ip', ip);

  // 2. Cloudflare env access.
  const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
  if (!env?.DB) {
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

  // 3. Resolve token.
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
    // expired
    return NextResponse.json(
      { error: 'expired' },
      { status: 410, headers: NO_STORE },
    );
  }

  // 4. Load transmittal + items + recipients.
  const transmittal = await getTransmittal(env.DB, resolved.payload.transmittalId);
  if (!transmittal) {
    // Token is valid but transmittal was deleted — treat as not found.
    return NextResponse.json(
      { error: 'not_found' },
      { status: 404, headers: NO_STORE },
    );
  }

  // 5. Fetch per-item doc_versions metadata (filename, file_type).
  //    Only for the pinned version_id — do NOT expose r2_key.
  const versionIds = transmittal.items.map((it) => it.versionId);
  const downloadUrls: Array<{ versionId: string; url: string; filename: string }> = [];

  if (versionIds.length > 0) {
    const placeholders = versionIds.map(() => '?').join(',');
    const { results } = await env.DB
      .prepare(
        `SELECT id, filename FROM doc_versions WHERE id IN (${placeholders})`,
      )
      .bind(...versionIds)
      .all<{ id: string; filename: string }>();
    const rows = results ?? [];
    const byId = new Map(rows.map((r) => [r.id, r.filename]));
    for (const versionId of versionIds) {
      const filename = byId.get(versionId) ?? `document-${versionId}.pdf`;
      downloadUrls.push({
        versionId,
        url: `/api/v1/transmittals/t/${encodeURIComponent(token)}/file/${encodeURIComponent(versionId)}`,
        filename,
      });
    }
  }

  return NextResponse.json(
    {
      transmittal: {
        id: transmittal.id,
        transmittalNo: transmittal.transmittalNo,
        subject: transmittal.subject,
        purposeCode: transmittal.purposeCode,
        issuedAt: transmittal.issuedAt,
        dueAckAt: transmittal.dueAckAt,
      },
      items: transmittal.items.map((it) => ({
        id: it.id,
        versionId: it.versionId,
        requiredAction: it.requiredAction,
      })),
      downloadUrls,
    },
    { status: 200, headers: NO_STORE },
  );
}
