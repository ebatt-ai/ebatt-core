/**
 * Content-addressed R2 storage for document register (EBATT-029A Sprint 3).
 * SHA-256 deduplication: identical files stored once at objects/{sha256}.
 * Staging area at staging/{docId}/{versionId} for upload validation.
 */
import type { R2Bucket } from '@/lib/cloudflare-types';

/** Maximum upload size: 50 MB. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024;

/**
 * Compute SHA-256 hex digest of file content.
 * Uses Web Crypto API (available in CF Workers).
 */
export async function computeSha256(data: ArrayBuffer): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Stage file to R2 temporary location before finalization.
 * Returns the staging key for subsequent finalize call.
 */
export async function stageUpload(
  bucket: R2Bucket,
  docId: string,
  versionId: string,
  data: ArrayBuffer,
  contentType?: string,
): Promise<string> {
  const stagingKey = `staging/${docId}/${versionId}`;
  await bucket.put(stagingKey, data, {
    httpMetadata: contentType ? { contentType } : undefined,
  });
  return stagingKey;
}

/**
 * Finalize upload: verify hash, move to content-addressed key, clean staging.
 *
 * 1. Read staged file from R2
 * 2. Compute SHA-256 and compare with expected
 * 3. If match: copy to objects/{sha256} (skip if already exists — dedup)
 * 4. Delete staging key
 * 5. If mismatch: delete staging, throw error
 */
export async function finalizeUpload(
  bucket: R2Bucket,
  stagingKey: string,
  expectedSha256: string,
): Promise<{ r2Key: string; fileSizeBytes: number }> {
  const staged = await bucket.get(stagingKey);
  if (!staged) {
    throw new Error(`Staged file not found: ${stagingKey}`);
  }

  const data = await staged.arrayBuffer();
  const actualSha256 = await computeSha256(data);

  if (actualSha256 !== expectedSha256) {
    await bucket.delete(stagingKey);
    throw new Error(
      `SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`,
    );
  }

  const r2Key = `objects/${actualSha256}`;

  // Deduplication: skip PUT if content-addressed key already exists
  const existing = await bucket.head(r2Key);
  if (!existing) {
    await bucket.put(r2Key, data);
  }

  // Clean up staging
  await bucket.delete(stagingKey);

  return { r2Key, fileSizeBytes: data.byteLength };
}

/**
 * Combined stage + finalize in a single call.
 * Computes SHA-256, stores at content-addressed key, returns metadata.
 * Used by the upload route for single-request flow.
 */
export async function uploadAndFinalize(
  bucket: R2Bucket,
  docId: string,
  data: ArrayBuffer,
  contentType?: string,
): Promise<{ sha256: string; r2Key: string; fileSizeBytes: number }> {
  const sha256 = await computeSha256(data);
  const r2Key = `objects/${sha256}`;

  // Deduplication: skip PUT if content-addressed key already exists
  const existing = await bucket.head(r2Key);
  if (!existing) {
    await bucket.put(r2Key, data, {
      httpMetadata: contentType ? { contentType } : undefined,
    });
  }

  return { sha256, r2Key, fileSizeBytes: data.byteLength };
}
