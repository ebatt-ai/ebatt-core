/**
 * GET /api/v1/design-package/data
 * Returns full workflow data for client-side PDF generation + ZIP bundling.
 * Auth-gated, rate-limited, user-isolated, payment-gated.
 *
 * EBATT-050 Sprint 6 + EBATT-053 Sprint 1 (payment gate).
 *
 * @deprecated EBATT-332 Sprint 3 — legacy `project_workflows`-keyed client-ZIP data
 * feed. Superseded by the canonical doc_register package model (`src/lib/packages/*`,
 * `generateProjectPackage`). Still live behind a paid credit flow; full retirement
 * deferred to P19.
 *
 * Query params:
 *   workflowId (required) — workflow to download
 *   pay=credits — deduct credits and unlock download in one request
 */
import { NextRequest } from 'next/server';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { apiSuccess, apiError } from '@/lib/api/response';
import { requirePlatformRole } from '@/lib/api/authorization';
import { getProjectWorkflow } from '@/lib/project-workflow/queries';
import { getAvailableItems } from '@/lib/ai/tools/package-tools';
import { hasPackagePurchase } from '@/lib/design-package/queries';
import { useCreditsForPackage, getCreditBalance } from '@/lib/credits/manager';
import { creditsWaivedFor } from '@/lib/credits/tenant-waiver';
import { CREDIT_COSTS, CREDIT_PACKS } from '@/lib/credits/types';
import { createDesignPackage, getPackageByWorkflow } from '@/lib/design-package/package-queries';
import type { AIEnv } from '@/lib/ai/provider';

export const dynamic = 'force-dynamic';

/** In-memory rate limiter. */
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

export async function GET(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    // 1. Get env
    const cfCtx = (globalThis as Record<symbol, Record<string, unknown>>)[Symbol.for('__cloudflare-context__')];
    const env = cfCtx?.env as AIEnv | undefined;
    if (!env?.DB) {
      return apiError('internal_error', 'Database not configured', { status: 503, requestId });
    }

    // 2. Authenticate
    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError('authentication_error', auth.error, { status: auth.status, requestId });
    }

    // 3. Rate limit
    if (!checkRateLimit(auth.context.userId)) {
      return apiError('rate_limit_exceeded', 'Too many requests. Try again in a minute.', { status: 429, requestId });
    }

    // 4. Validate query params
    const { searchParams } = new URL(request.url);
    const workflowId = searchParams.get('workflowId');
    if (!workflowId) {
      return apiError('validation_error', 'Missing required query parameter: workflowId', { requestId });
    }

    // 5. Fetch workflow with user isolation
    const workflow = await getProjectWorkflow(env.DB, workflowId, auth.context.userId);
    if (!workflow) {
      return apiError('validation_error', 'Workflow not found', { status: 404, requestId });
    }

    // 6. Payment gate — platform operator staff bypass, then an existing purchase
    const operatorBypass = requirePlatformRole(auth.context, 'admin').authorized;
    const alreadyPurchased = await hasPackagePurchase(env.DB, auth.context.userId, workflowId);
    // EBATT-897: a waived site records a 0-credit purchase and never offers credit packs.
    const waived = creditsWaivedFor(auth.tenant);

    if (!operatorBypass && !alreadyPurchased) {
      // Handle credit payment request
      const payMethod = searchParams.get('pay');
      if (waived) {
        const result = await useCreditsForPackage(auth.context.userId, workflowId, env, { waived: true });
        if (!result.success) {
          return apiError('internal_error', 'An unexpected error occurred', { requestId });
        }
        // Credits waived — fall through to return data (package created below)
      } else if (payMethod === 'credits') {
        const result = await useCreditsForPackage(auth.context.userId, workflowId, env);
        if (!result.success) {
          return new Response(
            JSON.stringify({
              success: false,
              error: { type: 'payment_required', message: result.error ?? 'Insufficient credits' },
              payment: {
                creditCost: CREDIT_COSTS.design_package,
                creditsAvailable: result.remaining_balance,
                creditPacks: Object.entries(CREDIT_PACKS).map(([id, p]) => ({ id, credits: p.credits, price: p.price_cents, label: p.description })),
              },
            }),
            {
              status: 402,
              headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
            },
          );
        }
        // Credits deducted — fall through to return data (package created below)
      } else {
        // Return 402 with payment options
        const balance = await getCreditBalance(auth.context.userId, env);
        return new Response(
          JSON.stringify({
            success: false,
            error: { type: 'payment_required', message: 'Design package requires payment' },
            payment: {
              creditCost: CREDIT_COSTS.design_package,
              creditsAvailable: balance?.total_credits ?? 0,
              creditPacks: Object.entries(CREDIT_PACKS).map(([id, p]) => ({ id, credits: p.credits, price: p.price_cents, label: p.description })),
            },
          }),
          {
            status: 402,
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
          },
        );
      }
    }

    // 7. Determine available items for the package
    const items = getAvailableItems(workflow);

    // 8. Create or retrieve design package for document register filing
    let packageId: string | null = null;
    if (!operatorBypass) {
      // Idempotency: check if package already exists for this workflow
      const existingPkg = await getPackageByWorkflow(env.DB, workflowId);
      if (existingPkg) {
        packageId = existingPkg.id;
      } else {
        // Look up purchase_id from package_purchases (useCreditsForPackage doesn't return it)
        const purchaseRow = await env.DB
          .prepare(
            'SELECT id FROM package_purchases WHERE user_id = ? AND workflow_id = ? ORDER BY purchased_at DESC LIMIT 1'
          )
          .bind(auth.context.userId, workflowId)
          .first<{ id: number }>();

        // LEGACY MIS-KEY (EBATT-332 Sprint 3): this files design_packages.project_id
        // under a project_workflows.id (workflow.id), NOT a project_contexts.id. The
        // namespace-resilient getPackageOwnerUserId (package-queries.ts) tolerates this
        // via its project_workflows LEFT JOIN fallback, so the /design-packages/[id]
        // owner gate still resolves. New code should file under a project_contexts.id.
        // Not rewritten here — no data migration; full retirement deferred to P19.
        const pkg = await createDesignPackage(env.DB, {
          projectId: workflow.id,
          workflowId,
          purchaseId: purchaseRow?.id,
          packageType: 'TECHNICAL_DOCS',
          docCountExpected: items.filter(i => i.available).length,
          createdBy: auth.context.userId,
        });
        packageId = pkg.id;
      }
    }

    // 9. Return full workflow data for client-side PDF generation
    return apiSuccess(
      {
        workflowId: workflow.id,
        projectType: workflow.projectType,
        requirements: workflow.requirements,
        sizingResult: workflow.sizingResult,
        spatialResult: workflow.spatialResult,
        quoteRequestId: workflow.quoteRequestId,
        steps: workflow.steps,
        availableItems: items,
        packageId,
      },
      { standard: 'design-package-data', requestId },
    );
  } catch (error) {
    console.error(JSON.stringify({
      event: 'design_package_data_error',
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError('internal_error', 'An unexpected error occurred', { requestId });
  }
}
