/**
 * Manufacturer portal auth middleware.
 * Reads ebatt_mfr_session cookie only — ignores engineer ebatt_session.
 * No API key path — manufacturers use session auth only.
 */
import type { ManufacturerAuthResult } from "../../../generated/types";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  extractManufacturerSessionId,
  getManufacturerSession,
} from "@/lib/manufacturer-auth/session";

export interface ManufacturerAuthContext {
  manufacturerId: number;
  manufacturerUserId: string;
  email: string;
  role: ManufacturerAuthResult["role"];
  sessionId: string;
}

interface CloudflareEnv {
  DB: D1Database;
}

export type ManufacturerAuthResult_MW =
  | { success: true; context: ManufacturerAuthContext }
  | { success: false; error: string; status: 401 | 403 };

/**
 * Authenticate a manufacturer request via ebatt_mfr_session cookie.
 * Returns ManufacturerAuthContext on success, error on failure.
 */
export async function authenticateManufacturerRequest(
  request: Request,
  env: CloudflareEnv,
): Promise<ManufacturerAuthResult_MW> {
  const sessionId = extractManufacturerSessionId(request);
  if (!sessionId) {
    return {
      success: false,
      error: "Manufacturer authentication required. Please log in at /manufacturer/login",
      status: 401,
    };
  }

  const result = await getManufacturerSession(sessionId, env);
  if (!result) {
    return {
      success: false,
      error: "Invalid or expired manufacturer session. Please log in again.",
      status: 401,
    };
  }

  return {
    success: true,
    context: {
      manufacturerId: result.user.manufacturerId,
      manufacturerUserId: result.user.id,
      email: result.user.email,
      role: result.user.role,
      sessionId,
    },
  };
}
