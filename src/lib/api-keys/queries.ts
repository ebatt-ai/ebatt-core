/**
 * D1 query functions for api_keys table (EBATT-030).
 * Raw SQL with parameter binding — no ORM.
 * Table created by migration 0002_api-keys-schema.sql.
 */
import type { D1Database } from "@/lib/cloudflare-types";
import { RATE_LIMIT_TIER_MAP } from "./schemas";

// --- Types ---

export interface ApiKeyRow {
  id: string;
  key_hash: string;
  key_prefix: string;
  tenant_id: string;
  user_id: string;
  name: string;
  permissions: string;
  rate_limit_tier: string;
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
}

export interface ApiKeyWithUser extends ApiKeyRow {
  user_email: string;
  user_role: string;
  /** The key owner's home tenant (users.tenant_id); MT-P0-S2 platform-role check. */
  user_tenant_id: string;
}

export interface CreateApiKeyParams {
  id: string;
  keyHash: string;
  keyPrefix: string;
  tenantId: string;
  userId: string;
  name: string;
  permissions: string;
}

// --- Create ---

export async function createApiKey(
  db: D1Database,
  params: CreateApiKeyParams,
): Promise<ApiKeyRow> {
  const result = await db
    .prepare(
      `INSERT INTO api_keys (id, key_hash, key_prefix, tenant_id, user_id, name, permissions)
       VALUES (?, ?, ?, ?, ?, ?, ?)
       RETURNING *`,
    )
    .bind(
      params.id,
      params.keyHash,
      params.keyPrefix,
      params.tenantId,
      params.userId,
      params.name,
      params.permissions,
    )
    .first<ApiKeyRow>();

  if (!result) {
    throw new Error("Failed to create API key");
  }
  return result;
}

// --- Read ---

/** Look up an API key by its SHA-256 hash. JOINs users for role and home tenant. */
export async function getApiKeyByHash(
  db: D1Database,
  keyHash: string,
): Promise<ApiKeyWithUser | null> {
  return db
    .prepare(
      `SELECT ak.*, u.email AS user_email, u.role AS user_role, u.tenant_id AS user_tenant_id
       FROM api_keys ak
       JOIN users u ON ak.user_id = u.id
       WHERE ak.key_hash = ?
         AND u.account_status = 'active'`,
    )
    .bind(keyHash)
    .first<ApiKeyWithUser>();
}

/** List API keys for a user (paginated). Never returns key_hash. */
export async function listApiKeysByUser(
  db: D1Database,
  userId: string,
  tenantId: string,
  page: number,
  pageSize: number,
): Promise<{ keys: Omit<ApiKeyRow, "key_hash">[]; total: number }> {
  const offset = (page - 1) * pageSize;

  const countResult = await db
    .prepare(
      `SELECT COUNT(*) AS total FROM api_keys
       WHERE user_id = ? AND tenant_id = ?`,
    )
    .bind(userId, tenantId)
    .first<{ total: number }>();

  const total = countResult?.total ?? 0;

  const keysResult = await db
    .prepare(
      `SELECT id, key_prefix, tenant_id, user_id, name, permissions,
              rate_limit_tier, created_at, last_used_at, revoked_at
       FROM api_keys
       WHERE user_id = ? AND tenant_id = ?
       ORDER BY created_at DESC
       LIMIT ? OFFSET ?`,
    )
    .bind(userId, tenantId, pageSize, offset)
    .all<Omit<ApiKeyRow, "key_hash">>();

  return {
    keys: keysResult.results ?? [],
    total,
  };
}

/** Get a single API key by ID (for owner verification). */
export async function getApiKeyById(
  db: D1Database,
  keyId: string,
  userId: string,
): Promise<ApiKeyRow | null> {
  return db
    .prepare(
      `SELECT * FROM api_keys WHERE id = ? AND user_id = ?`,
    )
    .bind(keyId, userId)
    .first<ApiKeyRow>();
}

// --- Update ---

/** Update last_used_at timestamp (fire-and-forget in auth middleware). */
export async function updateLastUsed(
  db: D1Database,
  keyId: string,
): Promise<void> {
  await db
    .prepare(
      `UPDATE api_keys SET last_used_at = datetime('now') WHERE id = ?`,
    )
    .bind(keyId)
    .run();
}

// --- Delete (soft) ---

/** Soft-delete an API key by setting revoked_at. Owner-only. */
export async function revokeApiKey(
  db: D1Database,
  keyId: string,
  userId: string,
): Promise<boolean> {
  const result = await db
    .prepare(
      `UPDATE api_keys SET revoked_at = datetime('now')
       WHERE id = ? AND user_id = ? AND revoked_at IS NULL`,
    )
    .bind(keyId, userId)
    .run();

  return (result.meta?.changes ?? 0) > 0;
}

// --- Helpers ---

/** Map D1 rate_limit_tier to AuthContext tier. */
export function mapRateLimitTier(
  dbTier: string,
): "free" | "basic" | "pro" | "enterprise" {
  return RATE_LIMIT_TIER_MAP[dbTier] ?? "free";
}
