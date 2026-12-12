/**
 * POST /api/v1/project-workflow/[id]/upload-deliverable
 * Upload a PDF deliverable to R2 and record it in the workflow step metadata.
 * Auth-gated, rate-limited, user-isolated.
 *
 * EBATT-051 Sprint 4 Phase 1.
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { getProjectWorkflow } from '@/lib/project-workflow/queries';
import { addStepDeliverable } from '@/lib/project-workflow/state-queries';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { WorkflowStep } from '@/lib/project-workflow/schemas';
import { WORKFLOW_STEPS } from '@/lib/project-workflow/schemas';

export const dynamic = 'force-dynamic';

const MAX_FILE_SIZE = 10 * 1024 * 1024; // 10MB per PDF
const VALID_CONTENT_TYPES = ['application/pdf'];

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

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as Record<symbol, Record<string, unknown>>)[Symbol.for('__cloudflare-context__')];
    const env = cfCtx?.env as Record<string, unknown> | undefined;
    const db = env?.DB as D1Database | undefined;
    const r2 = env?.WORKFLOW_OUTPUTS as R2Bucket | undefined;

    if (!db) {
      return apiError('internal_error', 'Database not configured', { status: 503, requestId });
    }

    if (!r2) {
      return apiError('internal_error', 'Storage not configured', { status: 503, requestId });
    }

    const auth = await authenticateRequest(request, env! as { DB: D1Database });
    if (!auth.success) {
      return apiError('authentication_error', auth.error, { status: auth.status, requestId });
    }

    if (!checkRateLimit(auth.context.userId)) {
      return apiError('rate_limit_exceeded', 'Too many requests', { status: 429, requestId });
    }

    const { id: workflowId } = await params;

    // Verify workflow belongs to user
    const workflow = await getProjectWorkflow(db, workflowId, auth.context.userId);
    if (!workflow) {
      return apiError('validation_error', 'Workflow not found', { status: 404, requestId });
    }

    // Parse multipart form data
    const formData = await request.formData();
    const file = formData.get('file');
    const stepType = formData.get('stepType') as string | null;
    const deliverableType = formData.get('deliverableType') as string | null;
    const label = formData.get('label') as string | null;

    if (!file || typeof file === 'string') {
      return apiError('validation_error', 'PDF file is required (multipart field: file)', {
        requestId,
      });
    }

    if (!stepType || !WORKFLOW_STEPS.includes(stepType as WorkflowStep)) {
      return apiError('validation_error', `Invalid stepType. Must be one of: ${WORKFLOW_STEPS.join(', ')}`, {
        requestId,
      });
    }

    if (!deliverableType || !deliverableType.trim()) {
      return apiError('validation_error', 'deliverableType is required', { requestId });
    }

    if (!label || !label.trim()) {
      return apiError('validation_error', 'label is required', { requestId });
    }

    // Validate file type
    if (!VALID_CONTENT_TYPES.includes(file.type) && !file.name?.toLowerCase().endsWith('.pdf')) {
      return apiError('validation_error', 'Only PDF files are accepted', { requestId });
    }

    // Validate file size
    if (file.size > MAX_FILE_SIZE) {
      return apiError('validation_error', `File exceeds maximum size of ${MAX_FILE_SIZE / (1024 * 1024)}MB`, {
        requestId,
      });
    }

    const pdfBuffer = await file.arrayBuffer();

    // Upload to R2 with deterministic key
    const r2Key = `workflow-outputs/${workflowId}/${stepType}/${deliverableType.trim()}.pdf`;

    await r2.put(r2Key, pdfBuffer, {
      httpMetadata: { contentType: 'application/pdf' },
      customMetadata: {
        userId: auth.context.userId,
        workflowId,
        stepType,
        deliverableType: deliverableType.trim(),
      },
    });

    // Update D1 workflow step metadata with deliverable info
    const updatedSteps = await addStepDeliverable(
      db,
      workflowId,
      auth.context.userId,
      stepType as WorkflowStep,
      {
        type: deliverableType.trim(),
        label: label.trim(),
        r2Key,
      },
    );

    if (!updatedSteps) {
      return apiError('validation_error', 'Step not found in workflow', { status: 404, requestId });
    }

    return apiSuccess(
      { r2Key, stepType, deliverableType: deliverableType.trim(), label: label.trim() },
      { standard: 'deliverable-uploaded', requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: 'upload_deliverable_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
