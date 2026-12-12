/**
 * POST /api/v1/quotes — Create a draft quote request.
 * GET  /api/v1/quotes — List quote requests (paginated, filterable by status).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  createQuoteRequestSchema,
  quoteListQuerySchema,
} from "@/lib/quotes/schemas";
import { createQuoteRequest, getQuoteRequests } from "@/lib/quotes/queries";
import type { StandardSystemRef } from "@/lib/quotes/queries";
import {
  STANDARD_SYSTEM_SOURCE_TYPE,
  resolvePublishedStandardSystem,
} from "@/lib/quotes/standard-system";
import { standardSystemRelation } from "@/lib/quotes/routing";
import { SIZING_PREMISES_REFUSAL, checkSizingPremisesJson } from "@/lib/quotes/sizing-premises";
import { readProjectDcOrigin } from "@/lib/project-context/dc-origin";
import { canWriteProjects, projectScope } from "@/lib/data/project-scope";
import { verifyProjectContextOwnership } from "@/lib/doc-register/ownership";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// In-memory rate limiter: 20 POST requests/min/user
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 20;
const RATE_WINDOW_MS = 60_000;

/** One message for every standard-system refusal, so a hidden row is indistinguishable from none (A9). */
const STANDARD_SYSTEM_REFUSAL =
  "standardSystemId must name a published standard system on a DC System Configurator request";

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);

  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }

  if (entry.count >= RATE_LIMIT) {
    return false;
  }

  entry.count++;
  return true;
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkRateLimit(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        "Too many requests. Please wait before creating more quotes.",
        { status: 429, requestId },
      );
    }

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const validation = createQuoteRequestSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid quote request data", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const scope = projectScope(auth.context);
    if (!canWriteProjects(scope)) {
      return apiError(
        "authorization_error",
        "Your role in this organisation can view RFQs but not create them.",
        { status: 403, requestId },
      );
    }

    // A11: a request-supplied projectId must be one the caller may write (404, not 403, so a
    // foreign project id reveals nothing beyond what a plain 404 already gives).
    const { projectId } = validation.data;
    if (
      projectId &&
      !(await verifyProjectContextOwnership(
        env.DB,
        auth.context.tenantId,
        projectId,
        scope,
      ))
    ) {
      return apiError("validation_error", "Project not found", {
        status: 404,
        requestId,
      });
    }

    // EBATT-679 A7/A9: resolve a picked standard system server-side, after the 403/404 refusals.
    let standardSystem: StandardSystemRef | null = null;
    const pickedId = validation.data.standardSystemId ?? null;
    if (pickedId !== null) {
      if (validation.data.sourceType !== STANDARD_SYSTEM_SOURCE_TYPE) {
        return apiError("validation_error", STANDARD_SYSTEM_REFUSAL, { requestId });
      }
      standardSystem = await resolvePublishedStandardSystem(env.DB, pickedId);
      if (standardSystem === null) {
        return apiError("validation_error", STANDARD_SYSTEM_REFUSAL, { requestId });
      }
    }

    // EBATT-766 (#725, ruling J1): an RFQ from a sizing tool carries its typed premises.
    const premises = checkSizingPremisesJson(
      validation.data.sourceType,
      validation.data.sourceDataJson,
    );
    if (!premises.ok) {
      return apiError("validation_error", `${SIZING_PREMISES_REFUSAL}: ${premises.fields.join(", ")}`, {
        requestId,
        details: { issues: premises.issues },
      });
    }

    // EBATT-684 (ADR-055 decision 3): a studio RFQ on an escalated project names the origin system
    // (derived). The pair comes only from the project, under the caller's read scope; errors propagate.
    if (
      standardSystem === null &&
      projectId &&
      standardSystemRelation(validation.data.sourceType) === "derived"
    ) {
      const origin = await readProjectDcOrigin(env.DB, projectId, scope);
      standardSystem = origin ? { id: origin.standardSystemId, version: origin.version } : null;
    }

    const quote = await createQuoteRequest(env.DB, scope, validation.data, standardSystem);
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(quote, {
      standard: "EBATT-040",
      requestId,
      responseTimeMs,
      status: 201,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_create_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    const url = new URL(request.url);
    const rawQuery: Record<string, string> = {};
    for (const [key, value] of url.searchParams.entries()) {
      rawQuery[key] = value;
    }

    const validation = quoteListQuerySchema.safeParse(rawQuery);
    if (!validation.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const result = await getQuoteRequests(
      env.DB,
      projectScope(auth.context),
      validation.data,
    );
    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result, {
      standard: "EBATT-040",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "quote_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
