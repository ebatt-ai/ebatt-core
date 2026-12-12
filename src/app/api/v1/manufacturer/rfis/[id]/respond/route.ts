/**
 * POST /api/v1/manufacturer/rfis/[id]/respond — Respond to an RFI
 * as a manufacturer. Manufacturer-auth version of POST /api/v1/rfis/[id]/respond.
 *
 * Uses manufacturer session auth (ebatt_mfr_session cookie).
 * Creates a thread message and records the RFI response.
 * The respondedByPartyId is derived from the authenticated manufacturer context.
 *
 * MT_BF_2 (EBATT-638): the responder must be a transmittal recipient on the
 * RFI's project; a non-party gets the same 404 an unknown RFI id returns.
 *
 * EBATT-029D Sprint 3 (Fallback B: manufacturer-scoped POST route).
 */
import { NextRequest } from 'next/server';
import { authenticateManufacturerRequest } from '@/lib/api/manufacturer-auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { getRfi, respondToRfi, postMessage } from '@/lib/comms';
import { isPartyToRfiProject } from '@/lib/comms/transmittal-authz';
import type { D1Database } from '@/lib/cloudflare-types';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
}

const respondSchema = z.object({
  body: z.string().min(1, 'Response body is required'),
  responseStatus: z.enum(['OFFICIAL', 'DRAFT', 'SUPERSEDED']).optional(),
});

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

    const { id: rfiId } = await params;
    if (!rfiId) {
      return apiError('validation_error', 'RFI ID is required', {
        requestId,
      });
    }

    let rawBody: unknown;
    try {
      rawBody = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = respondSchema.safeParse(rawBody);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid response input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    // Fetch the RFI to get its threadId and projectId
    const rfi = await getRfi(env.DB, rfiId);
    if (!rfi) {
      return apiError('validation_error', 'RFI not found', {
        status: 404,
        requestId,
      });
    }

    const partyId = String(auth.context.manufacturerId);

    // MT_BF_2 (BF-2/R5): only a party to the RFI's project may answer it — the
    // transmittal-recipient rule listRfisForParty already applies to the vendor
    // RFI list. Refuse BEFORE any write, with the SAME body an unknown id
    // returns, so a non-party learns nothing about which RFIs exist.
    if (!(await isPartyToRfiProject(env.DB, rfi.projectId, partyId))) {
      return apiError('validation_error', 'RFI not found', {
        status: 404,
        requestId,
      });
    }

    // Post the response message to the RFI thread
    const messageId = await postMessage(env.DB, {
      threadId: rfi.threadId,
      projectId: rfi.projectId,
      direction: 'INBOUND',
      channel: 'PORTAL',
      fromPartyId: partyId,
      body: validation.data.body,
      createdBy: auth.context.manufacturerUserId,
    });

    // Record the RFI response (auto-transitions OPEN → ANSWERED)
    const result = await respondToRfi(env.DB, {
      rfiId,
      messageId,
      respondedByPartyId: partyId,
      responseStatus: validation.data.responseStatus,
    });

    if (!result.success) {
      return apiError('validation_error', result.error ?? 'Response failed', {
        requestId,
      });
    }

    return apiSuccess(
      { responseId: result.responseId, messageId },
      { standard: 'EBATT-029D', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'manufacturer_rfi_respond_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
