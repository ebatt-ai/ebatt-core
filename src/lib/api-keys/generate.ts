/**
 * API key generation and hashing for eBatt.ai.
 * Key format: ek_live_ + 32 random bytes as base64url (~48 chars total).
 * Hash: SHA-256 via Web Crypto API (available on CF Workers).
 */

const KEY_PREFIX = "ek_live_";
const KEY_BYTES = 32;
const ID_PREFIX = "ak_";
const ID_LENGTH = 12;
const DISPLAY_PREFIX_LENGTH = 8;

/** Generate a unique API key ID (e.g., 'ak_abc123def456'). */
export function generateApiKeyId(): string {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let id = "";
  for (let i = 0; i < ID_LENGTH; i++) {
    id += chars[Math.floor(Math.random() * chars.length)];
  }
  return `${ID_PREFIX}${id}`;
}

/** Generate a raw API key: ek_live_ + base64url(32 random bytes). */
export function generateRawKey(): string {
  const bytes = new Uint8Array(KEY_BYTES);
  crypto.getRandomValues(bytes);
  const base64 = btoa(String.fromCharCode(...bytes));
  const base64url = base64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  return `${KEY_PREFIX}${base64url}`;
}

/** Extract the display prefix from a raw key (first 8 chars after ek_live_). */
export function extractKeyPrefix(rawKey: string): string {
  const body = rawKey.slice(KEY_PREFIX.length);
  return `${KEY_PREFIX}${body.slice(0, DISPLAY_PREFIX_LENGTH)}`;
}

/** SHA-256 hash a raw key via Web Crypto API. Returns hex string. */
export async function hashKey(rawKey: string): Promise<string> {
  const encoded = new TextEncoder().encode(rawKey);
  const hashBuffer = await crypto.subtle.digest("SHA-256", encoded);
  const hashArray = new Uint8Array(hashBuffer);
  return Array.from(hashArray, (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Generate a full API key: returns raw key, hash, and display prefix. */
export async function generateApiKey(): Promise<{
  rawKey: string;
  keyHash: string;
  keyPrefix: string;
}> {
  const rawKey = generateRawKey();
  const keyHash = await hashKey(rawKey);
  const keyPrefix = extractKeyPrefix(rawKey);
  return { rawKey, keyHash, keyPrefix };
}
