/**
 * GET /api/v1/project-workflow/[id]/state?step=sizing
 * Returns workflow state projected for a specific tool page.
 * Auth-gated, rate-limited, user-isolated.
 *
 * EBATT-051 Sprint 1.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { getWorkflowPageState } from '@/lib/project-workflow/state-queries';
import type { AIEnv } from '@/lib/ai/provider';
import type { WorkflowStep } from '@/lib/project-workflow/schemas';
import { WORKFLOW_STEPS } from '@/lib/project-workflow/schemas';

export const dynamic = 'force-dynamic';

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  entry.count++;
  return entry.count <= RATE_LIMIT;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as Record<symbol, Record<string, unknown>>)[Symbol.for('__cloudflare-context__')];
    const env = cfCtx?.env as AIEnv | undefined;
    if (!env?.DB) {
      return apiError('internal_error', 'Database not configured', { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, { status: auth.status, requestId });
    }

    if (!checkRateLimit(auth.context.userId)) {
      return apiError('rate_limit_exceeded', 'Too many requests', { status: 429, requestId });
    }

    const { id: workflowId } = await params;
    const { searchParams } = new URL(request.url);
    const step = searchParams.get('step');

    if (!step || !WORKFLOW_STEPS.includes(step as WorkflowStep)) {
      return apiError('validation_error', `Invalid or missing step parameter. Valid: ${WORKFLOW_STEPS.join(', ')}`, { requestId });
    }

    const state = await getWorkflowPageState(env.DB, workflowId, auth.context.userId, step as WorkflowStep);
    if (!state) {
      return apiError('validation_error', 'Workflow not found', { status: 404, requestId });
    }

    return apiSuccess(state, { standard: 'workflow-page-state', requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: 'workflow_state_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
