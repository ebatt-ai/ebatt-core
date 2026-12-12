/**
 * POST /api/v1/transmittals/t/[token]/ack — EBATT-217 Sprint 4.
 *
 * Session-less ack endpoint. Recipient opens the emailed link, the UI posts
 * `{ recipientId, partyId, ackStatus, ackNotes? }` and the HMAC token is the
 * sole credential tying the ack to the transmittal.
 *
 * Defence-in-depth: the token payload names `transmittalId`; we verify
 * `recipientId` belongs to that transmittal before trusting the body
 * (cross-transmittal guard, same family as Sprint 3 file-stream).
 *
 * Rate limit: 30 / 5 min / IP (lower than the resolver's 60/5min because
 * acks are one-per-recipient, not browse traffic).
 *
 * Status mapping (matches resolver): malformed → 404, bad_signature → 403,
 * expired → 410, rate_limited → 429. Idempotent second ack returns 200 +
 * `alreadyAcked:true`; no duplicate DOC_APPROVED events.
 */
import { NextRequest, NextResponse } from 'next/server';
import { resolveTransmittalToken } from '@/lib/comms/transmittal-tokens';
import { ackTransmittal } from '@/lib/comms/transmittal-queries';
import { ackTransmittalSchema } from '@/lib/comms/schemas';
import { recomputeTransmittalAutoAdvance } from '@/lib/comms/auto-advance';
import {
  getLatestEventHash,
  computeEventHash,
} from '@/lib/doc-register/event-ledger';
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

const ACK_IP_MAX = 30;
const ACK_IP_WINDOW_MS = 5 * 60 * 1000;

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function resolveClientIp(request: NextRequest): string {
  const cfIp = request.headers.get('cf-connecting-ip');
  if (cfIp) return cfIp;
  const xff = request.headers.get('x-forwarded-for');
  if (xff) return xff.split(',')[0].trim();
  return 'unknown';
}

/**
 * Write a TRANSMITTAL_ACKED revision_event. Resolves tenant_id / project_id /
 * doc_id via the first APPROVE (or any) item's doc chain. Per sub-plan U-2:
 * cite the first item's doc_id when the transmittal spans multiple docs.
 */
async function writeAckedEvent(
  db: D1Database,
  transmittalId: string,
  recipientId: string,
  partyId: string,
): Promise<void> {
  const firstItem = await db
    .prepare(
      `SELECT dv.doc_id AS doc_id, dr.tenant_id AS tenant_id, dr.project_id AS project_id
       FROM transmittal_items ti
       JOIN doc_versions dv ON dv.id = ti.version_id
       JOIN doc_register dr ON dr.id = dv.doc_id
       WHERE ti.transmittal_id = ?
       LIMIT 1`,
    )
    .bind(transmittalId)
    .first<{ doc_id: string; tenant_id: string; project_id: string }>();
  if (!firstItem) return;

  const payload = JSON.stringify({ transmittalId, recipientId });
  const prevHash = await getLatestEventHash(db, firstItem.project_id);
  const eventHash = await computeEventHash(prevHash, payload);

  await db
    .prepare(
      `INSERT INTO revision_events
         (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
       VALUES (?, ?, ?, ?, 'TRANSMITTAL_ACKED', ?, ?, ?, ?)`,
    )
    .bind(
      crypto.randomUUID(),
      firstItem.tenant_id,
      firstItem.project_id,
      firstItem.doc_id,
      payload,
      partyId,
      eventHash,
      prevHash,
    )
    .run();
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const { token } = await params;

  // 1. Rate limit per IP.
  const ip = resolveClientIp(request);
  const rl = checkRollingWindow(
    'transmittal_ack_ip',
    ip,
    ACK_IP_MAX,
    ACK_IP_WINDOW_MS,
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
  recordHit('transmittal_ack_ip', ip);

  // 2. Env + secret.
  const env = (globalThis as unknown as Record<symbol, { env: Env }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
  if (!env?.DB) {
    return NextResponse.json(
      { error: 'service_unavailable' },
      { status: 503, headers: NO_STORE },
    );
  }
  const secret =
    env.TRANSMITTAL_TOKEN_SECRET ?? process.env.TRANSMITTAL_TOKEN_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: 'service_unavailable' },
      { status: 503, headers: NO_STORE },
    );
  }

  // 3. Resolve token — same status mapping as the sibling resolver route.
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

  // 4. Body parse + Zod.
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: 'invalid_json' },
      { status: 400, headers: NO_STORE },
    );
  }
  const parsed = ackTransmittalSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: 'validation_error',
        details: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
      { status: 400, headers: NO_STORE },
    );
  }

  // 5. Cross-transmittal guard — recipientId must belong to the token's
  //    transmittalId. Same family as Sprint 3 file-stream defence-in-depth.
  const recipientRow = await env.DB
    .prepare('SELECT transmittal_id FROM transmittal_recipients WHERE id = ?')
    .bind(parsed.data.recipientId)
    .first<{ transmittal_id: string }>();
  if (!recipientRow || recipientRow.transmittal_id !== resolved.payload.transmittalId) {
    return NextResponse.json(
      { error: 'recipient_transmittal_mismatch' },
      { status: 403, headers: NO_STORE },
    );
  }

  // 6. Ack — idempotent if already finalized.
  const ackResult = await ackTransmittal(env.DB, parsed.data);

  // Idempotent second-call path: ackTransmittal returns "Acknowledgment
  // already finalized" when the row is no longer PENDING. Surface 200 with
  // `alreadyAcked:true` (sub-plan §6 case 4 decision).
  if (!ackResult.success && ackResult.error === 'Acknowledgment already finalized') {
    return NextResponse.json(
      { acknowledged: true, alreadyAcked: true, autoAdvance: null },
      { status: 200, headers: NO_STORE },
    );
  }

  if (!ackResult.success) {
    return NextResponse.json(
      { error: ackResult.error ?? 'ack_failed' },
      { status: 400, headers: NO_STORE },
    );
  }

  // 7. On ACKED: write ACKED event + recompute auto-advance.
  let autoAdvance: Awaited<
    ReturnType<typeof recomputeTransmittalAutoAdvance>
  > | null = null;
  if (parsed.data.ackStatus === 'ACKED') {
    try {
      await writeAckedEvent(
        env.DB,
        resolved.payload.transmittalId,
        parsed.data.recipientId,
        parsed.data.partyId,
      );
    } catch (error) {
      console.error(
        JSON.stringify({
          event: 'transmittal_acked_event_write_failed',
          transmittalId: resolved.payload.transmittalId,
          recipientId: parsed.data.recipientId,
          error: error instanceof Error ? error.message : String(error),
        }),
      );
    }
    autoAdvance = await recomputeTransmittalAutoAdvance(
      env.DB,
      resolved.payload.transmittalId,
      parsed.data.partyId,
    );
  }

  return NextResponse.json(
    { acknowledged: true, alreadyAcked: false, autoAdvance },
    { status: 200, headers: NO_STORE },
  );
}
