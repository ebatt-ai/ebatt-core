/**
 * POST /api/v1/projects — Create a new project context.
 * GET  /api/v1/projects — List the authenticated user's projects (paginated).
 * Auth-gated, rate-limited.
 * EBATT-201
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  createProjectContext,
  listProjectContexts,
} from "@/lib/project-context/queries";
import {
  ProjectContextCreateSchema,
  ProjectContextListSchema,
} from "@/lib/project-context/schemas";
import { canWriteProjects, projectScope } from "@/lib/data/project-scope";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

// In-memory rate limiters
const writeRateMap = new Map<string, { count: number; windowStart: number }>();
const readRateMap = new Map<string, { count: number; windowStart: number }>();
const WINDOW_MS = 60_000;
const WRITE_MAX = 30;
const READ_MAX = 60;

function checkRate(
  map: Map<string, { count: number; windowStart: number }>,
  userId: string,
  max: number,
): boolean {
  const now = Date.now();
  const entry = map.get(userId);
  if (!entry || now - entry.windowStart > WINDOW_MS) {
    map.set(userId, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= max) return false;
  entry.count++;
  return true;
}

function getEnv(): Env {
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
  return { DB: cfCtx?.DB };
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = getEnv();
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkRate(writeRateMap, auth.context.userId, WRITE_MAX)) {
      return apiError(
        "rate_limit_exceeded",
        "Rate limit: 30 writes per minute",
        { requestId },
      );
    }

    const body = await request.json().catch(() => null);
    if (!body) {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }

    const parsed = ProjectContextCreateSchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }

    const scope = projectScope(auth.context);
    if (!canWriteProjects(scope)) {
      return apiError(
        "authorization_error",
        "Your role in this organisation can view projects but not create them.",
        { status: 403, requestId },
      );
    }

    const project = await createProjectContext(
      env.DB,
      scope,
      auth.context.tenantId,
      parsed.data,
    );

    return apiSuccess({ project }, { standard: "EBATT-201", requestId, status: 201 });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_create_error",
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
  const requestId = crypto.randomUUID().slice(0, 16);
  const startedAt = Date.now();
  try {
    const env = getEnv();
    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    if (!checkRate(readRateMap, auth.context.userId, READ_MAX)) {
      return apiError(
        "rate_limit_exceeded",
        "Rate limit: 60 reads per minute",
        { requestId },
      );
    }

    const url = new URL(request.url);
    const queryParams = {
      includeArchived: url.searchParams.get("includeArchived") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      offset: url.searchParams.get("offset") ?? undefined,
    };

    const parsed = ProjectContextListSchema.safeParse(queryParams);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: { issues: parsed.error.issues },
      });
    }

    const { items, total } = await listProjectContexts(
      env.DB,
      projectScope(auth.context),
      parsed.data,
    );

    // EBATT-280: structured success log mirroring the project_list_error catch
    // path. `returned` vs `total` makes a truncated-but-200 list (issue #201)
    // visible/correlatable in worker logs by requestId. Raw opaque userId per
    // the established norm (doc_register_save_ok); userId is not PII.
    console.log(
      JSON.stringify({
        event: "project_list_ok",
        requestId,
        userId: auth.context.userId,
        returned: items.length,
        total,
        durationMs: Date.now() - startedAt,
      }),
    );

    return apiSuccess(
      { projects: items, total },
      { standard: "EBATT-201", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
