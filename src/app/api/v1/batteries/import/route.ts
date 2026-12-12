/**
 * POST /api/v1/batteries/import
 * Import battery data or discharge rates from CSV.
 * Query param: ?type=batteries|discharge_rates
 * Accepts: text/csv body or multipart/form-data with 'file' field.
 * Authenticated. Rate-limited (5 imports/hour/user).
 */
import { NextRequest } from "next/server";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { importBatteries, importDischargeRates } from "@/lib/import-export/import-engine";
import {
  REQUIRED_DISCHARGE_HEADERS,
  type ImportResult,
} from "@/lib/import-export/schemas";
import { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

const IMPORT_TYPES = ["batteries", "discharge_rates"] as const;
type ImportType = (typeof IMPORT_TYPES)[number];

const MAX_CSV_SIZE = 10 * 1024 * 1024; // 10MB

/**
 * Does this CSV's header row look like the discharge-rates contract?
 *
 * #947: the only Import CSV button in the app hardcodes `?type=batteries`, so a
 * discharge CSV lands in importBatteries and fails on missing headers. Saying
 * so outright is the cheapest guard against the exact mistake that produced the
 * bug. Reads the header LINE rather than re-parsing a CSV up to 10MB.
 */
function looksLikeDischargeCsv(csvText: string): boolean {
  const headerLine = csvText.split(/\r?\n/, 1)[0] ?? "";
  const headers = new Set(
    headerLine.split(",").map((h) => h.trim().replace(/^"|"$/g, "").toLowerCase()),
  );
  return REQUIRED_DISCHARGE_HEADERS.every((h) => headers.has(h));
}

/** Operator-facing summary for an import that wrote no rows (#947). */
function importFailureMessage(
  result: ImportResult,
  csvText: string,
  importType: ImportType,
): string {
  const first = result.errors[0]?.message;
  const parts = [
    `Imported 0 of ${result.totalRows} rows — nothing was saved.`,
    first ? `First error: ${first}` : "No per-row reason was recorded.",
  ];
  if (importType === "batteries" && looksLikeDischargeCsv(csvText)) {
    parts.push(
      "This file's headers match the discharge-rates format — choose 'Discharge rates' as the import type.",
    );
  }
  return parts.join(" ");
}


// In-memory rate limiter (resets on worker restart)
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

async function extractCsvText(request: NextRequest): Promise<string> {
  const contentType = request.headers.get("content-type") ?? "";

  if (contentType.includes("multipart/form-data")) {
    const formData = await request.formData();
    const file = formData.get("file");
    if (!file || typeof file === "string") {
      throw new Error("No file field in multipart form data");
    }
    return await file.text();
  }

  // text/csv or application/octet-stream — treat body as raw CSV
  return await request.text();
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

    // Authorization: platform operator admin required for battery import
    const authz = requirePlatformRole(auth.context, "admin");
    if (!authz.authorized) {
      return apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      });
    }

    // Rate limit
    if (!checkImportRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Import rate limit: 5 per hour", {
        requestId,
      });
    }

    // Validate type param
    const url = new URL(request.url);
    const importType = url.searchParams.get("type") as ImportType | null;
    if (!importType || !IMPORT_TYPES.includes(importType)) {
      return apiError(
        "validation_error",
        "Query parameter 'type' is required. Must be 'batteries' or 'discharge_rates'.",
        { requestId },
      );
    }

    // Extract CSV text
    let csvText: string;
    try {
      csvText = await extractCsvText(request);
    } catch (err) {
      return apiError(
        "validation_error",
        err instanceof Error ? err.message : "Failed to read request body",
        { requestId },
      );
    }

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

    // Run import with EBATT-033 validation enabled
    const tenant = requestTenant(auth);
    const importOptions = { skipValidation: false };
    const result =
      importType === "batteries"
        ? await importBatteries(env.DB, csvText, tenant.id, importOptions)
        : await importDischargeRates(env.DB, csvText, tenant.id, importOptions);

    const responseTimeMs = Math.round(performance.now() - startTime);

    // ebatt-ai/ebatt#947 — claim <-> effect parity
    // (.claude/rules/quality-gates.md). This used to be an unconditional
    // apiSuccess, so an import that wrote NOTHING still returned
    // 200 / success:true and the client rendered it green as
    // "Import successful (0 records processed)" — indistinguishable from a
    // real success. Zero rows written out of a non-empty file is a failure,
    // and the per-row reasons must travel with it.
    const written = result.imported + result.updated;
    if (written === 0 && result.totalRows > 0) {
      return apiError("validation_error", importFailureMessage(result, csvText, importType), {
        status: 422,
        requestId,
        details: { result },
      });
    }

    // A PARTIAL import stays 200 — rows were written — but `result.errors`
    // rides along and the client renders it as partial, not as success.
    return apiSuccess(result, {
      standard: "EBATT-009",
      requestId,
      responseTimeMs,
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "battery_import_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
