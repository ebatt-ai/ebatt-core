/**
 * POST /api/v1/dc-systems/import?mode=preview|replace&data_vintage=2019-2020
 * Custodian-scoped CSV import: the file becomes the operator-custodian
 * (`org_ebatt`) catalogue by diff, never by delete (EBATT-717; ADR-054 rule 2
 * as amended). Rows are matched on `system_code`: a changed row is inserted as
 * a new published version and the one it replaces is superseded, a row missing
 * from the file is withdrawn, and the products of every touched code follow in
 * the same batch. Rows owned by other publishers are untouched (ADR-054 rule
 * 3). `mode=preview` returns the same counts and writes nothing; `mode=replace`
 * applies the diff. Platform operator admin required (requirePlatformRole) —
 * the auth boundary in front of the write. Rate-limited 5/hr/user.
 * All-or-nothing: any row error → 400 with the full result in error.details
 * and nothing written (importDcSystems returns before any DB call). A file
 * without a system_code column is refused (400) before anything is written.
 * Deliberate divergences from the cabinets import scaffold (EBATT-295):
 * raw text/csv body ONLY, multipart → explicit 400 (plan D3 — no admin UI
 * ships, the ops surface is curl, spec §3 step 3); an explicit `mode` REQUIRED
 * literally (the accidental-import guard, plan D4); `data_vintage` query param
 * (FR-402) validated when present — a native CSV with a data_vintage column
 * on every row imports without it; query-string guards run BEFORE the rate
 * limit so free checks don't spend the 5/hr import budget (plan D4).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { importDcSystems } from "@/lib/dc-systems/import-export";
import { dataVintageSchema } from "@/lib/dc-systems/schemas";
import type { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

const MAX_CSV_SIZE = 10 * 1024 * 1024; // 10MB

// In-memory rate limiter (resets on worker restart; per-isolate — cabinets
// import route parity, plan D8: abuse damping on an admin-only surface,
// not the security boundary; requirePlatformRole is).
const importRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000; // 1 hour
const RATE_LIMIT_MAX = 5;

function checkImportRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = importRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    importRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) {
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

    // Authorization: platform operator admin required for the custodian import
    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    const params = new URL(request.url).searchParams;

    // Accidental-import guard: the caller must name the mode, literally
    const mode = params.get("mode");
    if (mode !== "replace" && mode !== "preview") {
      return apiError(
        "validation_error",
        "This import makes the file the operator-custodian catalogue: a changed row becomes a new version and the old one is superseded, a row missing from the file is withdrawn, and nothing is deleted. Rows owned by other publishers are untouched. Pass mode=preview to see the counts without writing, or mode=replace to apply.",
        { requestId },
      );
    }

    const dataVintageParam = params.get("data_vintage");
    if (
      dataVintageParam !== null &&
      !dataVintageSchema.safeParse(dataVintageParam).success
    ) {
      return apiError(
        "validation_error",
        'data_vintage must be "YYYY" or "YYYY-YYYY", e.g. 2024 or 2019-2020',
        { requestId },
      );
    }

    // Rate limit
    if (!checkImportRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Import rate limit: 5 per hour", {
        requestId,
      });
    }

    // Raw text/csv only — multipart is explicitly rejected (plan D3)
    const contentType = request.headers.get("content-type") ?? "";
    if (contentType.includes("multipart/form-data")) {
      return apiError(
        "validation_error",
        "multipart is not supported — send the CSV as a raw text/csv body",
        { requestId },
      );
    }

    const csvText = await request.text();

    if (!csvText || csvText.trim().length === 0) {
      return apiError("validation_error", "CSV body is empty", { requestId });
    }

    if (csvText.length > MAX_CSV_SIZE) {
      return apiError(
        "validation_error",
        `CSV exceeds maximum size of ${MAX_CSV_SIZE / (1024 * 1024)}MB`,
        { requestId },
      );
    }

    const result = await importDcSystems(env.DB, auth.context.userId, csvText, {
      dataVintage: dataVintageParam ?? undefined,
      preview: mode === "preview",
    });

    if (result.kind === "invalid") {
      // All-or-nothing: importDcSystems made no DB call, so "nothing
      // imported" is literally true (claim↔effect parity, plan D5)
      return apiError(
        "validation_error",
        "CSV validation failed — nothing imported",
        { requestId, details: { ...result.result } },
      );
    }
    if (result.kind === "forbidden") {
      return apiError("authorization_error", "Operator staff only — nothing imported", {
        status: 403,
        requestId,
      });
    }
    if (result.kind === "conflict") {
      // apiError has no "conflict" type; the repo spells a 409 as validation_error + status (S15).
      return apiError(
        "validation_error",
        "The custodian catalogue changed while this file was applied; nothing was written. Export again and retry.",
        { status: 409, requestId },
      );
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    return apiSuccess(result.result, {
      standard: "EBATT-304",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "dc_systems_import_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
