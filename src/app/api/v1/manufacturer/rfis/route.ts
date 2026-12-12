/**
 * GET /api/v1/manufacturer/rfis — List RFIs on projects where the
 * authenticated manufacturer has received transmittals.
 *
 * Optional ?status= filter (OPEN, ANSWERED, CLOSED, VOID).
 * Manufacturer session auth via ebatt_mfr_session cookie.
 * EBATT-029D Sprint 3.
 */
import { NextRequest } from 'next/server';
import { authenticateManufacturerRequest } from '@/lib/api/manufacturer-auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { listRfisForParty } from '@/lib/comms';
import type { RfiStatus } from '@/lib/comms';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const VALID_RFI_STATUSES = new Set<RfiStatus>(['OPEN', 'ANSWERED', 'CLOSED', 'VOID']);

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

    const url = new URL(request.url);
    const statusParam = url.searchParams.get('status');

    let statusFilter: RfiStatus | undefined;
    if (statusParam) {
      if (!VALID_RFI_STATUSES.has(statusParam as RfiStatus)) {
        return apiError(
          'validation_error',
          `Invalid status filter. Must be one of: ${[...VALID_RFI_STATUSES].join(', ')}`,
          { status: 400, requestId },
        );
      }
      statusFilter = statusParam as RfiStatus;
    }

    const partyId = String(auth.context.manufacturerId);
    const rfis = await listRfisForParty(env.DB, partyId, statusFilter);

    return apiSuccess(
      { rfis },
      { standard: 'EBATT-029D', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'manufacturer_rfis_list_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
