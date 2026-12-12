/**
 * POST /api/v1/admin/catalogue/battery-compare/prepare — EBATT-718 Sprint 4, SPEC §4.7. Obtain a
 * machine reading of a stored evidence datasheet for one battery: reuse the newest reading of the
 * same object for the battery's manufacturer, or run the upload route's own extraction through the
 * shared runner. Operator admin on a session only; the route records no review itself.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { ExtractionHints } from "@/lib/ai/tools/datasheet-tools";
import { BATTERY_CHEMISTRIES, type BatteryChemistry } from "@/lib/batteries/schemas";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";
import { loadStoredBattery } from "@/lib/datasheet-compare/load";
import type { StoredBattery } from "@/lib/datasheet-compare/types";
import {
  EXTRACTION_MAX_BYTES,
  checkExtractRateLimit,
  findReadingOfObject,
  runDatasheetExtraction,
} from "@/lib/import-export/extraction-run";
import { getEvidenceDocument, openEvidenceFile } from "@/lib/products/evidence-store";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  DATASHEET_STORAGE: R2Bucket;
}

const SESSION_ONLY_ERROR = "The battery comparison needs a signed-in operator session; API keys are refused.";
/** SPEC §4.7 with A10: 1–15 digits, no leading zero (the comparison route's literal). */
const CANONICAL_ID = /^[1-9][0-9]{0,14}$/;

export const prepareReadingSchema = z
  .object({
    batteryId: z.string().regex(CANONICAL_ID),
    evidenceDocumentId: z.string().trim().min(1).max(128),
    reuseOnly: z.boolean().optional(),
  })
  .strict();

/** CF Workers env via the AsyncLocalStorage context, never globalThis bindings; a missing binding → 503. */
function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Partial<Env> | undefined;
  if (!env?.DB || !env.DATASHEET_STORAGE) {
    return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  }
  return { DB: env.DB, DATASHEET_STORAGE: env.DATASHEET_STORAGE };
}

/** authenticateRequest → requirePlatformRole (one line: census) → session only. */
async function resolveOperator(request: NextRequest, env: Env, requestId: string): Promise<{ userId: string } | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) return apiError("authorization_error", authorization.error, { status: 403, requestId });
  if (auth.context.authMethod !== "session") {
    return apiError("authorization_error", SESSION_ONLY_ERROR, { status: 403, requestId });
  }
  return { userId: auth.context.userId };
}

/** The battery's stored values as extraction hints; the chemistry only when it is one of the four. */
function hintsFor(stored: StoredBattery): ExtractionHints {
  const chemistry = stored.attested.chemistry;
  const productRange = stored.attested.product_range;
  return {
    manufacturer_name: stored.manufacturerName ?? "",
    ...(typeof chemistry === "string" && (BATTERY_CHEMISTRIES as readonly string[]).includes(chemistry)
      ? { chemistry_hint: chemistry as BatteryChemistry }
      : {}),
    ...(typeof productRange === "string" && productRange.trim() !== "" ? { product_range_hint: productRange } : {}),
  };
}

/**
 * One reading of a stored evidence datasheet for one battery (SPEC §4.7). The checks run in the
 * spec's order, each ending the request: metadata before the rate limit, reuse before any model
 * call, and a size or binding refusal before anything is written.
 */
export async function POST(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;

    let body: unknown = undefined;
    try {
      body = await request.json();
    } catch {
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }
    const parsed = prepareReadingSchema.safeParse(body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
      return apiError("validation_error", "Invalid prepare request", { requestId, details: { issues } });
    }
    const { batteryId, evidenceDocumentId, reuseOnly } = parsed.data;

    const stored = await loadStoredBattery(env.DB, Number(batteryId));
    if (stored === null) return apiError("validation_error", "Battery not found", { status: 404, requestId });
    const manufacturerId = stored.attested.manufacturer_id;
    if (typeof manufacturerId !== "number") {
      return apiError("internal_error", "The stored battery has no manufacturer", { requestId });
    }

    const document = await getEvidenceDocument(env.DB, evidenceDocumentId);
    if (document === null) return apiError("validation_error", "Evidence document not found", { status: 404, requestId });
    if (document.documentType !== "datasheet") {
      return apiError("validation_error", "Only a stored datasheet can be read by the datasheet extraction", { requestId });
    }

    const existing = await findReadingOfObject(env.DB, document.r2Key, manufacturerId);
    if (existing !== null) {
      console.info(
        JSON.stringify({ event: "battery_compare_reading", requestId, userId: operator.userId, batteryId, evidenceDocumentId, extractionId: existing, reused: true }),
      );
      return apiSuccess(
        { extractionId: existing, reused: true },
        { standard: "EBATT-718", requestId, responseTimeMs: Math.round(performance.now() - startTime) },
      );
    }
    if (reuseOnly === true) {
      return apiError("validation_error", "No reading of this document for this battery's manufacturer yet", { status: 404, requestId });
    }
    if (document.sizeBytes > EXTRACTION_MAX_BYTES) {
      const limitMb = EXTRACTION_MAX_BYTES / (1024 * 1024);
      return apiError("validation_error", `The stored document is larger than the extraction's ${limitMb} MB limit`, { requestId });
    }
    if (!checkExtractRateLimit(operator.userId)) {
      return apiError("rate_limit_exceeded", "Extraction rate limit: 5 per hour", { requestId });
    }

    const file = await openEvidenceFile(env.DB, env.DATASHEET_STORAGE, evidenceDocumentId);
    if (file === null) return apiError("validation_error", "The stored document's file is missing", { status: 404, requestId });

    const outcome = await runDatasheetExtraction(env.DB, {
      manufacturerId,
      r2Key: document.r2Key,
      filename: file.document.title,
      bytes: await file.object.arrayBuffer(),
      hints: hintsFor(stored),
    });

    if (outcome.kind === "not_configured") {
      return apiError("internal_error", "AI extraction service not configured", { requestId });
    }
    if (outcome.kind === "failed") {
      return apiError("internal_error", `Extraction failed: ${outcome.error}`, { requestId });
    }
    console.info(
      JSON.stringify({ event: "battery_compare_reading", requestId, userId: operator.userId, batteryId, evidenceDocumentId, extractionId: outcome.extractionId, reused: false }),
    );
    return apiSuccess(
      { extractionId: outcome.extractionId, reused: false },
      { standard: "EBATT-718", requestId, responseTimeMs: Math.round(performance.now() - startTime), status: 201 },
    );
  } catch (error) {
    console.error(
      JSON.stringify({ event: "battery_compare_prepare_error", requestId, error: error instanceof Error ? error.message : String(error) }),
    );
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
