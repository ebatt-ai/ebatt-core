/**
 * Anonymous-session cookie primitives (EBATT-216 Sprint 1).
 *
 * Issued by `authenticateRequestAllowAnon` (Sprint 2) the first time a chat
 * request arrives without a session cookie or API key. The id is a UUID v4
 * and the cookie carries the standard {HttpOnly, Secure, SameSite=Lax,
 * Path=/, Max-Age=30d} flag set so it survives short tab closures and is
 * inaccessible to client JS.
 *
 * Pure library code — no network, no D1, no env access.
 */
import { z } from "zod";

export const ANON_COOKIE_NAME = "ebatt_anon_sid";
/** 30 days in seconds. */
export const ANON_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 30;

export const anonSessionIdSchema = z
  .string()
  .uuid({ message: "anon session id must be a UUID v4" });

/**
 * Read-only parse of the incoming Cookie header.
 * Returns the anon id only when the cookie is present AND its value is a
 * well-formed UUID. Returns null on any failure (absent, malformed, parse error).
 */
export function readAnonCookie(request: Request): string | null {
  try {
    const header = request.headers.get("cookie");
    if (!header) return null;

    for (const segment of header.split(";")) {
      const eq = segment.indexOf("=");
      if (eq < 0) continue;
      const name = segment.slice(0, eq).trim();
      if (name !== ANON_COOKIE_NAME) continue;
      const value = segment.slice(eq + 1).trim();
      const parsed = anonSessionIdSchema.safeParse(value);
      return parsed.success ? parsed.data : null;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Generate a new UUID v4 anon id using the Workers-native crypto API.
 */
export function generateAnonId(): string {
  return crypto.randomUUID();
}

/**
 * Build the `Set-Cookie` header value with the fixed flag set.
 * Caller appends to a Headers object; this function does not touch the network.
 */
export function buildAnonCookieHeader(id: string): string {
  return [
    `${ANON_COOKIE_NAME}=${id}`,
    `Max-Age=${ANON_COOKIE_MAX_AGE_SECONDS}`,
    "Path=/",
    "SameSite=Lax",
    "Secure",
    "HttpOnly",
  ].join("; ");
}
