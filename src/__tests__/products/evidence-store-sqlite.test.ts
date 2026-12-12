/**
 * EBATT-714 Sprint 1 (spec §5 Sprint 1 cases 3–8, plan Phases 1.3–1.4): the evidence store over the
 * real-SQLite registry harness. `createReviewDb` applies 0097's product_documents DDL and migration
 * 0102 and seeds the review fixture; the bucket is a fake that records puts and serves a body stream,
 * so the A7 prefix read runs the genuine ReadableStream path.
 *
 * The mirror is mocked at the module boundary (`vi.mock` + `importOriginal`) around the shipped
 * implementation, so cases 6–8 still write through the real `insertEvidence`.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SqliteDb } from "../../../scripts/lib/local-d1-sqlite";
import type { D1Database, R2Bucket, R2Object, R2ObjectBody } from "@/lib/cloudflare-types";
import { computeSha256, MAX_UPLOAD_BYTES } from "@/lib/doc-register/storage";
import { createReviewDb, rowsOf } from "@/lib/catalogue-review/__tests__/review-sqlite-harness";
import type { EvidenceMetadata, EvidenceUrlRequest } from "@/lib/products/evidence-types";
import { evidenceFilePath } from "@/lib/products/evidence-types";
import {
  getEvidenceDocument,
  listEvidenceDocuments,
  openEvidenceFile,
  storeMirroredEvidence,
  storeUploadedEvidence,
} from "@/lib/products/evidence-store";
import { mirrorDocuments, type MirrorCandidate, type MirrorFailure, type MirrorSuccess } from "@/lib/atlas/document-mirror";

vi.mock("@/lib/atlas/document-mirror", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/atlas/document-mirror")>();
  return { ...actual, mirrorDocuments: vi.fn() };
});

const mirrorMock = vi.mocked(mirrorDocuments);

type FakeBucket = R2Bucket & { puts: string[]; objects: Map<string, Uint8Array> };

function toBytes(value: ArrayBuffer | ReadableStream | string | Blob): Uint8Array {
  if (value instanceof ArrayBuffer) return new Uint8Array(value.slice(0));
  if (typeof value === "string") return new TextEncoder().encode(value);
  throw new Error("fake bucket: only ArrayBuffer and string puts are supported");
}

function objectMeta(key: string, size: number): R2Object {
  return { key, size, etag: "x", uploaded: new Date() };
}

/** `Uint8Array<ArrayBufferLike>` is not a BlobPart under TS 5.7; the fake only ever holds plain bytes. */
function blobOf(bytes: Uint8Array): Blob {
  return new Blob([bytes as unknown as BlobPart]);
}

function makeBucket(seed: Record<string, Uint8Array> = {}): FakeBucket {
  const objects = new Map<string, Uint8Array>();
  for (const key of Object.keys(seed)) objects.set(key, seed[key]);
  const bucket = {
    puts: [] as string[],
    objects,
    put: async (key: string, value: ArrayBuffer | ReadableStream | string | Blob): Promise<R2Object> => {
      const bytes = toBytes(value);
      objects.set(key, bytes);
      bucket.puts.push(key);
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
        body: blobOf(bytes).stream(),
        arrayBuffer: async () => bytes.slice().buffer as ArrayBuffer,
        text: async () => new TextDecoder().decode(bytes),
        json: async () => JSON.parse(new TextDecoder().decode(bytes)) as unknown,
        blob: async () => blobOf(bytes),
      } as unknown as R2ObjectBody;
    },
    delete: async (): Promise<void> => undefined,
    list: async () => ({ objects: [], truncated: false }),
  };
  return bucket as unknown as FakeBucket;
}

function bytesOf(text: string): ArrayBuffer {
  const encoded = new TextEncoder().encode(text);
  const out = new ArrayBuffer(encoded.byteLength);
  new Uint8Array(out).set(encoded);
  return out;
}

const PDF_TEXT = "%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n%%EOF\n";
const metadata: EvidenceMetadata = {
  documentType: "datasheet",
  title: "Cell datasheet",
  issuer: "Example Cells",
  issuedDate: "2026-10-01",
};

function candidateFor(): MirrorCandidate {
  return {
    ref: "catalogue_evidence",
    mode: "mirror",
    url: "https://example.com/a.pdf",
    documentType: "datasheet",
    certStandard: null,
    title: "Cell datasheet",
    issuer: "Example Cells",
    issuedDate: "2026-10-01",
    expiresDate: null,
    atlasCertificateId: null,
    atlasCitationId: null,
    scope: "manufacturer",
  };
}

function mirrorSuccess(overrides: Partial<MirrorSuccess> = {}): MirrorSuccess {
  return { candidate: candidateFor(), r2Key: "objects/aa", sha256: "aa", sizeBytes: 12, mimeType: "application/pdf", ...overrides };
}

function mirrorFailure(error: string): MirrorFailure {
  return { candidate: candidateFor(), error };
}

let db: SqliteDb;
let d1: D1Database;

beforeEach(() => {
  ({ db, d1 } = createReviewDb());
  mirrorMock.mockReset();
});

describe("storeUploadedEvidence", () => {
  it("writes one operator evidence row for a PDF upload", async () => {
    const bucket = makeBucket();
    const bytes = bytesOf(PDF_TEXT);
    const outcome = await storeUploadedEvidence(d1, bucket, metadata, bytes);
    expect(outcome.kind).toBe("stored");
    if (outcome.kind !== "stored") return;

    const rows = rowsOf(db, "SELECT * FROM product_documents");
    expect(rows).toHaveLength(1);
    const row = rows[0];
    const id = String(row.id);
    const sha256 = await computeSha256(bytes);
    expect(id.startsWith("pdoc_ev_")).toBe(true);
    expect(outcome.document.id).toBe(id);
    expect(row.visibility).toBe("org_private");
    expect(row.owner_org_id).toBe("org_ebatt");
    expect(row.source_table).toBe("catalogue_evidence");
    expect(row.source_id).toBe(id);
    expect(row.product_id).toBeNull();
    expect(row.brand_id).toBeNull();
    expect(row.r2_key).toBe(`objects/${sha256}`);
    expect(row.source_url).toBe(evidenceFilePath(id));
    expect(row.mime_type).toBe("application/pdf");
    expect(row.size_bytes).toBe(bytes.byteLength);
    expect(row.sha256).toBe(sha256);
    expect(outcome.document.sha256).toBe(sha256);
    expect(bucket.puts).toEqual([`objects/${sha256}`]);
  });

  it("returns invalid for non-PDF, zero and oversize bytes without writing", async () => {
    const bucket = makeBucket();
    const cases: ArrayBuffer[] = [
      bytesOf("NOT A PDF at all"),
      new ArrayBuffer(0),
      new ArrayBuffer(MAX_UPLOAD_BYTES + 1),
    ];
    for (const bytes of cases) {
      const outcome = await storeUploadedEvidence(d1, bucket, metadata, bytes);
      expect(outcome.kind).toBe("invalid");
    }
    expect(bucket.puts).toEqual([]);
    expect(rowsOf(db, "SELECT * FROM product_documents")).toHaveLength(0);
  });

  it("stores the same bytes twice as two rows sharing one object", async () => {
    const bucket = makeBucket();
    const bytes = bytesOf(PDF_TEXT);
    const first = await storeUploadedEvidence(d1, bucket, metadata, bytes);
    const second = await storeUploadedEvidence(d1, bucket, metadata, bytes);
    expect(first.kind).toBe("stored");
    expect(second.kind).toBe("stored");
    const rows = rowsOf(db, "SELECT * FROM product_documents");
    expect(rows).toHaveLength(2);
    expect(rows[0].r2_key).toBe(rows[1].r2_key);
    expect(bucket.puts).toHaveLength(1);
  });
});

describe("getEvidenceDocument and openEvidenceFile", () => {
  const INSERT_BATTERY =
    "INSERT INTO product_documents (id, document_type, source_url, visibility, source_table, source_id) " +
    "VALUES ('pdoc_bd_1', 'datasheet', 'https://example.com/b.pdf', 'public', 'battery_documents', 'bd-1')";
  const INSERT_OTHER_ORG =
    "INSERT INTO product_documents (id, document_type, source_url, visibility, owner_org_id, source_table, source_id) " +
    "VALUES ('pdoc_ev_other', 'datasheet', 'https://example.com/c.pdf', 'org_private', 'org_kereru', 'catalogue_evidence', 'pdoc_ev_other')";

  it("returns null for a battery-mirror row, another organisation's row and an unknown id", async () => {
    db.exec(INSERT_BATTERY);
    db.exec(INSERT_OTHER_ORG);
    expect(await getEvidenceDocument(d1, "pdoc_bd_1")).toBeNull();
    expect(await getEvidenceDocument(d1, "pdoc_ev_other")).toBeNull();
    expect(await getEvidenceDocument(d1, "pdoc_ev_missing")).toBeNull();
  });

  it("opens an evidence row with its object and returns null when the object is gone", async () => {
    const bucket = makeBucket();
    const stored = await storeUploadedEvidence(d1, bucket, metadata, bytesOf(PDF_TEXT));
    expect(stored.kind).toBe("stored");
    if (stored.kind !== "stored") return;
    const opened = await openEvidenceFile(d1, bucket, stored.document.id);
    expect(opened?.document.id).toBe(stored.document.id);
    expect(opened?.object.key).toBe(`objects/${stored.document.sha256}`);
    expect(await openEvidenceFile(d1, makeBucket(), stored.document.id)).toBeNull();
  });
});

describe("listEvidenceDocuments", () => {
  it("lists only evidence rows, newest first, capped at EVIDENCE_LIST_MAX", async () => {
    db.exec(
      "INSERT INTO product_documents (id, document_type, source_url, visibility, source_table, source_id) " +
        "VALUES ('pdoc_bd_1', 'datasheet', 'https://example.com/b.pdf', 'public', 'battery_documents', 'bd-1')",
    );
    for (let i = 0; i <= 50; i += 1) {
      const suffix = i < 10 ? `0${i}` : String(i);
      const id = `pdoc_ev_${suffix}`;
      db.exec(
        "INSERT INTO product_documents (id, document_type, source_url, visibility, owner_org_id, source_table, source_id, created_at) " +
          `VALUES ('${id}', 'datasheet', 'https://example.com/${id}.pdf', 'org_private', 'org_ebatt', 'catalogue_evidence', '${id}', '2026-01-01 00:00:${suffix}')`,
      );
    }
    const newest = await listEvidenceDocuments(d1);
    expect(newest).toHaveLength(50);
    expect(newest[0].id).toBe("pdoc_ev_50");
    expect(newest.every((document) => document.id.startsWith("pdoc_ev_"))).toBe(true);
    expect((await listEvidenceDocuments(d1, 100)).length).toBe(50);
  });
});

describe("storeMirroredEvidence", () => {
  const request: EvidenceUrlRequest = { ...metadata, url: "https://example.com/a.pdf" };

  it("stores a mirrored PDF with the request URL and the returned object metadata", async () => {
    mirrorMock.mockResolvedValue({ ok: [mirrorSuccess()], failed: [] });
    const outcome = await storeMirroredEvidence(d1, makeBucket(), request);
    expect(outcome.kind).toBe("stored");
    if (outcome.kind !== "stored") return;
    const rows = rowsOf(db, "SELECT * FROM product_documents");
    expect(rows).toHaveLength(1);
    expect(rows[0].source_url).toBe(request.url);
    expect(rows[0].sha256).toBe("aa");
    expect(rows[0].r2_key).toBe("objects/aa");
    expect(rows[0].size_bytes).toBe(12);
    expect(rows[0].source_table).toBe("catalogue_evidence");
  });

  it("returns unreachable with the mirror's own error and writes no row", async () => {
    mirrorMock.mockResolvedValue({ ok: [], failed: [mirrorFailure("upstream status 404")] });
    const outcome = await storeMirroredEvidence(d1, makeBucket(), request);
    expect(outcome).toMatchObject({ kind: "unreachable", message: "upstream status 404" });
    expect(rowsOf(db, "SELECT * FROM product_documents")).toHaveLength(0);
  });

  it("A7: rejects an octet-stream object whose stored bytes do not start with %PDF-", async () => {
    const bucket = makeBucket({ "objects/bb": new TextEncoder().encode("NOT A PDF") });
    mirrorMock.mockResolvedValue({
      ok: [mirrorSuccess({ r2Key: "objects/bb", sha256: "bb", sizeBytes: 9, mimeType: "application/octet-stream" })],
      failed: [],
    });
    const outcome = await storeMirroredEvidence(d1, bucket, request);
    expect(outcome.kind).toBe("invalid");
    expect(rowsOf(db, "SELECT * FROM product_documents")).toHaveLength(0);
  });

  it("A7: still stores an octet-stream object whose stored bytes start with %PDF-", async () => {
    const bytes = new TextEncoder().encode(PDF_TEXT);
    const bucket = makeBucket({ "objects/cc": bytes });
    mirrorMock.mockResolvedValue({
      ok: [mirrorSuccess({ r2Key: "objects/cc", sha256: "cc", sizeBytes: bytes.byteLength, mimeType: "application/octet-stream" })],
      failed: [],
    });
    const outcome = await storeMirroredEvidence(d1, bucket, request);
    expect(outcome.kind).toBe("stored");
    if (outcome.kind !== "stored") return;
    const rows = rowsOf(db, "SELECT * FROM product_documents");
    expect(rows).toHaveLength(1);
    expect(rows[0].source_url).toBe(request.url);
    expect(rows[0].mime_type).toBe("application/octet-stream");
  });
});
