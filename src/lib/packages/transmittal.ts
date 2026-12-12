/**
 * Transmittal cover model (EBATT-254 Sprint 5).
 *
 * `buildTransmittalRows` merges the generated (server-rendered) bundle
 * documents with the include-if-available manufacturer documents into a single
 * deterministic transmittal register. Generated rows keep their input order
 * (`origin: 'generated'`), then manufacturer entries follow in resolver order
 * (`origin: 'manufacturer'`).
 *
 * HARD CONTRACT: pure — no clock, no IO. `issueDate` is an explicit ISO string
 * supplied by the caller (the upgrade route); the lib NEVER calls `Date.now()`.
 *
 * See SPEC.md §4.5 and §5 Sprint 5.
 */
import type { ManufacturerDocEntry } from './atlas-bundle';

export interface TransmittalRow {
  docNumber: string;
  title: string;
  revisionLetter: string;
  /** ISO 19650 status code for generated docs (e.g. "S3"); a marker otherwise. */
  status: string;
  pageCount: number | null;
  origin: 'generated' | 'manufacturer';
}

export interface TransmittalCoverInput {
  projectName: string;
  projectCode: string | null;
  /** explicit ISO date — never Date.now() in the lib (the route passes it in). */
  issueDate: string;
  rows: TransmittalRow[];
  manufacturerDocs: ManufacturerDocEntry[];
}

/** Stable doc number for a manufacturer entry (no register number exists). */
function manufacturerDocNumber(entry: ManufacturerDocEntry): string {
  return entry.kind === 'certificate' ? 'MFR-CERT' : 'MFR-DATA';
}

/**
 * Merge generated bundle docs and manufacturer docs into transmittal rows.
 *
 * Generated rows preserve input order; manufacturer rows follow in resolver
 * order. A manufacturer entry that resolved to a fetchable artifact is marked
 * `INCL`; an unavailable one is `N/A` so the cover transparently records the
 * "platform-generated equivalent" line.
 */
export function buildTransmittalRows(
  generated: ReadonlyArray<{
    docNumber: string;
    title: string;
    revisionLetter: string;
    status: string;
    pageCount?: number | null;
  }>,
  manufacturerDocs: ReadonlyArray<ManufacturerDocEntry>,
): TransmittalRow[] {
  const generatedRows: TransmittalRow[] = generated.map((g) => ({
    docNumber: g.docNumber,
    title: g.title,
    revisionLetter: g.revisionLetter,
    status: g.status,
    pageCount: g.pageCount ?? null,
    origin: 'generated',
  }));

  const manufacturerRows: TransmittalRow[] = manufacturerDocs.map((m) => ({
    docNumber: manufacturerDocNumber(m),
    title: m.label,
    revisionLetter: '—',
    status: m.available ? 'INCL' : 'N/A',
    pageCount: null,
    origin: 'manufacturer',
  }));

  return [...generatedRows, ...manufacturerRows];
}
