// src/lib/api/atlas-shared-secret.ts (EBATT-239, Sprint 2)
// Workers-safe constant-time comparison for the plaintext X-Atlas-Ingest-Secret
// shared secret (the atlas read client sends the secret verbatim, NOT an HMAC —
// see spec §4 / atlas/reactor/handlers/approved.py:60).
//
// Mirrors the constant-time intent of src/lib/delivery/pdf-storage.ts:51
// (timingSafeEqual) but is self-contained on Web Crypto so it never imports
// node:crypto (availability on the Workers runtime is conditional). Both sides
// are HMACed under a per-call random key, so the compared digests are always
// fixed-length (32 bytes) — no input-length leak — before the byte-XOR compare.

/**
 * Constant-time compare of a caller-provided secret against the expected one.
 * Returns false when `provided` is null/empty. Never throws on length mismatch
 * (the HMAC step normalizes both inputs to a fixed-length digest first).
 */
export async function verifyAtlasSharedSecret(
  provided: string | null,
  expected: string,
): Promise<boolean> {
  if (!provided) return false;

  const enc = new TextEncoder();
  const keyBytes = crypto.getRandomValues(new Uint8Array(32));
  const key = await crypto.subtle.importKey(
    "raw",
    keyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );

  const a = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(provided)),
  );
  const b = new Uint8Array(
    await crypto.subtle.sign("HMAC", key, enc.encode(expected)),
  );

  // Fixed-length digests (both 32 bytes) → constant-time XOR accumulate.
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a[i] ^ b[i];
  }
  return diff === 0;
}
