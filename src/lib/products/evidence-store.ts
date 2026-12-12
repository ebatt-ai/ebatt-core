/**
 * EBATT-714 Sprint 1 (spec §4.2): the catalogue evidence store. Rows are product_documents owned by
 * the operator (org_private, org_ebatt, source_table catalogue_evidence); bytes sit in
 * DATASHEET_STORAGE under objects/{sha256}, so two rows may share one object: every read is
 * authorised by the row, never by the key. Lives in src/lib/products/ because only this directory
 * may name the registry tables in SQL (products-sql-confinement.test.ts). Plain D1/R2 plumbing;
 * the routes resolve the bindings through the Cloudflare context.
 */
import type { D1Database, R2Bucket, R2ObjectBody } from "@/lib/cloudflare-types";
import { mirrorDocuments, type MirrorCandidate } from "@/lib/atlas/document-mirror";
import { MAX_UPLOAD_BYTES, uploadAndFinalize } from "@/lib/doc-register/storage";
import { OPERATOR_ORG_ID } from "@/lib/orgs/types";
import {
  EVIDENCE_ID_PREFIX, EVIDENCE_LIST_MAX, EVIDENCE_SOURCE_TABLE, evidenceFilePath,
  type EvidenceDocument, type EvidenceMetadata, type EvidenceUrlRequest,
} from "./evidence-types";

const PDF_MAGIC = "%PDF-";
const PDF_MIME = "application/pdf";
const COLUMNS = "id, document_type, title, issuer, issued_date, source_url, sha256, size_bytes, mime_type, created_at";
/** The evidence-row scope; `first` is the bind number of EVIDENCE_SOURCE_TABLE, `first + 1` of OPERATOR_ORG_ID. */
function evidenceScope(first: number): string {
  return `source_table = ?${first} AND owner_org_id = ?${first + 1} AND visibility = 'org_private'`;
}

export type EvidenceStoreOutcome =
  | { kind: "stored"; document: EvidenceDocument }
  | { kind: "invalid"; message: string } // 400: not a PDF, empty or too large
  | { kind: "unreachable"; message: string }; // 422: the URL could not be mirrored

type Row = Record<string, unknown>;
interface StoredObject { r2Key: string; sha256: string; sizeBytes: number; mimeType: string; sourceUrl: string | null }

function startsWithPdfMagic(bytes: Uint8Array): boolean {
  const head = bytes.subarray(0, Math.min(PDF_MAGIC.length, bytes.byteLength));
  return head.byteLength === PDF_MAGIC.length && String.fromCharCode(...head) === PDF_MAGIC;
}

/** True when the bytes begin with `%PDF-`; the multipart content type is the client's claim, not this. */
export function isPdfBytes(bytes: ArrayBuffer): boolean {
  return startsWithPdfMagic(new Uint8Array(bytes));
}

function toEvidenceDocument(row: Row): EvidenceDocument {
  return {
    id: String(row.id), documentType: String(row.document_type), title: String(row.title ?? ""),
    issuer: row.issuer === null || row.issuer === undefined ? null : String(row.issuer),
    issuedDate: String(row.issued_date ?? ""), sourceUrl: String(row.source_url), sha256: String(row.sha256 ?? ""),
    sizeBytes: Number(row.size_bytes ?? 0), mimeType: String(row.mime_type ?? PDF_MIME), createdAt: String(row.created_at),
  };
}

async function insertEvidence(db: D1Database, metadata: EvidenceMetadata, object: StoredObject): Promise<EvidenceDocument> {
  const id = `${EVIDENCE_ID_PREFIX}${crypto.randomUUID()}`;
  const row = await db
    .prepare(
      "INSERT INTO product_documents (id, product_id, brand_id, document_type, title, issuer, issued_date, source_url, " +
        "r2_key, sha256, size_bytes, mime_type, visibility, owner_org_id, source_table, source_id) " +
        `VALUES (?1, NULL, NULL, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 'org_private', ?11, ?12, ?1) RETURNING ${COLUMNS}`,
    )
    .bind(id, metadata.documentType, metadata.title, metadata.issuer ?? null, metadata.issuedDate,
      object.sourceUrl ?? evidenceFilePath(id), object.r2Key, object.sha256, object.sizeBytes, object.mimeType,
      OPERATOR_ORG_ID, EVIDENCE_SOURCE_TABLE)
    .first<Row>();
  if (row === null) throw new Error("catalogue evidence: the insert returned no row");
  return toEvidenceDocument(row);
}

/** An uploaded PDF: size and magic checked first; nothing is written to R2 or D1 when they fail. */
export async function storeUploadedEvidence(
  db: D1Database, bucket: R2Bucket, metadata: EvidenceMetadata, bytes: ArrayBuffer,
): Promise<EvidenceStoreOutcome> {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_UPLOAD_BYTES) {
    return { kind: "invalid", message: `The file must be 1 to ${MAX_UPLOAD_BYTES} bytes` };
  }
  if (!isPdfBytes(bytes)) return { kind: "invalid", message: "The file is not a PDF (it does not start with %PDF-)" };
  const { r2Key, sha256, fileSizeBytes } = await uploadAndFinalize(bucket, EVIDENCE_SOURCE_TABLE, bytes, PDF_MIME);
  const object = { r2Key, sha256, sizeBytes: fileSizeBytes, mimeType: PDF_MIME, sourceUrl: null };
  return { kind: "stored", document: await insertEvidence(db, metadata, object) };
}

/** A7: at most the first five stored bytes, so a 50 MiB object is never buffered for the check. */
async function storedObjectIsPdf(bucket: R2Bucket, r2Key: string): Promise<boolean> {
  const object = await bucket.get(r2Key);
  if (object === null) return false;
  const reader = object.body.getReader();
  try {
    const { value } = await reader.read();
    return value !== undefined && startsWithPdfMagic(value);
  } finally {
    await reader.cancel().catch(() => undefined);
  }
}

/** An https URL mirrored through the Atlas guards (https only, PDF media type, size cap, SSRF). */
export async function storeMirroredEvidence(
  db: D1Database, bucket: R2Bucket, request: EvidenceUrlRequest,
): Promise<EvidenceStoreOutcome> {
  const candidate: MirrorCandidate = {
    ref: EVIDENCE_SOURCE_TABLE, mode: "mirror", url: request.url, documentType: request.documentType,
    certStandard: null, title: request.title, issuer: request.issuer ?? null, issuedDate: request.issuedDate,
    expiresDate: null, atlasCertificateId: null, atlasCitationId: null, scope: "manufacturer",
  };
  const { ok, failed } = await mirrorDocuments(bucket, [candidate]);
  const mirrored = ok[0];
  if (failed.length > 0 || !mirrored?.r2Key || !mirrored.sha256 || mirrored.sizeBytes === null) {
    return { kind: "unreachable", message: failed[0]?.error ?? "The document could not be mirrored" };
  }
  const mimeType = mirrored.mimeType ?? PDF_MIME;
  // A7: the mirror's content-type allowlist also admits application/octet-stream, so check the bytes.
  if (mimeType !== PDF_MIME && !(await storedObjectIsPdf(bucket, mirrored.r2Key))) {
    return { kind: "invalid", message: "The mirrored document is not a PDF (it does not start with %PDF-)" };
  }
  const object = { r2Key: mirrored.r2Key, sha256: mirrored.sha256, sizeBytes: mirrored.sizeBytes, mimeType, sourceUrl: request.url };
  return { kind: "stored", document: await insertEvidence(db, request, object) };
}

/** One evidence row by id, or null when the id is not an operator evidence row. */
export async function getEvidenceDocument(db: D1Database, id: string): Promise<(EvidenceDocument & { r2Key: string }) | null> {
  const row = await db
    .prepare(`SELECT ${COLUMNS}, r2_key FROM product_documents WHERE id = ?1 AND ${evidenceScope(2)}`)
    .bind(id, EVIDENCE_SOURCE_TABLE, OPERATOR_ORG_ID)
    .first<Row>();
  if (row === null || typeof row.r2_key !== "string") return null;
  return { ...toEvidenceDocument(row), r2Key: row.r2_key };
}

/** The row and its object, or null when either is missing. Authorised by the row (spec §2.3). */
export async function openEvidenceFile(
  db: D1Database, bucket: R2Bucket, id: string,
): Promise<{ document: EvidenceDocument; object: R2ObjectBody } | null> {
  const document = await getEvidenceDocument(db, id);
  if (document === null) return null;
  const object = await bucket.get(document.r2Key);
  return object === null ? null : { document, object };
}

/** The newest evidence rows, newest first (the action form's document list). */
export async function listEvidenceDocuments(db: D1Database, limit = EVIDENCE_LIST_MAX): Promise<EvidenceDocument[]> {
  const result = await db
    .prepare(`SELECT ${COLUMNS} FROM product_documents WHERE ${evidenceScope(1)} ORDER BY created_at DESC, id DESC LIMIT ?3`)
    .bind(EVIDENCE_SOURCE_TABLE, OPERATOR_ORG_ID, Math.min(limit, EVIDENCE_LIST_MAX))
    .all<Row>();
  return (result.results ?? []).map(toEvidenceDocument);
}
