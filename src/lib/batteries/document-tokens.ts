/**
 * EBATT-319 Sprint 3a — HMAC-signed download tokens for `battery_documents`.
 *
 * Mirrors the live production PDF download-token pattern
 * (`src/lib/delivery/pdf-storage.ts:79-158`): payload → HMAC-SHA256 hex
 * signature → base64url. Node `crypto` (`createHmac`/`timingSafeEqual`) is
 * bridged by `nodejs_compat` and runs in production for PDF delivery, so it is
 * safe on the Workers runtime and is NOT flagged by `npm run guard:worker`
 * (which only blocks `fs`/`path`/`os`/`child_process` + server-side
 * `renderToBuffer`).
 *
 * The token shares `SECRET_DOWNLOAD_KEY` with the PDF flow, so a constant
 * `scope: "battery-document"` is baked into the *signed* payload. A PDF token
 * (no `scope` field) therefore cannot be replayed against the document routes:
 * its signature was computed over a differently-shaped payload and the scope
 * check rejects it before signature verification. This satisfies SPEC §5's
 * "distinct secret scope prefix in the HMAC payload".
 *
 * Deviation D1 (plan-authorized): these functions are SYNCHRONOUS and read the
 * secret internally, matching the sync donor `generateDownloadToken` /
 * `verifyDownloadToken`, rather than SPEC §4's `async (secret, ...)` shape. The
 * bodies are pure `crypto` calls with no I/O, so there is nothing to await.
 */
import { createHmac, timingSafeEqual } from "crypto";

/** Default token lifetime — 24h. Shared with the mint route so the reported
 *  `expires_at` and the signed `exp` stay in lockstep. */
export const DOC_TOKEN_TTL_SECONDS = 86_400;

/** Constant scope discriminator baked into every signed payload. */
const TOKEN_SCOPE = "battery-document" as const;

/** The decoded, verified token contents returned to callers. */
export interface DocumentTokenPayload {
  documentId: string;
  /** Expiry as epoch **seconds**. */
  exp: number;
}

/** The exact object shape that is JSON-serialized and HMAC-signed. Key order
 *  is fixed (scope, documentId, exp) so generate and verify sign identical
 *  bytes. */
interface SignedPayload {
  scope: typeof TOKEN_SCOPE;
  documentId: string;
  exp: number;
}

function getSecret(): string {
  const key = process.env.SECRET_DOWNLOAD_KEY;
  if (!key) {
    throw new Error("SECRET_DOWNLOAD_KEY environment variable is not set");
  }
  return key;
}

function sign(payload: SignedPayload, secret: string): string {
  return createHmac("sha256", secret)
    .update(JSON.stringify(payload))
    .digest("hex");
}

function base64UrlEncode(json: string): string {
  return Buffer.from(json)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=/g, "");
}

function base64UrlDecode(token: string): string {
  const padded = token + "===".slice((token.length + 3) % 4);
  const base64 = padded.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(base64, "base64").toString("utf-8");
}

/**
 * Mint a base64url HMAC token authorizing download of one battery document.
 * Throws if `SECRET_DOWNLOAD_KEY` is unset (a misconfiguration, not user error).
 */
export function generateDocumentToken(
  documentId: string,
  ttlSeconds: number = DOC_TOKEN_TTL_SECONDS,
): string {
  const secret = getSecret();
  const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
  const payload: SignedPayload = { scope: TOKEN_SCOPE, documentId, exp };
  const signature = sign(payload, secret);
  return base64UrlEncode(JSON.stringify({ ...payload, signature }));
}

/**
 * Verify a token's scope, expiry, and HMAC signature (constant-time). Returns
 * the decoded `{ documentId, exp }` on success, or `null` on ANY failure — bad
 * format, expired, wrong/absent scope, or bad signature — without leaking which.
 */
export function verifyDocumentToken(token: string): DocumentTokenPayload | null {
  try {
    const secret = getSecret();
    const parsed = JSON.parse(base64UrlDecode(token)) as {
      scope?: unknown;
      documentId?: unknown;
      exp?: unknown;
      signature?: unknown;
    };

    if (parsed.scope !== TOKEN_SCOPE) return null;
    if (typeof parsed.documentId !== "string" || parsed.documentId.length === 0) {
      return null;
    }
    if (typeof parsed.exp !== "number" || !Number.isFinite(parsed.exp)) {
      return null;
    }
    if (typeof parsed.signature !== "string") return null;

    // Expiry (epoch seconds).
    if (parsed.exp <= Math.floor(Date.now() / 1000)) return null;

    const expected = sign(
      { scope: TOKEN_SCOPE, documentId: parsed.documentId, exp: parsed.exp },
      secret,
    );
    const sigBuf = Buffer.from(parsed.signature, "hex");
    const expBuf = Buffer.from(expected, "hex");
    if (sigBuf.length !== expBuf.length || !timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }

    return { documentId: parsed.documentId, exp: parsed.exp };
  } catch {
    return null;
  }
}
