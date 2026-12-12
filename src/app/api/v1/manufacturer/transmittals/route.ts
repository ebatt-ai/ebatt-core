/**
 * GET /api/v1/manufacturer/transmittals — List transmittals addressed to the
 * authenticated manufacturer, identified by manufacturer_profiles.id as partyId.
 *
 * Manufacturer session auth via ebatt_mfr_session cookie.
 * EBATT-029D Sprint 3.
 */
import { NextRequest } from 'next/server';
import { authenticateManufacturerRequest } from '@/lib/api/manufacturer-auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { listTransmittalsForRecipient } from '@/lib/comms';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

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

    const auth = await authenticateManufacturerRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const partyId = String(auth.context.manufacturerId);
    const transmittals = await listTransmittalsForRecipient(env.DB, partyId);

    return apiSuccess(
      { transmittals },
      { standard: 'EBATT-029D', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'manufacturer_transmittals_list_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
