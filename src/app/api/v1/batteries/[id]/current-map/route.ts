/**
 * GET/PUT /api/v1/batteries/:id/current-map (EBATT-965, CURMAP_GRID / F6).
 *
 * GET — the stored cells and `canEdit`. Any authenticated caller who can see the battery may read.
 * PUT — replaces the whole map through the validated writer; platform-operator session only.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest, requestTenant } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getBatteryById } from "@/lib/batteries/queries";
import { batteryVisibility } from "@/lib/batteries/visibility";
import { getBatteryCurrentMap } from "@/lib/batteries/current-map-read";
import { writeCurrentMap, CurrentMapWriteError } from "@/lib/batteries/current-map-writer";
import { CurrentMapValidationError, type CurrentMapCell } from "@/lib/batteries/current-map-schemas";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env { DB: D1Database; AI_CACHE?: KVNamespace }
type Auth = Extract<Awaited<ReturnType<typeof authenticateRequest>>, { success: true }>;
const idSchema = z.coerce.number().int().positive();
const MAX_BODY_BYTES = 262_144;
const SESSION_ONLY = "Saving a current map needs a signed-in operator session; API keys are refused.";

function resolveEnv(requestId: string): Env | Response {
  const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Partial<Env> | undefined;
  return env?.DB
    ? { DB: env.DB, AI_CACHE: env.AI_CACHE }
    : apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
}

async function readId(params: Promise<{ id: string }>, requestId: string): Promise<number | Response> {
  const parsed = idSchema.safeParse((await params).id);
  return parsed.success ? parsed.data : apiError("validation_error", "Invalid battery ID", { requestId });
}

/** The detail route's visibility rule: an invisible battery is a 404, never an empty map. */
async function visibleBattery(env: Env, auth: Auth, id: number, requestId: string): Promise<Response | null> {
  return (await getBatteryById(env.DB, batteryVisibility(requestTenant(auth)), id)) === null
    ? apiError("validation_error", "Battery not found", { status: 404, requestId })
    : null;
}

/** True exactly when this caller's PUT would pass the operator gate. */
function canEdit(auth: Auth): boolean {
  return auth.context.authMethod === "session" && requirePlatformRole(auth.context, "admin").authorized;
}

function failure(error: unknown, requestId: string): Response {
  console.error(JSON.stringify({
    event: "current_map_error",
    requestId,
    error: error instanceof Error ? error.message : String(error),
  }));
  return apiError("internal_error", "An unexpected error occurred", { requestId });
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now(), requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const id = await readId(params, requestId);
    if (id instanceof Response) return id;
    const notFound = await visibleBattery(env, auth, id, requestId);
    if (notFound) return notFound;
    return apiSuccess(
      { battery_id: id, canEdit: canEdit(auth), cells: await getBatteryCurrentMap(env.DB, id) },
      { standard: "EBATT-965", requestId, responseTimeMs: Math.round(performance.now() - startTime) },
    );
  } catch (error) {
    return failure(error, requestId);
  }
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now(), requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = resolveEnv(requestId);
    if (env instanceof Response) return env;
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const authorization = requirePlatformRole(auth.context, "admin");
    if (!authorization.authorized) return apiError("authorization_error", authorization.error, { status: 403, requestId });
    if (auth.context.authMethod !== "session") return apiError("authorization_error", SESSION_ONLY, { status: 403, requestId });
    const id = await readId(params, requestId);
    if (id instanceof Response) return id;
    const notFound = await visibleBattery(env, auth, id, requestId);
    if (notFound) return notFound;
    const declared = request.headers.get("content-length");
    if (declared !== null && (!/^\d+$/.test(declared.trim()) || Number(declared) > MAX_BODY_BYTES)) {
      return apiError("validation_error", "The current map body is too large", { requestId });
    }
    const body = (await request.json().catch((): null => null)) as { cells?: unknown } | null;
    if (body === null || !Array.isArray(body.cells)) return apiError("validation_error", "Send { cells: [...] }", { requestId });
    await writeCurrentMap(env.DB, { batteryId: id, cells: body.cells as CurrentMapCell[] });
    return apiSuccess(
      { battery_id: id, canEdit: true, cells: await getBatteryCurrentMap(env.DB, id) },
      { standard: "EBATT-965", requestId, responseTimeMs: Math.round(performance.now() - startTime) },
    );
  } catch (error) {
    if (error instanceof CurrentMapValidationError) return apiError("validation_error", error.message, { requestId });
    if (error instanceof CurrentMapWriteError) {
      return apiError("validation_error", error.message, { status: error.reason === "missing" ? 404 : 400, requestId });
    }
    return failure(error, requestId);
  }
}
