/**
 * PATCH /api/v1/admin/components/[id]: admin edit of description only
 * (EBATT-570 Sprint 6); a body that names review_status is refused (EBATT-704, OD-36).
 * Dims/ratings edits are DSC-P1-S2 (spec D6).
 * Auth: session (same-origin) or API key; role ≥ admin; global rows writable
 * only by default-tenant admins (D5). Visibility = the GET scope; writes per
 * canWriteComponent.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requireRole } from "@/lib/api/authorization";
import { apiError, apiSuccess } from "@/lib/api/response";
import {
  canWriteComponent, getComponentById, REVIEW_STATUS_READ_ONLY_MESSAGE, updateComponentAdminFields,
} from "@/lib/components/queries";
import { componentCreateBaseSchema } from "@/lib/components/schemas";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  AI_CACHE?: KVNamespace;
}

/** Same cap as componentCreateBaseSchema.description (schemas.ts). */
const DESCRIPTION_MAX_LENGTH = 4000;

const bodySchema = z
  .object({ description: z.string().max(DESCRIPTION_MAX_LENGTH).nullable() })
  .strict();

/** True when the body names review_status at all: refused with its own message, not the strict-key one. */
function namesReviewStatus(body: unknown): boolean {
  return typeof body === "object" && body !== null && "review_status" in body;
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const startTime = performance.now();
  const requestId = crypto.randomUUID().slice(0, 16);
  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env as Env | undefined;
    if (!env?.DB) return apiError("internal_error", "Service temporarily unavailable", { status: 503, requestId });
    const auth = await authenticateRequest(request, env);
    if (!auth.success) return apiError("authentication_error", auth.error, { status: auth.status, requestId });
    const authz = requireRole(auth.context, "admin");
    if (!authz.authorized) return apiError("authorization_error", authz.error, { status: authz.status, requestId });
    const { id } = await params;
    if (!componentCreateBaseSchema.shape.id.safeParse(id).success) {
      return apiError("validation_error", "Invalid component id", { requestId });
    }
    let body: unknown;
    try {
      body = await request.json();
    } catch {
      // malformed JSON is a client error and is answered with 400, not logged
      return apiError("validation_error", "Invalid JSON body", { requestId });
    }
    if (namesReviewStatus(body)) {
      return apiError("validation_error", REVIEW_STATUS_READ_ONLY_MESSAGE, {
        requestId,
        details: { issues: [{ path: "review_status", message: REVIEW_STATUS_READ_ONLY_MESSAGE }] },
      });
    }
    const parsed = bodySchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
      });
    }
    const tenantId = auth.context.tenantId;
    const existing = await getComponentById(env.DB, tenantId, id);
    if (!existing) return apiError("validation_error", "Component not found", { status: 404, requestId });
    if (!canWriteComponent(existing.tenant_id, tenantId)) {
      return apiError("authorization_error", "This catalogue row is outside your tenant's write scope", { status: 403, requestId });
    }
    await updateComponentAdminFields(env.DB, id, parsed.data);
    // A 200 must carry the persisted row: a row gone since the check (e.g. a concurrent delete) is a 404.
    const component = await getComponentById(env.DB, tenantId, id);
    if (!component) return apiError("validation_error", "Component not found", { status: 404, requestId });
    return apiSuccess({ component }, { standard: "EBATT-570", requestId, responseTimeMs: Math.round(performance.now() - startTime) });
  } catch (error) {
    console.error(JSON.stringify({
      event: "component_patch_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", { requestId });
  }
}
