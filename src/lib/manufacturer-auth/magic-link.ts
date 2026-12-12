/**
 * Manufacturer magic link token generation and verification.
 * Tokens stored on manufacturer_users table (verification_token, verification_expires).
 * 15-minute TTL, single-use.
 */
import type { ManufacturerAuthResult } from "../../../generated/types";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  createManufacturerSession,
  MFR_SESSION_CONFIG,
} from "./session";

interface CloudflareEnv {
  DB: D1Database;
}

/**
 * Initiate manufacturer login: set verification token on manufacturer_users.
 * Returns the token on success, null if email not found or account inactive.
 */
export async function initiateManufacturerLogin(
  email: string,
  env: CloudflareEnv,
): Promise<{ token: string; firstName: string | null } | null> {
  const user = await env.DB.prepare(
    `SELECT id, first_name, account_status
     FROM manufacturer_users
     WHERE email = ? AND account_status = 'active'`,
  )
    .bind(email.toLowerCase())
    .first<{ id: string; first_name: string | null; account_status: string }>();

  if (!user) return null;

  const token = generateToken();
  const expires =
    Math.floor(Date.now() / 1000) +
    MFR_SESSION_CONFIG.MAGIC_LINK_TTL_MINUTES * 60;

  await env.DB.prepare(
    `UPDATE manufacturer_users
     SET verification_token = ?, verification_expires = ?, updated_at = ?
     WHERE id = ?`,
  )
    .bind(token, expires, Math.floor(Date.now() / 1000), user.id)
    .run();

  return { token, firstName: user.first_name };
}

/**
 * Complete manufacturer login: validate token, create session.
 * Clears token after use (single-use).
 * Returns auth result + session ID for cookie creation.
 */
export async function completeManufacturerLogin(
  token: string,
  request: Request,
  env: CloudflareEnv,
): Promise<{ auth: ManufacturerAuthResult; sessionId: string } | null> {
  const now = Math.floor(Date.now() / 1000);

  const user = await env.DB.prepare(
    `SELECT id, manufacturer_id, email, first_name, last_name, role, account_status
     FROM manufacturer_users
     WHERE verification_token = ? AND verification_expires > ? AND account_status = 'active'`,
  )
    .bind(token, now)
    .first<{
      id: string;
      manufacturer_id: number;
      email: string;
      first_name: string | null;
      last_name: string | null;
      role: string;
      account_status: string;
    }>();

  if (!user) return null;

  // Clear token (single-use) + mark email verified + update last_login
  await env.DB.prepare(
    `UPDATE manufacturer_users
     SET verification_token = NULL,
         verification_expires = NULL,
         email_verified = 1,
         last_login = ?,
         updated_at = ?
     WHERE id = ?`,
  )
    .bind(now, now, user.id)
    .run();

  // Create session
  const session = await createManufacturerSession(user.id, request, env);

  return {
    auth: {
      manufacturerId: user.manufacturer_id,
      manufacturerUserId: user.id,
      email: user.email,
      role: user.role as ManufacturerAuthResult["role"],
    },
    sessionId: session.id,
  };
}

/** Generate a 32-byte cryptographically secure hex token. */
function generateToken(): string {
  const array = new Uint8Array(32);
  crypto.getRandomValues(array);
  return Array.from(array, (byte) => byte.toString(16).padStart(2, "0")).join(
    "",
  );
}
