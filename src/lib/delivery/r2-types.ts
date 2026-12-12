/**
 * Minimal R2 types for CloudFlare Worker bindings.
 * Single source of truth for the PDF, feedback and datasheet R2 bucket accessors.
 */
export interface R2Bucket {
  put(
    key: string,
    value: ArrayBuffer | ReadableStream | string,
    options?: {
      httpMetadata?: { contentType?: string; contentDisposition?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<{ key: string; size: number }>;

  get(key: string): Promise<{
    key: string;
    size: number;
    body: ReadableStream;
    text(): Promise<string>;
    arrayBuffer(): Promise<ArrayBuffer>;
  } | null>;

  delete(key: string): Promise<void>;
}

export function getPDFBucket(): R2Bucket {
  // opennextjs-cloudflare stores R2 bindings in AsyncLocalStorage context,
  // NOT on globalThis. Only string env vars are copied to process.env.
  const cfContext = (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env?: Record<string, unknown> } | undefined;
  if (cfContext?.env?.PDF_STORAGE) {
    return cfContext.env.PDF_STORAGE as R2Bucket;
  }

  // Fallback: direct globalThis (for unit tests that mock globalThis.PDF_STORAGE)
  const bucket = (globalThis as Record<string, unknown>).PDF_STORAGE as
    | R2Bucket
    | undefined;
  if (!bucket) {
    throw new Error(
      "PDF_STORAGE R2 binding not available. " +
        "Check wrangler.toml [[r2_buckets]] and CloudFlare context.",
    );
  }
  return bucket;
}

export function getFeedbackBucket(): R2Bucket {
  const cfContext = (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env?: Record<string, unknown> } | undefined;
  if (cfContext?.env?.FEEDBACK_SCREENSHOTS) {
    return cfContext.env.FEEDBACK_SCREENSHOTS as R2Bucket;
  }

  const bucket = (globalThis as Record<string, unknown>).FEEDBACK_SCREENSHOTS as
    | R2Bucket
    | undefined;
  if (!bucket) {
    throw new Error(
      "FEEDBACK_SCREENSHOTS R2 binding not available. " +
        "Check wrangler.jsonc [[r2_buckets]] and CloudFlare context.",
    );
  }
  return bucket;
}

/**
 * Access the DATASHEET_STORAGE R2 bucket (bucket `ebatt-datasheets`), where the
 * EBATT-317 promotion engine mirrors battery datasheets/certs under
 * `objects/{sha256}`. EBATT-319 Sprint 3 streams these bytes via the token-proxied
 * download route. Mirrors getFeedbackBucket() / getPDFBucket().
 */
export function getDatasheetBucket(): R2Bucket {
  const cfContext = (globalThis as Record<string | symbol, unknown>)[
    Symbol.for("__cloudflare-context__")
  ] as { env?: Record<string, unknown> } | undefined;
  if (cfContext?.env?.DATASHEET_STORAGE) {
    return cfContext.env.DATASHEET_STORAGE as R2Bucket;
  }

  const bucket = (globalThis as Record<string, unknown>).DATASHEET_STORAGE as
    | R2Bucket
    | undefined;
  if (!bucket) {
    throw new Error(
      "DATASHEET_STORAGE R2 binding not available. " +
        "Check wrangler.jsonc [[r2_buckets]] and CloudFlare context.",
    );
  }
  return bucket;
}
