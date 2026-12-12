/**
 * POST /api/v1/api-keys — Create a new API key (returns raw key once).
 * GET  /api/v1/api-keys — List user's API keys (prefix only, never full key).
 * Session auth required (users manage their own keys via the web UI).
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { generateApiKey, generateApiKeyId } from "@/lib/api-keys/generate";
import { createApiKey, listApiKeysByUser } from "@/lib/api-keys/queries";
import { createApiKeySchema, listApiKeysSchema } from "@/lib/api-keys/schemas";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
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

    // Only session auth can create keys (not API key auth)
    if (auth.context.authMethod !== "session") {
      return apiError(
        "authorization_error",
        "API keys can only be created via session authentication.",
        { status: 403, requestId },
      );
    }

    const body = await request.json().catch(() => null);
    if (!body) {
      return apiError("validation_error", "Request body is required", {
        requestId,
      });
    }

    const parsed = createApiKeySchema.safeParse(body);
    if (!parsed.success) {
      return apiError("validation_error", "Invalid request body", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const { rawKey, keyHash, keyPrefix } = await generateApiKey();
    const keyId = generateApiKeyId();

    const keyRow = await createApiKey(env.DB, {
      id: keyId,
      keyHash,
      keyPrefix,
      tenantId: auth.context.tenantId,
      userId: auth.context.userId,
      name: parsed.data.name,
      permissions: parsed.data.permissions.join(","),
    });

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      {
        id: keyRow.id,
        key: rawKey,
        name: keyRow.name,
        permissions: keyRow.permissions.split(","),
        created_at: keyRow.created_at,
      },
      { standard: "EBATT-030", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "api_key_create_error",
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

    const url = new URL(request.url);
    const parsed = listApiKeysSchema.safeParse({
      page: url.searchParams.get("page") ?? undefined,
      pageSize: url.searchParams.get("pageSize") ?? undefined,
    });

    if (!parsed.success) {
      return apiError("validation_error", "Invalid query parameters", {
        requestId,
        details: { errors: parsed.error.flatten().fieldErrors },
      });
    }

    const result = await listApiKeysByUser(
      env.DB,
      auth.context.userId,
      auth.context.tenantId,
      parsed.data.page,
      parsed.data.pageSize,
    );

    const keys = result.keys.map((k) => ({
      id: k.id,
      key_prefix: k.key_prefix,
      name: k.name,
      permissions: k.permissions,
      rate_limit_tier: k.rate_limit_tier,
      created_at: k.created_at,
      last_used_at: k.last_used_at,
      is_active: !k.revoked_at,
    }));

    const responseTimeMs = Math.round(performance.now() - startTime);
    return apiSuccess(
      { keys, total: result.total, page: parsed.data.page, pageSize: parsed.data.pageSize },
      { standard: "EBATT-030", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "api_key_list_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
