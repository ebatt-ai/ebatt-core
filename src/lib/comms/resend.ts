/**
 * Minimal shared Resend sender (raw fetch, no SDK).
 *
 * The Resend API key is passed in by the caller (NOT read from process.env)
 * so Workers routes can supply the value they already resolve from the
 * Cloudflare context
 * ((globalThis)[Symbol.for('__cloudflare-context__')].env.RESEND_API_KEY) —
 * the same source the working expert-notification path uses. Mirrors the
 * per-recipient raw-fetch in src/lib/comms/email-dispatch.ts.
 *
 * Fail-open: returns false on missing key, non-2xx, or network error; never
 * throws. Callers MUST NOT let the email outcome affect their primary work.
 *
 * The origin is Resend's unless the caller passes a loopback `apiBase` (EBATT-733 test seam).
 */
export interface SendResendEmailParams {
  apiKey: string;
  from: string;
  to: string | string[];
  subject: string;
  text?: string;
  html?: string;
  /** Resend deduplicates a repeated key within its idempotency window (EBATT-707 A3). */
  idempotencyKey?: string;
  /**
   * Test seam (EBATT-733): a loopback origin, e.g. `http://127.0.0.1:4010`, that replaces the Resend
   * API origin. Honoured only when it is exactly http://localhost or http://127.0.0.1 with an
   * optional port; every other value is ignored. Unset in production.
   */
  apiBase?: string;
}

const RESEND_API_ORIGIN = 'https://api.resend.com';
/** Exact origin only: no path, no trailing slash, no userinfo, no https, no other host. */
const LOOPBACK_ORIGIN = /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/;

/** The emails endpoint: the loopback override when `apiBase` is one, otherwise Resend's. */
export function resendEmailsUrl(apiBase: string | undefined): string {
  const origin = apiBase !== undefined && LOOPBACK_ORIGIN.test(apiBase) ? apiBase : RESEND_API_ORIGIN;
  return `${origin}/emails`;
}

export async function sendResendEmail(
  params: SendResendEmailParams,
): Promise<boolean> {
  if (!params.apiKey) return false;
  try {
    const response = await fetch(resendEmailsUrl(params.apiBase), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
        ...(params.idempotencyKey !== undefined ? { "Idempotency-Key": params.idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: params.from,
        to: params.to,
        subject: params.subject,
        ...(params.text !== undefined ? { text: params.text } : {}),
        ...(params.html !== undefined ? { html: params.html } : {}),
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}
