/**
 * Package assembly engine (EBATT-029C Sprint 1).
 * Builds ZIP packages from doc_register + R2 stored documents.
 * Uses fflate zipSync with level 0 (store) since PDFs are already compressed.
 */
import { zipSync, strToU8 } from 'fflate';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';
import type { DocType } from '@/lib/doc-register/types';
import {
  exportTransmittalRegister,
  exportRfiRegister,
  exportCommsLog,
} from '@/lib/comms';
import type {
  PackageType,
  PackageManifest,
  ManifestFileEntry,
  ManifestRegisterEntry,
  DocFileRow,
  DocFile,
} from './types';
import { DOC_TYPE_FOLDERS } from './types';

/**
 * Query doc_register + doc_versions to get current version metadata
 * for all documents in a project (or filtered by docType/docIds).
 */
export async function getDocFilesForPackage(
  db: D1Database,
  projectId: string,
  options?: { docType?: DocType; docIds?: string[] },
): Promise<DocFile[]> {
  let sql = `
    SELECT dr.id, dr.project_id, dr.doc_number, dr.title, dr.doc_type,
           dr.originator, dr.current_rev, dr.current_status,
           dv.sha256, dv.r2_key, dv.file_size_bytes, dv.filename, dv.file_type, dv.rev_number
    FROM doc_register dr
    JOIN doc_versions dv ON dv.doc_id = dr.id AND dv.rev_number = dr.current_rev
    WHERE dr.project_id = ?`;

  const bindings: (string | number)[] = [projectId];

  if (options?.docType) {
    sql += ' AND dr.doc_type = ?';
    bindings.push(options.docType);
  }

  if (options?.docIds && options.docIds.length > 0) {
    const placeholders = options.docIds.map(() => '?').join(',');
    sql += ` AND dr.id IN (${placeholders})`;
    bindings.push(...options.docIds);
  }

  sql += ' ORDER BY dr.doc_number ASC';

  const stmt = db.prepare(sql);
  const { results } = await stmt.bind(...bindings).all<DocFileRow>();

  return (results ?? []).map(mapDocFileRow);
}

function mapDocFileRow(row: DocFileRow): DocFile {
  return {
    id: row.id,
    projectId: row.project_id,
    docNumber: row.doc_number,
    title: row.title,
    docType: row.doc_type as DocType,
    currentRev: row.current_rev,
    currentStatus: row.current_status,
    sha256: row.sha256,
    r2Key: row.r2_key,
    fileSizeBytes: row.file_size_bytes,
    filename: row.filename,
    fileType: row.file_type,
    revNumber: row.rev_number,
  };
}

/**
 * Build a ManifestFileEntry from a DocFile.
 */
function buildFileEntry(doc: DocFile): ManifestFileEntry {
  const folder = DOC_TYPE_FOLDERS[doc.docType] ?? DOC_TYPE_FOLDERS.OTHER;
  return {
    docNumber: doc.docNumber,
    title: doc.title,
    docType: doc.docType,
    filename: doc.filename,
    sha256: doc.sha256,
    fileSizeBytes: doc.fileSizeBytes,
    revNumber: doc.revNumber,
    folder,
    zipPath: `${folder}/${doc.filename}`,
  };
}

/** Optional chain verification data for closeout manifests. */
export interface ManifestChainParams {
  eventChainValid: boolean;
  latestEventHash: string | null;
}

/**
 * Build a PackageManifest from document files and optional register CSVs.
 */
export function buildManifest(
  projectId: string,
  packageType: PackageType,
  docs: DocFile[],
  registerNames: string[] = [],
  chainParams?: ManifestChainParams,
): PackageManifest {
  const files = docs.map(buildFileEntry);
  const registers: ManifestRegisterEntry[] = registerNames.map((name) => ({
    name,
    zipPath: `07-Communications/${name}`,
  }));
  const totalSizeBytes = files.reduce((sum, f) => sum + f.fileSizeBytes, 0);

  const manifest: PackageManifest = {
    projectId,
    packageType,
    generatedAt: new Date().toISOString(),
    documentCount: files.length,
    totalSizeBytes,
    files,
    registers,
  };

  if (chainParams) {
    manifest.eventChainValid = chainParams.eventChainValid;
    manifest.latestEventHash = chainParams.latestEventHash;
  }

  return manifest;
}

/**
 * Assemble a ZIP package from documents stored in R2.
 * Returns a Uint8Array containing the ZIP file.
 *
 * Uses fflate zipSync with level 0 (store, no compression) since
 * PDFs and other documents are already compressed.
 */
export async function assemblePackageZip(
  bucket: R2Bucket,
  manifest: PackageManifest,
  registerCsvs?: Map<string, string>,
): Promise<Uint8Array> {
  const zipEntries: Record<string, Uint8Array> = {};

  // Manifest as first logical entry
  zipEntries['manifest.json'] = strToU8(JSON.stringify(manifest, null, 2));

  // Fetch each document from R2 and add to ZIP
  for (const file of manifest.files) {
    const r2Key = `objects/${file.sha256}`;
    const obj = await bucket.get(r2Key);
    if (!obj) {
      throw new Error(`R2 object not found: ${r2Key} (doc: ${file.docNumber})`);
    }
    const data = await obj.arrayBuffer();
    zipEntries[file.zipPath] = new Uint8Array(data);
  }

  // Add register CSVs
  if (registerCsvs) {
    for (const reg of manifest.registers) {
      const csv = registerCsvs.get(reg.name);
      if (csv) {
        zipEntries[reg.zipPath] = strToU8(csv);
      }
    }
  }

  // Build ZIP with level 0 (store — no compression for already-compressed files)
  return zipSync(zipEntries, { level: 0 });
}

/**
 * Get a single document's current version file from R2.
 * Returns the R2 object body for direct streaming, or null if not found.
 */
export async function getSingleDocFile(
  db: D1Database,
  bucket: R2Bucket,
  docId: string,
  projectId: string,
): Promise<{
  body: ReadableStream;
  filename: string;
  fileType: string;
  fileSizeBytes: number;
} | null> {
  const files = await getDocFilesForPackage(db, projectId, { docIds: [docId] });
  if (files.length === 0) return null;

  const doc = files[0];
  const obj = await bucket.get(doc.r2Key);
  if (!obj) return null;

  return {
    body: obj.body,
    filename: doc.filename,
    fileType: doc.fileType,
    fileSizeBytes: doc.fileSizeBytes,
  };
}

/**
 * Build register CSV exports for inclusion in ZIP packages.
 * Returns a Map of filename → CSV content.
 * Silently returns empty map if comms tables have no data.
 */
export async function buildRegisterCsvs(
  db: D1Database,
  projectId: string,
): Promise<Map<string, string>> {
  const csvs = new Map<string, string>();

  try {
    const [transmittalCsv, rfiCsv, commsLogCsv] = await Promise.all([
      exportTransmittalRegister(db, projectId),
      exportRfiRegister(db, projectId),
      exportCommsLog(db, projectId),
    ]);

    if (transmittalCsv.split('\n').length > 1) {
      csvs.set('transmittal-register.csv', transmittalCsv);
    }
    if (rfiCsv.split('\n').length > 1) {
      csvs.set('rfi-register.csv', rfiCsv);
    }
    if (commsLogCsv.split('\n').length > 1) {
      csvs.set('comms-log.csv', commsLogCsv);
    }
  } catch {
    // Comms tables may not exist for all projects — non-fatal
  }

  return csvs;
}
