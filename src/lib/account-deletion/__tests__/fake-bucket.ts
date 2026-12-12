// EBATT-900 AD_S3 (Sprint 2) — in-memory R2Bucket double for the sweep suites.
import type {
  R2Bucket, R2Object, R2ObjectBody, R2Objects, R2PutOptions,
} from "@/lib/cloudflare-types";

const encoder = new TextEncoder();

interface StoredObject {
  bytes: Uint8Array;
  httpMetadata?: R2PutOptions["httpMetadata"];
}

function objectFor(
  key: string, size: number, httpMetadata?: R2PutOptions["httpMetadata"],
): R2Object {
  return { key, size, etag: `etag-${key}`, uploaded: new Date(0), httpMetadata };
}

function bodyFor(
  key: string, bytes: Uint8Array, httpMetadata?: R2PutOptions["httpMetadata"],
): R2ObjectBody {
  return {
    ...objectFor(key, bytes.byteLength, httpMetadata),
    body: new ReadableStream<Uint8Array>({
      start(controller): void {
        controller.enqueue(Uint8Array.from(bytes));
        controller.close();
      },
    }),
    arrayBuffer: async (): Promise<ArrayBuffer> => Uint8Array.from(bytes).buffer,
    text: async (): Promise<string> => new TextDecoder().decode(bytes),
    json: function <T = unknown>(): Promise<T> {
      return Promise.resolve(JSON.parse(new TextDecoder().decode(bytes)) as T);
    },
    blob: async (): Promise<Blob> => new Blob([Uint8Array.from(bytes)]),
  };
}

async function toBytes(
  value: ArrayBuffer | Uint8Array | ReadableStream | string | Blob,
): Promise<Uint8Array> {
  if (typeof value === "string") return encoder.encode(value);
  if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
  if (value instanceof Uint8Array) return Uint8Array.from(value);
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  return new Uint8Array(await new Response(value).arrayBuffer());
}

/** A deterministic bucket with the listing, delete and failure hooks the sweep tests need. */
export class FakeBucket implements R2Bucket {
  private readonly objects = new Map<string, StoredObject>();
  private readonly failures = new Set<string>();
  private readonly hooks: Array<(key: string) => void> = [];
  /** Every key passed to delete, in call order. */
  readonly deleted: string[] = [];

  constructor(seed: readonly string[] = []) {
    for (const key of seed) this.objects.set(key, { bytes: encoder.encode(key) });
  }

  /** Live object keys, sorted. */
  get keys(): string[] {
    return [...this.objects.keys()].sort();
  }

  /** A delete of this key throws, so the sweep leaves its pending row behind. */
  failOn(key: string): void {
    this.failures.add(key);
  }

  /** Clears a `failOn` hook, so a retry on the same bucket succeeds (test helper). */
  stopFailing(key: string): void {
    this.failures.delete(key);
  }

  /** Runs after a key is deleted; used to simulate a racing upload (D-6). */
  onDelete(hook: (key: string) => void): void {
    this.hooks.push(hook);
  }

  async put(
    key: string, value: ArrayBuffer | Uint8Array | ReadableStream | string | Blob,
    options?: R2PutOptions,
  ): Promise<R2Object> {
    const bytes = await toBytes(value);
    this.objects.set(key, { bytes, httpMetadata: options?.httpMetadata });
    return objectFor(key, bytes.byteLength, options?.httpMetadata);
  }

  async get(key: string): Promise<R2ObjectBody | null> {
    const stored = this.objects.get(key);
    return stored === undefined ? null : bodyFor(key, stored.bytes, stored.httpMetadata);
  }

  async head(key: string): Promise<R2Object | null> {
    const stored = this.objects.get(key);
    return stored === undefined
      ? null
      : objectFor(key, stored.bytes.byteLength, stored.httpMetadata);
  }

  async delete(key: string | string[]): Promise<void> {
    for (const item of Array.isArray(key) ? key : [key]) {
      if (this.failures.has(item)) throw new Error(`fake bucket delete failed: ${item}`);
      this.objects.delete(item);
      this.deleted.push(item);
      for (const hook of this.hooks) hook(item);
    }
  }

  async list(options: { prefix?: string; limit?: number; cursor?: string } = {}): Promise<R2Objects> {
    const prefix = options.prefix ?? "";
    const limit = options.limit ?? 100;
    const all = this.keys.filter((key) => key.startsWith(prefix));
    // R2 cursors are opaque positions, not offsets. Resume strictly after the last returned key,
    // so a caller that deletes a page before asking for the next one does not shift the window.
    const after = options.cursor;
    const remaining = after === undefined ? all : all.filter((key) => key > after);
    const page = remaining.slice(0, limit);
    const truncated = remaining.length > page.length;
    return {
      objects: page.map((key) => {
        const stored = this.objects.get(key);
        return objectFor(key, stored?.bytes.byteLength ?? 0, stored?.httpMetadata);
      }),
      truncated,
      ...(truncated ? { cursor: page[page.length - 1] } : {}),
    };
  }
}

/** Convenience factory for a case that only needs the interface. */
export function createFakeBucket(seed: readonly string[] = []): FakeBucket {
  return new FakeBucket(seed);
}
