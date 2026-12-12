/**
 * GET /api/v1/admin/catalogue/battery-compare — EBATT-718 Sprint 2, SPEC §4.5. A prepared aid: it
 * reads and returns; it writes nothing. The resolvers copy the catalogue queue route: a missing
 * `DB` binding answers 503 before authentication runs, and only an operator admin on a session may
 * call it (an API key is refused).
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import type { D1Database } from "@/lib/cloudflare-types";
import { compareBatteryWithReading, pickExtractedModel } from "@/lib/datasheet-compare/compare";
import { loadReading, loadStoredBattery } from "@/lib/datasheet-compare/load";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database }

const SESSION_ONLY_ERROR = "The battery comparison needs a signed-in operator session; API keys are refused.";
/** SPEC §4.5 with A10: 1–15 digits, no leading zero. */
const CANONICAL_ID = /^[1-9][0-9]{0,14}$/;

export const batteryCompareQuerySchema = z
  .object({
    batteryId: z.string().regex(CANONICAL_ID),
    extractionId: z.string().regex(CANONICAL_ID),
    model: z.string().trim().min(1).max(200).optional(),
  })
  .strict();

/** CF Workers env via the AsyncLocalStorage context, never globalThis bindings; a missing binding → 503. */
function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Partial<Env> | undefined;
  if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
  return { DB: env.DB };
}

/** authenticateRequest → requirePlatformRole (one line: census) → session only. */
async function resolveOperator(request: NextRequest, env: Env, requestId: string): Promise<true | Response> {
  const auth = await authenticateRequest(request, env);
  if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
  const authorization = requirePlatformRole(auth.context, "admin");
  if (!authorization.authorized) return apiError("authorization_error", authorization.error, { status: 403, requestId });
  if (auth.context.authMethod !== "session") return apiError("authorization_error", SESSION_ONLY_ERROR, { status: 403, requestId });
  return true;
}

export async function GET(request: NextRequest): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const operator = await resolveOperator(request, env, requestId);
    if (operator instanceof Response) return operator;

    const parsed = batteryCompareQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) {
      const issues = parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message }));
      return apiError("validation_error", "Invalid battery comparison query", { requestId, details: { issues } });
    }
    const query = parsed.data;

    const stored = await loadStoredBattery(env.DB, Number(query.batteryId));
    if (stored === null) return apiError("validation_error", "Battery not found", { status: 404, requestId });
    const reading = await loadReading(env.DB, Number(query.extractionId));
    if (reading.kind === "not_found") return apiError("validation_error", "Extraction not found", { status: 404, requestId });
    if (reading.kind === "no_reading") {
      return apiError("validation_error", `Extraction ${query.extractionId} has no machine reading (status ${reading.status})`, { status: 409, requestId });
    }
    if (reading.kind === "unreadable") {
      const message = `Extraction ${query.extractionId}'s stored reading does not match the extraction schema: ${reading.reason}`;
      return apiError("validation_error", message, { status: 422, requestId });
    }

    const model = query.model ?? stored.name;
    const picked = pickExtractedModel(reading.datasheet, model);
    if (picked.kind === "no_single_match") {
      return apiError("validation_error", `The machine reading has no single model named ${model}`, { status: 422, requestId, details: { models: picked.models } });
    }
    const comparison = compareBatteryWithReading(stored, reading.datasheet, picked, {
      id: reading.row.id,
      status: reading.row.status,
      filename: reading.row.filename,
      confidence: reading.row.extraction_confidence,
      pageCount: reading.row.page_count,
    });
    return apiSuccess(comparison, { standard: "EBATT-718", requestId, responseTimeMs: Math.round(performance.now() - startTime) });
  } catch (error) {
    console.error(JSON.stringify({ event: "battery_compare_error", requestId, error: error instanceof Error ? error.message : String(error) }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
