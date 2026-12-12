/**
 * POST /api/v1/workflow/projects — Create a new project
 * GET  /api/v1/workflow/projects — List projects (paginated)
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { createProjectSchema, listProjectsSchema } from "@/lib/workflow/schemas";
import { createProject, listProjects } from "@/lib/workflow/queries";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function POST(request: NextRequest): Promise<Response> {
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

    const body = await request.json();
    const validation = createProjectSchema.safeParse(body);
    if (!validation.success) {
      return apiError("validation_error", "Invalid project data", {
        requestId,
        details: {
          issues: validation.error.issues.map((i) => ({
            path: i.path.join("."),
            message: i.message,
          })),
        },
      });
    }

    const project = await createProject(env.DB, {
      tenantId: auth.context.tenantId,
      userId: auth.context.userId,
      name: validation.data.name,
      description: validation.data.description,
      applicationType: validation.data.applicationType,
      systemVoltage: validation.data.systemVoltage,
    });

    return apiSuccess(project, { standard: "EBATT-023", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "workflow_create_project_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}

export async function GET(request: NextRequest): Promise<Response> {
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

    const validation = listProjectsSchema.safeParse(rawQuery);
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

    const result = await listProjects(
      env.DB,
      auth.context.tenantId,
      auth.context.userId,
      validation.data,
    );

    return apiSuccess(result, { standard: "EBATT-023", requestId });
  } catch (error) {
    console.error(JSON.stringify({
      event: "workflow_list_projects_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
