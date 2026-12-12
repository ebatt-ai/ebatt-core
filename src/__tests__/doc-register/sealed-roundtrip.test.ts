/**
 * EBATT-218 Sprint 2 — NFR-comp-3 sealed-PDF round-trip invariant test.
 *
 * Verifies that bytes uploaded via saveGeneratedDocument with sealedExternally:true
 * are stored in R2 byte-for-byte identical and the SHA-256 is consistent.
 *
 * T1: uploaded bytes === r2-fetched bytes (byte-for-byte identity)
 * T2: server-echoed SHA-256 === client-computed SHA-256
 * T3: re-computed SHA-256 of r2-fetched bytes === server-echoed SHA-256
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { saveGeneratedDocument } from '@/lib/doc-register/save';

// --- R2 mock with get() support ---
function createMockR2() {
  const store = new Map<string, ArrayBuffer>();
  return {
    put: vi.fn(async (key: string, data: ArrayBuffer) => {
      store.set(key, data);
      return { key };
    }),
    head: vi.fn(async (key: string) => (store.has(key) ? { key } : null)),
    delete: vi.fn(async () => {}),
    get: vi.fn(async (key: string) => {
      const data = store.get(key);
      if (!data) return null;
      return { arrayBuffer: async () => data };
    }),
    _store: store,
  };
}

// --- D1 mock ---
function createDb() {
  const callLog: Array<{ sql: string; binds: unknown[] }> = [];

  const matchFirst = (sql: string, binds: unknown[]): unknown => {
    const s = sql.replace(/\s+/g, ' ').trim();
    if (/FROM doc_register r\s+JOIN doc_versions v/i.test(s)) return null;
    if (/SELECT project_code FROM project_contexts/i.test(s)) return { project_code: 'SEAL-001' };
    if (/SELECT COUNT\(\*\)/i.test(s)) return { n: 0 };
    if (/SELECT event_hash FROM revision_events/i.test(s)) return null;
    // EBATT-505: the ownership SELECT issued by verifyProjectContextOwnership
    // (src/lib/doc-register/ownership.ts). saveGeneratedDocument now issues it first.
    // Echoes binds[0] (the projectId) so a gate cannot pass on a constant row.
    if (/SELECT pc\.id FROM project_contexts pc WHERE pc\.id = \? AND pc\.tenant_id = \? AND \(pc\.user_id = \?\)/i.test(s)) return { id: binds[0] };
    return null;
  };

  const prepare = vi.fn((sql: string) => ({
    bind: (...binds: unknown[]) => ({
      first: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds });
        return Promise.resolve(matchFirst(sql, binds));
      }),
      all: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds });
        return Promise.resolve({ results: [] });
      }),
      run: vi.fn().mockImplementation(() => {
        callLog.push({ sql, binds });
        return Promise.resolve({});
      }),
    }),
  }));

  return { db: { prepare, batch: vi.fn().mockResolvedValue([]), exec: vi.fn() }, callLog };
}

async function computeSha256(data: ArrayBuffer): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// Known PDF-like bytes (not a valid PDF, but exercises byte fidelity)
const KNOWN_BYTES = new Uint8Array([
  0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, // %PDF-1.7
  ...Array.from({ length: 200 }, (_, i) => (i * 7 + 13) % 256),
]);

afterEach(() => {
  vi.clearAllMocks();
});

describe('sealed-PDF round-trip invariant (EBATT-218 NFR-comp-3)', () => {
  it('T1: uploaded bytes === r2-fetched bytes (byte-for-byte identity)', async () => {
    const { db } = createDb();
    const r2 = createMockR2();
    const pdfBytes = KNOWN_BYTES.buffer as ArrayBuffer;

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: 'tenant-1',
      userId: 'user-1',
      projectId: 'proj-1',
      docType: 'IEEE485',
      pdfBytes,
      status: 'S3',
      isPro: true,
      sealedExternally: true,
    });

    // Retrieve from mock R2
    const r2Key = `objects/${result.sha256}`;
    const obj = await r2.get(r2Key);
    expect(obj).not.toBeNull();
    const fetched = await obj!.arrayBuffer();

    // Byte-for-byte comparison
    const original = new Uint8Array(pdfBytes);
    const retrieved = new Uint8Array(fetched);
    expect(retrieved.byteLength).toBe(original.byteLength);
    expect(retrieved).toEqual(original);
  });

  it('T2: server-echoed SHA-256 === client-computed SHA-256', async () => {
    const { db } = createDb();
    const r2 = createMockR2();
    const pdfBytes = KNOWN_BYTES.buffer as ArrayBuffer;

    const clientSha = await computeSha256(pdfBytes);

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: 'tenant-1',
      userId: 'user-1',
      projectId: 'proj-1',
      docType: 'IEEE485',
      pdfBytes,
      status: 'S3',
      isPro: true,
      sealedExternally: true,
    });

    expect(result.sha256).toBe(clientSha);
  });

  it('T3: re-computed SHA-256 of r2-fetched bytes === server-echoed SHA-256', async () => {
    const { db } = createDb();
    const r2 = createMockR2();
    const pdfBytes = KNOWN_BYTES.buffer as ArrayBuffer;

    const result = await saveGeneratedDocument({
      db: db as never,
      r2: r2 as never,
      tenantId: 'tenant-1',
      userId: 'user-1',
      projectId: 'proj-1',
      docType: 'IEEE485',
      pdfBytes,
      status: 'S3',
      isPro: true,
      sealedExternally: true,
    });

    const r2Key = `objects/${result.sha256}`;
    const obj = await r2.get(r2Key);
    expect(obj).not.toBeNull();
    const fetched = await obj!.arrayBuffer();

    const recomputedSha = await computeSha256(fetched);
    expect(recomputedSha).toBe(result.sha256);
  });
});
