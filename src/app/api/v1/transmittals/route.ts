/**
 * GET /api/v1/transmittals?projectId=X — List transmittals for a project.
 * POST /api/v1/transmittals — Create a new transmittal with items + recipients.
 *
 * Auth-gated. Project ownership enforced by the comms project gate (src/lib/comms/project-gate.ts).
 * EBATT-029B Sprint 3.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import {
  listTransmittals,
  createTransmittal,
  getTransmittal,
  listTransmittalsQuerySchema,
  createTransmittalSchema,
} from '@/lib/comms';
import { verifyCommsProjectOwnership } from '@/lib/comms/project-gate';
import {
  dispatchTransmittalEmail,
  type PerRecipientResult,
} from '@/lib/comms/email-dispatch';
import {
  getLatestEventHash,
  computeEventHash,
} from '@/lib/doc-register/event-ledger';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  RESEND_API_KEY?: string;
  TRANSMITTAL_TOKEN_SECRET?: string;
}

const DEFAULT_BASE_URL = 'https://ebatt.ai';
/**
 * Single denial literal for every project-authorization refusal in this route
 * (GET gate, POST route gate, POST query-layer gate — EBATT-506). One constant
 * so the sources cannot drift into an EBATT-499 AC#2 discriminator.
 */
const PROJECT_DENIED_MESSAGE = 'Project not found or access denied';
const INVALID_RECIPIENT_MESSAGE = 'One or more recipients are not valid for this transmittal';
let _dispatchMisconfigLogged = false;

/**
 * Write a per-recipient TRANSMITTAL_DISPATCHED or TRANSMITTAL_DISPATCH_FAILED
 * revision_event. Uses the same hash-chain pattern as auto-advance.ts.
 * Non-fatal: failures are logged and swallowed (audit-only best-effort).
 */
async function writeDispatchEvent(
  db: D1Database,
  params: {
    projectId: string;
    tenantId: string;
    docId: string;
    transmittalId: string;
    result: PerRecipientResult;
    actorId: string;
  },
): Promise<void> {
  const eventType =
    params.result.status === 'sent'
      ? 'TRANSMITTAL_DISPATCHED'
      : params.result.status === 'failed'
        ? 'TRANSMITTAL_DISPATCH_FAILED'
        : null;
  if (!eventType) return; // skipped_portal: no event.

  try {
    const payload = JSON.stringify({
      transmittalId: params.transmittalId,
      recipientId: params.result.recipientId,
      status: params.result.status,
      ...(params.result.status === 'sent'
        ? { emailProviderMessageId: params.result.emailProviderMessageId }
        : {}),
      ...(params.result.status === 'failed'
        ? {
            error: params.result.error,
            ...(params.result.httpStatus !== undefined
              ? { httpStatus: params.result.httpStatus }
              : {}),
          }
        : {}),
    });
    const prevHash = await getLatestEventHash(db, params.projectId);
    const eventHash = await computeEventHash(prevHash, payload);
    await db
      .prepare(
        `INSERT INTO revision_events
           (id, tenant_id, project_id, doc_id, event_type, payload, actor_id, event_hash, prev_event_hash)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .bind(
        crypto.randomUUID(),
        params.tenantId,
        params.projectId,
        params.docId,
        eventType,
        payload,
        params.actorId,
        eventHash,
        prevHash,
      )
      .run();
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'transmittal_dispatch_event_write_failed',
        transmittalId: params.transmittalId,
        recipientId: params.result.recipientId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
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

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const projectId = request.nextUrl.searchParams.get('projectId');
    const queryValidation = listTransmittalsQuerySchema.safeParse({ projectId });
    if (!queryValidation.success) {
      return apiError('validation_error', 'projectId query parameter is required', {
        requestId,
      });
    }

    const ownsProject = await verifyCommsProjectOwnership(
      env.DB,
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
      queryValidation.data.projectId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', PROJECT_DENIED_MESSAGE, {
        status: 403,
        requestId,
      });
    }

    const transmittals = await listTransmittals(env.DB, queryValidation.data.projectId);

    return apiSuccess(
      { transmittals, count: transmittals.length },
      { standard: 'EBATT-029B', requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'transmittals_list_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}

export async function POST(request: NextRequest): Promise<Response> {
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

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, {
        status: auth.status,
        requestId,
      });
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const validation = createTransmittalSchema.safeParse(body);
    if (!validation.success) {
      return apiError('validation_error', 'Invalid transmittal input', {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    const ownsProject = await verifyCommsProjectOwnership(
      env.DB,
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
      validation.data.projectId,
    );
    if (!ownsProject) {
      return apiError('authorization_error', PROJECT_DENIED_MESSAGE, {
        status: 403,
        requestId,
      });
    }

    const created = await createTransmittal(
      env.DB,
      { ...validation.data, issuedBy: auth.context.userId },
      { userId: auth.context.userId, tenantId: auth.context.tenantId },
    );
    if (!created.ok) {
      return created.reason === 'PROJECT_NOT_FOUND'
        ? apiError('authorization_error', PROJECT_DENIED_MESSAGE, { status: 403, requestId })
        : apiError('validation_error', INVALID_RECIPIENT_MESSAGE, { requestId });
    }
    const transmittalId = created.transmittalId;

    // Resolve secrets for email dispatch. Missing secrets → skip dispatch
    // and log once per cold-start (Sprint 3 Turnstile fallback F2 pattern).
    const resendApiKey = env.RESEND_API_KEY ?? process.env.RESEND_API_KEY;
    const tokenSecret =
      env.TRANSMITTAL_TOKEN_SECRET ?? process.env.TRANSMITTAL_TOKEN_SECRET;

    let emailDispatch: PerRecipientResult[] = [];
    if (!resendApiKey || !tokenSecret) {
      if (!_dispatchMisconfigLogged) {
        console.error(
          JSON.stringify({
            event: 'email_dispatch_misconfigured',
            hasResendApiKey: Boolean(resendApiKey),
            hasTokenSecret: Boolean(tokenSecret),
          }),
        );
        _dispatchMisconfigLogged = true;
      }
    } else {
      // Re-fetch to get assigned recipient IDs + transmittal_no.
      const transmittal = await getTransmittal(env.DB, transmittalId);
      if (transmittal) {
        const dispatchResult = await dispatchTransmittalEmail(env.DB, {
          transmittalId,
          transmittalNo: transmittal.transmittalNo,
          subject: transmittal.subject,
          purposeCode: transmittal.purposeCode,
          recipients: transmittal.recipients.map((r) => ({
            recipientId: r.id,
            partyId: r.partyId,
            deliveryMethod: r.deliveryMethod,
          })),
          tokenSecret,
          resendApiKey,
          baseUrl: DEFAULT_BASE_URL,
        });
        emailDispatch = dispatchResult.results;

        // Write per-recipient audit events. First item resolves the doc
        // chain for tenant_id + doc_id citation (sub-plan U-2: cite the
        // first item's doc when transmittal spans multiple docs).
        const firstItem = transmittal.items[0];
        if (firstItem) {
          const docChain = await env.DB
            .prepare(
              `SELECT dv.doc_id AS doc_id, dr.tenant_id AS tenant_id, dr.project_id AS project_id
               FROM doc_versions dv
               JOIN doc_register dr ON dr.id = dv.doc_id
               WHERE dv.id = ?
               LIMIT 1`,
            )
            .bind(firstItem.versionId)
            .first<{ doc_id: string; tenant_id: string; project_id: string }>();
          if (docChain) {
            for (const result of dispatchResult.results) {
              await writeDispatchEvent(env.DB, {
                projectId: docChain.project_id,
                tenantId: docChain.tenant_id,
                docId: docChain.doc_id,
                transmittalId,
                result,
                actorId: auth.context.userId,
              });
            }
          }
        }
      }
    }

    return apiSuccess(
      { transmittalId, emailDispatch },
      { standard: 'EBATT-217', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'transmittal_create_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
