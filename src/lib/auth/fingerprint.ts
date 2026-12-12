/**
 * Request fingerprint primitive (EBATT-216 Sprint 1).
 *
 * SHA-256 hex digest over (User-Agent, IP, Accept-Language). Used as a
 * second rate-limit key alongside the IP so two anon users behind the same
 * NAT aren't both throttled by one actor's behaviour.
 *
 * The fingerprint is NOT a tracking identifier — it is never persisted to
 * D1, never returned to the client, and is re-derived per request. See
 * spec §11 KU 5 for the input-set tuning Known Unknown.
 *
 * SHA-256 hex pattern mirrors src/lib/doc-register/storage.ts (computeSha256).
 */

export interface FingerprintInputs {
  readonly userAgent: string | null;
  readonly ip: string | null;
  readonly acceptLanguage: string | null;
}

/**
 * Compute the 64-char lowercase hex SHA-256 fingerprint.
 * Null inputs are normalised to the empty string before hashing so the
 * function never throws on a missing header.
 */
export async function computeFingerprint(
  inputs: FingerprintInputs,
): Promise<string> {
  const payload = [
    inputs.userAgent ?? "",
    inputs.ip ?? "",
    inputs.acceptLanguage ?? "",
  ].join("|");
  const data = new TextEncoder().encode(payload);
  const buf = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Pull (User-Agent, CF-Connecting-IP || X-Forwarded-For first hop, Accept-Language)
 * from a Workers/Next.js Request. CF-Connecting-IP is preferred and trusted on
 * Cloudflare Workers; X-Forwarded-For is a fallback for local/dev environments.
 */
export function extractFingerprintInputs(request: Request): FingerprintInputs {
  const headers = request.headers;
  const cfIp = headers.get("cf-connecting-ip");
  const xff = headers.get("x-forwarded-for");
  const ip = cfIp ?? (xff ? xff.split(",")[0].trim() : null);
  return {
    userAgent: headers.get("user-agent"),
    ip,
    acceptLanguage: headers.get("accept-language"),
  };
}
