/**
 * DELETE /api/v1/api-keys/[id] — Revoke an API key (soft delete).
 * Session auth required. Only key owner can revoke.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { revokeApiKey } from "@/lib/api-keys/queries";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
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

    // Only session auth can revoke keys (not API key auth)
    if (auth.context.authMethod !== "session") {
      return apiError(
        "authorization_error",
        "API keys can only be revoked via session authentication.",
        { status: 403, requestId },
      );
    }

    const { id: keyId } = await params;
    if (!keyId) {
      return apiError("validation_error", "API key ID is required", {
        requestId,
      });
    }

    const revoked = await revokeApiKey(env.DB, keyId, auth.context.userId);
    if (!revoked) {
      return apiError(
        "validation_error",
        "API key not found, already revoked, or not owned by you.",
        { status: 404, requestId },
      );
    }

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { id: keyId, revoked: true },
      { standard: "EBATT-030", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "api_key_revoke_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
