/**
 * POST /api/v1/expert-requests — Submit an expert review request (EBATT-225 Sprint 2).
 *
 * Auth-gated. Project ownership enforced via project_contexts.user_id (FK
 * target of expert_requests.project_context_id). Debits 5 credits, inserts
 * a pending row + a placeholder doc_register row (S0, EXPERT_ADVICE), and
 * fires a "new request" Resend notification to env.EXPERT_NOTIFICATION_EMAIL
 * if configured. Missing env var is a degraded-but-non-blocking outcome —
 * the request is still created (per spec §11.2 / known issue 2).
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { verifyProjectContextOwnership } from '@/lib/doc-register/ownership';
import { createExpertRequest } from '@/lib/expert/queries';
import { sendResendEmail } from '@/lib/comms/resend';
import {
  EXPERT_QUESTION_MIN_CHARS,
  EXPERT_QUESTION_MAX_CHARS,
} from '@/lib/expert/types';
import type { D1Database } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface Env {
  DB: D1Database;
  RESEND_API_KEY?: string;
  EXPERT_NOTIFICATION_EMAIL?: string;
}

const createBodySchema = z.object({
  projectId: z.string().min(1),
  questionBody: z.string().min(EXPERT_QUESTION_MIN_CHARS).max(EXPERT_QUESTION_MAX_CHARS),
  includeChatTranscript: z.boolean().optional(),
});

const FROM_ADDRESS = 'eBatt.ai <noreply@ebatt.ai>';

async function dispatchExpertNotification(
  env: Env,
  args: { kind: 'new_request'; expertRequestId: string; questionExcerpt: string },
): Promise<void> {
  if (!env.EXPERT_NOTIFICATION_EMAIL || !env.RESEND_API_KEY) {
    console.warn(
      JSON.stringify({
        event: 'expert_notification_skipped',
        reason: !env.EXPERT_NOTIFICATION_EMAIL ? 'no_recipient_env_var' : 'no_resend_api_key',
        expertRequestId: args.expertRequestId,
      }),
    );
    return;
  }

  try {
    await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: FROM_ADDRESS,
        to: env.EXPERT_NOTIFICATION_EMAIL,
        subject: `[Expert Queue] New review request ${args.expertRequestId}`,
        text: `A new expert review request has been submitted.\n\nID: ${args.expertRequestId}\nExcerpt: ${args.questionExcerpt}\n\nOpen /expert-queue to claim it.`,
      }),
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'expert_notification_dispatch_failed',
        expertRequestId: args.expertRequestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}

async function dispatchSubmitterConfirmation(
  env: Env,
  args: { submitterEmail: string; expertRequestId: string; questionExcerpt: string },
): Promise<void> {
  if (!env.RESEND_API_KEY) {
    console.warn(
      JSON.stringify({
        event: 'expert_submitter_confirmation_skipped',
        reason: 'no_resend_api_key',
        expertRequestId: args.expertRequestId,
      }),
    );
    return;
  }

  const sent = await sendResendEmail({
    apiKey: env.RESEND_API_KEY,
    from: FROM_ADDRESS,
    to: args.submitterEmail,
    subject: 'We received your expert review request',
    text:
      `Thanks — we have received your expert review request and our team will respond shortly.\n\n` +
      `Reference: ${args.expertRequestId}\n` +
      `Your question (excerpt): ${args.questionExcerpt}\n\n` +
      `You will get an email when an expert replies.\n\n— eBatt.ai`,
  });

  if (!sent) {
    console.warn(
      JSON.stringify({
        event: 'expert_submitter_confirmation_failed',
        expertRequestId: args.expertRequestId,
      }),
    );
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for('__cloudflare-context__')]?.env as Env;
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

    const parsed = createBodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', 'Invalid request body', {
        requestId,
        details: {
          issues: parsed.error.issues.map((i) => ({
            path: i.path.join('.'),
            message: i.message,
          })),
        },
      });
    }

    // Ownership scoped by tenant — non-existence and cross-tenant both map
    // to 404 (no existence leak per spec §8.3).
    const owns = await verifyProjectContextOwnership(
      env.DB,
      auth.context.tenantId,
      parsed.data.projectId,
      auth.context.userId,
    );
    if (!owns) {
      return apiError('validation_error', 'project_not_found', {
        status: 404,
        requestId,
      });
    }

    const result = await createExpertRequest(env, {
      tenantId: auth.context.tenantId,
      userId: auth.context.userId,
      projectContextId: parsed.data.projectId,
      questionBody: parsed.data.questionBody,
      includeChatTranscript: parsed.data.includeChatTranscript,
    });

    if (!result.ok) {
      return apiError('validation_error', 'insufficient_credits', {
        status: 402,
        requestId,
        details: {
          code: 'insufficient_credits',
          creditsRemaining: result.creditsRemaining,
        },
      });
    }

    await Promise.all([
      dispatchExpertNotification(env, {
        kind: 'new_request',
        expertRequestId: result.expertRequestId,
        questionExcerpt: parsed.data.questionBody.slice(0, 140),
      }),
      dispatchSubmitterConfirmation(env, {
        submitterEmail: auth.context.email,
        expertRequestId: result.expertRequestId,
        questionExcerpt: parsed.data.questionBody.slice(0, 140),
      }),
    ]);

    return apiSuccess(
      {
        expertRequestId: result.expertRequestId,
        docRegisterPlaceholderId: result.docRegisterPlaceholderId,
        creditsCharged: result.creditsCharged,
        creditsRemaining: result.creditsRemaining,
      },
      { standard: 'EBATT-225', requestId, status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: 'expert_request_create_error',
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError('internal_error', 'An unexpected error occurred', {
      requestId,
    });
  }
}
