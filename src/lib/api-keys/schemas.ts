/**
 * Zod schemas for API key management endpoints.
 * Permissions are stored as comma-separated TEXT in D1.
 */
import { z } from "zod";

/** Valid permission strings for API keys. */
export const VALID_PERMISSIONS = [
  "calculate",
  "batteries:read",
  "spatial:read",
] as const;

export type ApiKeyPermission = (typeof VALID_PERMISSIONS)[number];

/** Schema for POST /api/v1/api-keys (create a new API key). */
export const createApiKeySchema = z.object({
  name: z
    .string()
    .min(1, "Key name is required")
    .max(100, "Key name must be 100 characters or fewer"),
  permissions: z
    .array(z.enum(VALID_PERMISSIONS))
    .min(1, "At least one permission is required")
    .default(["calculate"]),
});

export type CreateApiKeyInput = z.infer<typeof createApiKeySchema>;

/** Schema for GET /api/v1/api-keys (list user's keys). */
export const listApiKeysSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

export type ListApiKeysInput = z.infer<typeof listApiKeysSchema>;

/** Map D1 rate_limit_tier values to AuthContext rateLimitTier. */
export const RATE_LIMIT_TIER_MAP: Record<string, "free" | "basic" | "pro" | "enterprise"> = {
  standard: "free",
  basic: "basic",
  pro: "pro",
  enterprise: "enterprise",
};

/** Default rate limits per tier (requests per minute). */
export const RATE_LIMITS: Record<string, number> = {
  free: 60,
  basic: 120,
  pro: 300,
  enterprise: 1000,
};
