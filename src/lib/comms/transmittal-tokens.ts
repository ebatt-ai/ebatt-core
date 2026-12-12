/**
 * Transmittal download tokens (EBATT-217 Sprint 3).
 *
 * HMAC-SHA256 signed tokens that grant session-less access to a transmittal
 * and its pinned document versions. Emailed to recipients in Sprint 4/5.
 *
 * Format: `<base64url(payloadJSON)>.<base64url(hmacSHA256(payloadJSON, secret))>`
 * Default TTL: 60 days (5,184,000 seconds).
 *
 * Uses Web Crypto (`crypto.subtle`) only — no Node builtins. Signature
 * compare goes through `crypto.subtle.verify`, which performs constant-time
 * comparison at the crypto implementation level (do NOT roll your own).
 *
 * Return contract is a discriminated union — none of the four happy-path
 * failure modes throw. Callers switch on `result.valid` and, when false,
 * on `result.reason`.
 */

export interface TransmittalTokenPayload {
  /** Transmittal row ID this token authorises. */
  transmittalId: string;
  /** Issued-at, unix seconds. */
  iat: number;
  /** Expires-at, unix seconds. `exp <= now` is expired (strict). */
  exp: number;
}

export type TokenResolveResult =
  | { valid: false; reason: 'malformed' | 'bad_signature' | 'expired' }
  | { valid: true; payload: TransmittalTokenPayload };

const DEFAULT_TTL_SECONDS = 60 * 24 * 60 * 60; // 60 days

const encoder = new TextEncoder();

// --- base64url helpers (no padding, no Buffer) ---

function toBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  // btoa is globally available in the Workers runtime.
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(input: string): Uint8Array {
  // Reject anything outside the base64url alphabet up-front.
  if (!/^[A-Za-z0-9_-]*$/.test(input)) {
    throw new Error('invalid base64url');
  }
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') +
    '='.repeat((4 - (input.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

async function importHmacKey(secret: string, usage: 'sign' | 'verify'): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    [usage],
  );
}

function isValidPayload(raw: unknown): raw is TransmittalTokenPayload {
  if (typeof raw !== 'object' || raw === null) return false;
  const r = raw as Record<string, unknown>;
  return (
    typeof r.transmittalId === 'string' &&
    r.transmittalId.length > 0 &&
    typeof r.iat === 'number' &&
    Number.isFinite(r.iat) &&
    typeof r.exp === 'number' &&
    Number.isFinite(r.exp)
  );
}

/**
 * Build a signed token for the given transmittal. TTL defaults to 60 days.
 */
export async function generateTransmittalToken(
  transmittalId: string,
  secret: string,
  ttlSeconds?: number,
): Promise<string> {
  const iat = Math.floor(Date.now() / 1000);
  const exp = iat + (ttlSeconds ?? DEFAULT_TTL_SECONDS);
  const payload: TransmittalTokenPayload = { transmittalId, iat, exp };
  const payloadJson = JSON.stringify(payload);
  const payloadBytes = encoder.encode(payloadJson);
  const payloadB64 = toBase64Url(payloadBytes);

  const key = await importHmacKey(secret, 'sign');
  const sigBuf = await crypto.subtle.sign('HMAC', key, payloadBytes);
  const sigB64 = toBase64Url(new Uint8Array(sigBuf));

  return `${payloadB64}.${sigB64}`;
}

/**
 * Parse and verify a token. Never throws on the four happy-path failure modes
 * (malformed / bad_signature / expired / valid). `nowSeconds` is injectable
 * for tests; defaults to the current wall clock.
 */
export async function resolveTransmittalToken(
  token: string,
  secret: string,
  nowSeconds?: number,
): Promise<TokenResolveResult> {
  if (typeof token !== 'string' || token.length === 0) {
    return { valid: false, reason: 'malformed' };
  }

  const dot = token.indexOf('.');
  if (dot < 0 || dot === token.length - 1 || token.indexOf('.', dot + 1) !== -1) {
    return { valid: false, reason: 'malformed' };
  }

  const payloadB64 = token.slice(0, dot);
  const sigB64 = token.slice(dot + 1);

  let payloadBytes: Uint8Array;
  let sigBytes: Uint8Array;
  try {
    payloadBytes = fromBase64Url(payloadB64);
    sigBytes = fromBase64Url(sigB64);
  } catch {
    return { valid: false, reason: 'malformed' };
  }

  let payload: unknown;
  try {
    payload = JSON.parse(new TextDecoder().decode(payloadBytes));
  } catch {
    return { valid: false, reason: 'malformed' };
  }

  if (!isValidPayload(payload)) {
    return { valid: false, reason: 'malformed' };
  }

  const key = await importHmacKey(secret, 'verify');
  // BufferSource cast: TS DOM lib types SharedArrayBuffer as a valid
  // ArrayBufferLike variant; Web Crypto runtime accepts both. Cast avoids
  // TS2345 without changing runtime semantics.
  const ok = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes as BufferSource,
    payloadBytes as BufferSource,
  );
  if (!ok) {
    return { valid: false, reason: 'bad_signature' };
  }

  const now = nowSeconds ?? Math.floor(Date.now() / 1000);
  if (payload.exp <= now) {
    return { valid: false, reason: 'expired' };
  }

  return { valid: true, payload };
}
