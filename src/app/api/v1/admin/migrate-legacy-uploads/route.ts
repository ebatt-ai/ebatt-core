/**
 * POST /api/v1/admin/migrate-legacy-uploads
 *
 * One-shot backfill of legacy `project_document_uploads` rows into the canonical
 * `doc_register` / `doc_versions` lifecycle (EBATT-219 Sprint 3, FR-arch-3).
 * Requires super_admin. Human-invoked once after deploy (not a cron / scheduled
 * handler). Body: `{ "dryRun": boolean }` — defaults to `true` (safe preview).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { migrateLegacyUploadsToDocRegister } from "@/lib/project-documents/migration";
import { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
}

export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB || !env?.PROJECT_DOCS) {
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

    // Only super_admin may run the one-shot backfill.
    const authz = requirePlatformRole(auth.context, "super_admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    // dryRun defaults to true: a body-less or unparseable POST is a safe preview.
    let dryRun = true;
    try {
      const body = (await request.json()) as { dryRun?: unknown };
      if (typeof body?.dryRun === "boolean") {
        dryRun = body.dryRun;
      }
    } catch {
      // No / invalid JSON body → keep the safe default (dryRun=true).
    }

    const result = await migrateLegacyUploadsToDocRegister({
      db: env.DB,
      r2: env.PROJECT_DOCS,
      dryRun,
    });

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(result, {
      standard: "EBATT-015",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "admin_migrate_legacy_uploads_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
