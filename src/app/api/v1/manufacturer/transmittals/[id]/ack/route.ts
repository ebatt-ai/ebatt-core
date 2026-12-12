/**
 * POST /api/v1/manufacturer/transmittals/[id]/ack — Acknowledge a transmittal
 * as a manufacturer. Manufacturer-auth version of POST /api/v1/transmittals/[id]/ack.
 *
 * Uses manufacturer session auth (ebatt_mfr_session cookie).
 * The partyId is derived from the authenticated manufacturer context,
 * not from the request body — prevents cross-party acknowledgment.
 *
 * EBATT-029D Sprint 3 (Fallback B: manufacturer-scoped POST route).
 */
import { NextRequest } from 'next/server';
import { authenticateManufacturerRequest } from '@/lib/api/manufacturer-auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { ackTransmittal, ackTransmittalSchema } from '@/lib/comms';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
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

    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const { id: transmittalId } = await params;
    if (!transmittalId) {
      return apiError('validation_error', 'Transmittal ID is required', {
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    // Override partyId with authenticated manufacturer identity
    const partyId = String(auth.context.manufacturerId);
    const input = { ...(body as Record<string, unknown>), partyId };

    const validation = ackTransmittalSchema.safeParse(input);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid acknowledgment input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const result = await ackTransmittal(env.DB, {
      recipientId: validation.data.recipientId,
      partyId: validation.data.partyId,
      ackStatus: validation.data.ackStatus,
      ackNotes: validation.data.ackNotes,
    });

    if (!result.success) {
      return apiError('validation_error', result.error ?? 'Acknowledgment failed', {
        requestId,
      });
    }

    return apiSuccess(
      { acknowledged: true },
      { standard: 'EBATT-029D', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'manufacturer_transmittal_ack_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
