/**
 * cal.com webhook signature verification + payload parsing (EBATT-283 Sprint 2).
 *
 * Workers-safe: Web Crypto (`crypto.subtle`) only — no Node builtins, so
 * `npm run guard:worker` stays green with ACKNOWLEDGED_FILES `[]`.
 *
 * cal.com signs the RAW request body with the shared `CALCOM_WEBHOOK_SECRET`
 * and sends the lowercase-hex HMAC-SHA256 digest in the `x-cal-signature-256`
 * header. The webhook route (S3) MUST read the body with `request.text()` (not
 * `.json()`) so the HMAC is computed over the exact signed bytes.
 *
 * Constant-time-compare note (SPEC §4.2): grepped the repo first —
 * `verifyAtlasSharedSecret` (src/lib/api/atlas-shared-secret.ts) and
 * `verifyAtlasIngestSignature` (src/lib/api/hmac-webhook.ts, via
 * `crypto.subtle.verify`) are the existing Web-Crypto constant-time helpers.
 * This module keeps a self-contained inline compare to stay within the
 * 2-file Sprint-2 scope and avoid a cross-domain (atlas-named) import; the
 * compare is fixed-length (always 64 hex chars expected) and XOR-accumulating,
 * matching the design contract in SPEC §5 Sprint 2.
 *
 * <!-- UNVERIFIED (SPEC §4.4 / §9): the exact header name `x-cal-signature-256`
 * and the "HMAC-SHA256 hex of raw body" scheme are version-dependent on the
 * self-hosted book.ethospower.ai instance and must be confirmed before S3 is
 * accepted. -->
 */
import { z } from 'zod';

const encoder = new TextEncoder();

/**
 * Constant-time HMAC-SHA256 verification using Web Crypto only.
 *
 * Recomputes the HMAC of `rawBody` under `secret`, hex-encodes it, and compares
 * it to `signatureHeader` in constant time. Returns false for a missing/empty
 * header and for any length or content mismatch. Never throws.
 */
export async function verifyCalcomSignature(
  rawBody: string,
  signatureHeader: string | null,
  secret: string,
): Promise<boolean> {
  if (!signatureHeader) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const mac = await crypto.subtle.sign('HMAC', key, encoder.encode(rawBody));
  const expected = [...new Uint8Array(mac)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');

  // Constant-time compare: equal-length guard (expected is always 64 hex chars,
  // a public/fixed value, so the length check leaks nothing) + XOR-accumulate.
  if (expected.length !== signatureHeader.length) return false;
  let diff = 0;
  for (let i = 0; i < expected.length; i++) {
    diff |= expected.charCodeAt(i) ^ signatureHeader.charCodeAt(i);
  }
  return diff === 0;
}

/** Zod schema for the subset of the cal.com webhook payload we consume. */
export const calcomWebhookSchema = z.object({
  triggerEvent: z.enum([
    'BOOKING_CREATED',
    'BOOKING_RESCHEDULED',
    'BOOKING_CANCELLED',
  ]),
  payload: z
    .object({
      uid: z.string().min(1),
      startTime: z.string().min(1), // ISO-8601; parsed to unix seconds
      metadata: z.record(z.string(), z.string()).optional(),
      // resolution fallback fields kept permissive — see §4.4
    })
    .passthrough(),
});

export type CalcomWebhookEvent = z.infer<typeof calcomWebhookSchema>;

/**
 * Convert a cal.com `startTime` (ISO-8601) to unix **seconds**.
 *
 * Returns null for an unparseable timestamp so the caller can decide how to
 * handle it (the S3 route treats a null as "no scheduled_at to record" rather
 * than 500'ing on bad input).
 */
export function startTimeToUnixSeconds(startTime: string): number | null {
  const ms = Date.parse(startTime);
  if (!Number.isFinite(ms)) return null;
  return Math.floor(ms / 1000);
}
