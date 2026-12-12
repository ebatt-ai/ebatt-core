/**
 * Cloudflare Turnstile server-side verification (EBATT-216 Sprint 3).
 *
 * POSTs the client-supplied token to Cloudflare's siteverify endpoint and
 * returns a discriminated-union result. Parses the response via the Zod
 * schema defined in {@link ./types}; defensive against malformed JSON and
 * network failures so callers never see thrown errors from this path.
 *
 * @see https://developers.cloudflare.com/turnstile/get-started/server-side-validation/
 */
import { turnstileSiteverifyResponseSchema } from "./types";

const ENDPOINT =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type VerifyTurnstileResult =
  | { ok: true }
  | { ok: false; errorCodes: string[] };

export async function verifyTurnstileToken(
  token: string,
  secret: string,
  remoteIp?: string,
): Promise<VerifyTurnstileResult> {
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  if (remoteIp) form.append("remoteip", remoteIp);

  try {
    const res = await fetch(ENDPOINT, { method: "POST", body: form });
    if (!res.ok) {
      return { ok: false, errorCodes: [`http_${res.status}`] };
    }
    const raw = await res.json();
    const parsed = turnstileSiteverifyResponseSchema.safeParse(raw);
    if (!parsed.success) {
      return { ok: false, errorCodes: ["invalid-response-shape"] };
    }
    if (parsed.data.success) return { ok: true };
    return {
      ok: false,
      errorCodes: parsed.data["error-codes"] ?? ["unknown"],
    };
  } catch {
    return { ok: false, errorCodes: ["network-error"] };
  }
}
