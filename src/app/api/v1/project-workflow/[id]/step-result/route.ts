/**
 * POST /api/v1/project-workflow/[id]/step-result
 * Tool pages report step completion with result data.
 * Auth-gated, rate-limited, user-isolated.
 *
 * EBATT-051 Sprint 1.
 */
import { NextRequest } from 'next/server';
import { z } from 'zod';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { updateStepResult } from '@/lib/project-workflow/state-queries';
import type { AIEnv } from '@/lib/ai/provider';
import type { WorkflowStep } from '@/lib/project-workflow/schemas';

export const dynamic = 'force-dynamic';

const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 10;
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

const stepResultSchema = z.object({
  step: z.enum(['sizing', 'spatial', 'floor_plan', 'sld', '3d', 'rfq']),
  result: z.record(z.string(), z.unknown()),
  resultSummary: z.string().optional(),
  deliverables: z.array(z.object({
    type: z.string(),
    label: z.string(),
    url: z.string().optional(),
    r2Key: z.string().optional(),
  })).optional(),
});

export async function POST(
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError('validation_error', 'Invalid JSON body', { requestId });
    }

    const parsed = stepResultSchema.safeParse(body);
    if (!parsed.success) {
      return apiError('validation_error', parsed.error.issues.map((i) => i.message).join(', '), { requestId });
    }

    const { step, result, resultSummary, deliverables } = parsed.data;

    const updatedSteps = await updateStepResult(
      env.DB,
      workflowId,
      auth.context.userId,
      step as WorkflowStep,
      { result, resultSummary, deliverables },
    );

    if (!updatedSteps) {
      return apiError('validation_error', 'Workflow not found or step not in valid status for update', { status: 404, requestId });
    }

    const updatedEntry = updatedSteps.find((s) => s.step === step);

    return apiSuccess(
      { step: updatedEntry, steps: updatedSteps },
      { standard: 'step-result-updated', requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: 'step_result_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
