/**
 * EBATT-317 Sprint 5 — preamble for the promote-product route (split out to keep
 * `route.ts` under the 300-line file gate). Holds the route's `Env`, the request
 * Zod schema, the in-memory 10/hour rate limit, and the verbatim super_admin
 * 503/401/403 preamble (curation-route donor). Route-specific but co-tested via the
 * route matrix; no server-only import, no forbidden Worker builtins.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { requirePlatformRole } from "@/lib/api/authorization";
import { apiError } from "@/lib/api/response";
import type { D1Database, R2Bucket, KVNamespace } from "@/lib/cloudflare-types";

export interface Env {
  DB: D1Database;
  DATASHEET_STORAGE: R2Bucket;
  AI_CACHE?: KVNamespace;
  ATLAS_API_BASE_URL?: string;
  ATLAS_ADMIN_TOKEN?: string;
}

/** SPEC §4 request contract (verbatim). */
export const promoteProductSchema = z.object({
  atlasProductId: z.string().min(1),
  documents: z
    .array(
      z.object({
        ref: z.string().min(1),
        mode: z.enum(["mirror", "link_only"]),
      }),
    )
    .max(20)
    .default([]),
  overwriteExisting: z.boolean().default(false),
  overrideSourceBalance: z.boolean().default(false),
  notes: z.string().max(2000).optional(),
});
export type PromoteRequest = z.infer<typeof promoteProductSchema>;

// In-memory rate limit (10/hour/user), keyed on userId — `extract-datasheet`
// precedent; no shared helper exists across the atlas admin routes.
const promoteRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX = 10;

/** True while under the per-user hourly cap (and consumes one token). */
export function checkPromoteRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = promoteRateMap.get(userId);
  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    promoteRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }
  if (entry.count >= RATE_LIMIT_MAX) return false;
  entry.count++;
  return true;
}

export interface AuthContext {
  userId: string;
  email: string;
  env: Env;
}
export type AuthOutcome =
  | ({ ok: true } & AuthContext)
  | { ok: false; response: Response };

/**
 * Shared 503/401/403 preamble (curation-route donor, adapted for the extra R2/KV
 * bindings this route needs). 503 when the DB OR the R2 bucket binding is absent.
 * On success carries userId/email + the full env.
 */
export async function authorizeSuperAdmin(
  request: NextRequest,
  requestId: string,
): Promise<AuthOutcome> {
  const cfEnv = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
  const env: Env = {
    DB: cfEnv?.DB,
    DATASHEET_STORAGE: cfEnv?.DATASHEET_STORAGE,
    AI_CACHE: cfEnv?.AI_CACHE,
    ATLAS_API_BASE_URL: cfEnv?.ATLAS_API_BASE_URL,
    ATLAS_ADMIN_TOKEN: cfEnv?.ATLAS_ADMIN_TOKEN,
  };
  if (!env.DB || !env.DATASHEET_STORAGE) {
    return {
      ok: false,
      response: apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      }),
    };
  }
  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return {
      ok: false,
      response: apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      }),
    };
  }
  const authz = requirePlatformRole(auth.context, "super_admin");
  if (!authz.authorized) {
    return {
      ok: false,
      response: apiError("authorization_error", authz.error, {
        status: authz.status,
        requestId,
      }),
    };
  }
  return { ok: true, userId: auth.context.userId, email: auth.context.email, env };
}
