/**
 * EBATT-714 Sprint 2 (spec §5 Sprint 2 case 6, plan Phase 2.4): GET
 * /api/v1/admin/catalogue/evidence/{id}.
 *
 * Only `authenticateRequest` is mocked; the file route runs the shipped `openEvidenceFile` against
 * the real-SQLite registry harness and a fake bucket, which is stronger and cheaper than stubbing the
 * store. Each row is inserted directly so the test controls `source_table`, `visibility` and
 * `owner_org_id`: cases 5–7 are the authorisation boundary (the row decides, never the key).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { AuthResult } from "@/lib/api/auth-middleware";
import type { R2Bucket, R2Object, R2ObjectBody } from "@/lib/cloudflare-types";

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest: vi.fn() }));

import { GET } from "../route";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { OPERATOR_ONLY_ERROR } from "@/lib/api/authorization";
import { createReviewDb } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";

const mockAuth = vi.mocked(authenticateRequest);

const CF_CONTEXT = Symbol.for("__cloudflare-context__");
const cfGlobal = globalThis as Record<symbol, unknown>;
const PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37]);

let sqlite: ReturnType<typeof createReviewDb> | null = null;
let bucket: FakeBucket;

type FakeBucket = R2Bucket & { objects: Map<string, Uint8Array> };

function objectMeta(key: string, size: number): R2Object {
  return { key, size, etag: "x", uploaded: new Date() };
}

function makeBucket(): FakeBucket {
  const objects = new Map<string, Uint8Array>();
  const bucket = {
    objects,
    put: async (key: string, value: ArrayBuffer | ReadableStream | string | Blob): Promise<R2Object> => {
      const bytes = value instanceof ArrayBuffer ? new Uint8Array(value.slice(0)) : new Uint8Array(0);
      objects.set(key, bytes);
      return objectMeta(key, bytes.byteLength);
    },
    head: async (key: string): Promise<R2Object | null> => {
      const bytes = objects.get(key);
      return bytes === undefined ? null : objectMeta(key, bytes.byteLength);
    },
    get: async (key: string): Promise<R2ObjectBody | null> => {
      const bytes = objects.get(key);
      if (bytes === undefined) return null;
      return {
        ...objectMeta(key, bytes.byteLength),
        body: new Blob([bytes as unknown as BlobPart]).stream(),
        arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
        text: async () => new TextDecoder().decode(bytes),
        json: async () => JSON.parse(new TextDecoder().decode(bytes)) as unknown,
        blob: async () => new Blob([bytes as unknown as BlobPart]),
      } as unknown as R2ObjectBody;
    },
    delete: async (): Promise<void> => undefined,
    list: async () => ({ objects: [], truncated: false }),
  };
  return bucket as unknown as FakeBucket;
}

function cfEnv(env: Record<string, unknown>): void {
  cfGlobal[CF_CONTEXT] = { env };
}

type AuthOptions = {
  role?: "user" | "admin";
  authMethod?: "session" | "api_key";
  operator?: "yes" | "no" | "absent";
};

function authResult(options: AuthOptions = {}): AuthResult {
  const { role = "admin", authMethod = "session", operator = "yes" } = options;
  return {
    success: true,
    context: {
      authMethod,
      userId: "u-op",
      email: "op@example.test",
      tenantId: "ebatt",
      role,
      rateLimitTier: "free",
      ...(operator === "yes" ? { actor: { isOperatorStaff: true } } : operator === "no" ? { actor: { isOperatorStaff: false } } : {}),
    },
    tenant: { id: "ebatt" },
  } as unknown as AuthResult;
}

const COLUMNS = [
  "id", "document_type", "title", "issuer", "issued_date", "source_url",
  "r2_key", "sha256", "size_bytes", "mime_type", "visibility", "owner_org_id", "source_table",
] as const;

/** Insert one row directly; with `seedBytes` the fake bucket also holds its object. */
async function insert(overrides: Record<string, unknown> = {}, seedBytes: Uint8Array | null = PDF): Promise<{ id: string; r2Key: string }> {
  const id = `pdoc_ev_${crypto.randomUUID()}`;
  const record: Record<string, unknown> = {
    id,
    document_type: "datasheet",
    title: "RA-714 datasheet",
    issuer: null,
    issued_date: "2026-02-01",
    source_url: `/api/v1/admin/catalogue/evidence/${id}`,
    r2_key: `objects/${id}`,
    sha256: id,
    size_bytes: PDF.byteLength,
    mime_type: "application/pdf",
    visibility: "org_private",
    owner_org_id: OPERATOR_ORG_ID,
    source_table: "catalogue_evidence",
    ...overrides,
  };
  const placeholders = COLUMNS.map((_, index) => `?${index + 1}`).join(", ");
  const sql = `INSERT INTO product_documents (${COLUMNS.join(", ")}, source_id) VALUES (${placeholders}, ?1)`;
  await sqlite!.d1.prepare(sql).bind(...COLUMNS.map((column) => record[column])).run();
  const r2Key = String(record.r2_key);
  if (seedBytes !== null) bucket.objects.set(r2Key, seedBytes);
  return { id, r2Key };
}

function request(id: string): Promise<Response> {
  const url = `http://localhost/api/v1/admin/catalogue/evidence/${encodeURIComponent(id)}`;
  return GET(new NextRequest(url), { params: Promise.resolve({ id }) });
}

beforeEach(() => {
  vi.resetAllMocks();
  mockAuth.mockResolvedValue(authResult());
  sqlite = createReviewDb();
  bucket = makeBucket();
  cfEnv({ DB: sqlite.d1, DATASHEET_STORAGE: bucket });
});

afterEach(() => {
  sqlite?.db.close();
  sqlite = null;
  delete cfGlobal[CF_CONTEXT];
  vi.restoreAllMocks();
});

describe("GET /api/v1/admin/catalogue/evidence/[id]", () => {
  it("should answer 503 when the CF context or DATASHEET_STORAGE is missing", async () => {
    delete cfGlobal[CF_CONTEXT];
    expect((await request("pdoc_ev_x")).status).toBe(503);

    cfEnv({ DB: sqlite!.d1 });
    const response = await request("pdoc_ev_x");
    expect(response.status).toBe(503);
    expect(((await response.json()) as { error: { type: string } }).error.type).toBe("internal_error");
  });

  it("should refuse a 401, a role user, a non-operator admin and the API-key path", async () => {
    mockAuth.mockResolvedValue({ success: false, error: "Authentication required", status: 401 });
    expect((await request("pdoc_ev_x")).status).toBe(401);

    mockAuth.mockResolvedValue(authResult({ role: "user" }));
    expect((await request("pdoc_ev_x")).status).toBe(403);

    for (const operator of ["absent", "no"] as const) {
      mockAuth.mockResolvedValue(authResult({ operator }));
      const response = await request("pdoc_ev_x");
      expect(response.status).toBe(403);
      expect(((await response.json()) as { error: { message: string } }).error.message).toBe(OPERATOR_ONLY_ERROR);
    }

    mockAuth.mockResolvedValue(authResult({ authMethod: "api_key" }));
    const apiKey = await request("pdoc_ev_x");
    expect(apiKey.status).toBe(403);
    expect(((await apiKey.json()) as { error: { message: string } }).error.message).toContain("signed-in operator session");
  });

  it("should stream an evidence row with the four headers", async () => {
    const { id, r2Key } = await insert();
    const response = await request(id);
    expect(response.status).toBe(200);
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(PDF);
    expect(bucket.objects.get(r2Key)).toEqual(PDF);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toBe(`inline; filename="${id}.pdf"`);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  });

  it("should answer 404 for an unknown id", async () => {
    const response = await request("pdoc_ev_missing");
    expect(response.status).toBe(404);
    expect(((await response.json()) as { error: { message: string } }).error.message).toBe("Evidence file not found");
  });

  it("should answer 404 for a battery-mirror row whose object exists", async () => {
    const other = `objects/${crypto.randomUUID()}`;
    const { id } = await insert({ source_table: "battery_documents", visibility: "public", r2_key: other });
    expect(bucket.objects.has(other)).toBe(true);
    expect((await request(id)).status).toBe(404);
  });

  it("should answer 404 for an evidence-shaped row owned by another organisation", async () => {
    const { id } = await insert({ owner_org_id: "org_kereru" });
    expect((await request(id)).status).toBe(404);
  });

  it("should answer 404 when the evidence row's object is gone", async () => {
    const { id } = await insert({}, null);
    expect((await request(id)).status).toBe(404);
  });
});
