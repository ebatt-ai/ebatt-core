/**
 * Atlas ingest webhook signature verification (EBATT-235).
 *
 * HMAC-SHA256 over `timestamp + "\n" + body`. Constant-time compare via
 * crypto.subtle.verify. Web Crypto only — no Node builtins.
 *
 * The ±5min timestamp window prevents replay-stale captures while tolerating
 * clock drift on the sending host (chrony keeps it under ~50ms in practice).
 */

export interface HmacVerifyResult {
  valid: boolean;
  reason?: 'missing_headers' | 'malformed_signature' | 'stale_timestamp' | 'bad_signature';
}

export interface VerifyOptions {
  /** Max allowed skew in seconds between request timestamp and now. Default 300 (±5min). */
  toleranceSeconds?: number;
  /** Injectable for tests. Default Math.floor(Date.now() / 1000). */
  nowSeconds?: number;
}

const encoder = new TextEncoder();

function hexToBytes(hex: string): Uint8Array {
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.length; i++) {
    bytes[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export async function verifyAtlasIngestSignature(
  body: string,
  signatureHex: string | null,
  timestampSeconds: string | null,
  secret: string,
  options?: VerifyOptions,
): Promise<HmacVerifyResult> {
  // 1. Presence check
  if (
    signatureHex == null || signatureHex === '' ||
    timestampSeconds == null || timestampSeconds === ''
  ) {
    return { valid: false, reason: 'missing_headers' };
  }

  // 2. Signature format check (HMAC-SHA256 = 32 bytes = 64 hex chars)
  if (signatureHex.length !== 64 || !/^[a-f0-9]{64}$/.test(signatureHex)) {
    return { valid: false, reason: 'malformed_signature' };
  }

  // 3. Timestamp parse — non-numeric is malformed, not stale
  const ts = Number(timestampSeconds);
  if (!Number.isFinite(ts)) {
    return { valid: false, reason: 'malformed_signature' };
  }

  // 4. Freshness check — use !== undefined so nowSeconds=0 stays a valid test input
  const now = options?.nowSeconds !== undefined ? options.nowSeconds : Math.floor(Date.now() / 1000);
  const tolerance = options?.toleranceSeconds !== undefined ? options.toleranceSeconds : 300;
  if (Math.abs(now - ts) > tolerance) {
    return { valid: false, reason: 'stale_timestamp' };
  }

  // 5. Build signed payload
  const payloadBytes = encoder.encode(`${timestampSeconds}\n${body}`);

  // 6. Hex-decode signature
  const sigBytes = hexToBytes(signatureHex);

  // 7. Import key (mirror transmittal-tokens.ts lines 62–69)
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  );

  // 8. Constant-time verify
  const ok = await crypto.subtle.verify(
    'HMAC',
    key,
    sigBytes as BufferSource,
    payloadBytes as BufferSource,
  );

  return ok ? { valid: true } : { valid: false, reason: 'bad_signature' };
}
