/**
 * EBATT-727 Sprint 1 (SPEC §4.1, §5; PRD §7.10, decisions 3 and 4): the rules one uploaded
 * interview artefact must satisfy before the route stores it. Pure — no imports and no I/O — so the
 * route and the tests judge a file the same way. A file is accepted only when its extension, its
 * declared MIME type and its first bytes name ONE kind (decision 3), and the row stores that kind's
 * canonical type, never the client's string.
 */

/** 20 MiB per file (PRD §7.10); MiB, as `MAX_FILE_SIZES.pdf`. */
export const INTERVIEW_ARTEFACT_MAX_BYTES = 20 * 1024 * 1024;
/** At most 20 files per respondent (decision 4): 20 × 20 MiB bounds one respondent at 400 MB. */
export const INTERVIEW_ARTEFACT_MAX_FILES = 20;
/** The head the kind check reads: enough for every signature in the table below. */
export const ARTEFACT_SNIFF_BYTES = 1024;

export type InterviewArtefactKindId = "pdf" | "png" | "jpeg" | "webp" | "csv" | "xlsx" | "docx";

/** One accepted kind: its extensions, its declared MIME types (`[0]` is canonical) and its magic. */
export interface InterviewArtefactKind {
  kind: InterviewArtefactKindId;
  extensions: readonly string[];
  mimeTypes: readonly string[];
  magic: (head: Uint8Array) => boolean;
}

const startsWith = (head: Uint8Array, bytes: readonly number[], at = 0): boolean =>
  bytes.every((byte, index) => head[at + index] === byte);
const ascii = (text: string): number[] => [...text].map((char) => char.charCodeAt(0));
/** Both XLSX and DOCX are ZIP containers, so only the name and the type tell them apart. */
const ZIP = [0x50, 0x4b, 0x03, 0x04];
const FILE_NAME_MAX_CHARS = 200;

/** Every accepted kind; HEIC is deliberately absent (decision 3, amendment A11(d)). */
export const INTERVIEW_ARTEFACT_KINDS: readonly InterviewArtefactKind[] = [
  { kind: "pdf", extensions: ["pdf"], mimeTypes: ["application/pdf"],
    magic: (h) => startsWith(h, ascii("%PDF-")) },
  { kind: "png", extensions: ["png"], mimeTypes: ["image/png"],
    magic: (h) => startsWith(h, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) },
  { kind: "jpeg", extensions: ["jpg", "jpeg"], mimeTypes: ["image/jpeg"],
    magic: (h) => startsWith(h, [0xff, 0xd8, 0xff]) },
  { kind: "webp", extensions: ["webp"], mimeTypes: ["image/webp"],
    magic: (h) => startsWith(h, ascii("RIFF")) && startsWith(h, ascii("WEBP"), 8) },
  // EBATT-264 (upload-validation.ts:53-55): browsers send text/csv, the Excel type or nothing.
  { kind: "csv", extensions: ["csv"],
    mimeTypes: ["text/csv", "application/vnd.ms-excel", "text/plain", ""],
    magic: (h) => h.indexOf(0) === -1 },
  { kind: "xlsx", extensions: ["xlsx"],
    mimeTypes: ["application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"],
    magic: (h) => startsWith(h, ZIP) },
  { kind: "docx", extensions: ["docx"],
    mimeTypes: ["application/vnd.openxmlformats-officedocument.wordprocessingml.document"],
    magic: (h) => startsWith(h, ZIP) },
];

/** The file picker's `accept` value, derived so a new kind cannot drift from it. */
export const INTERVIEW_ARTEFACT_ACCEPT: string = INTERVIEW_ARTEFACT_KINDS
  .flatMap((entry) => entry.extensions.map((extension) => `.${extension}`)).join(",");

export type ArtefactFileProblem = "file_empty" | "file_too_large" | "file_type_not_accepted";

/** What the upload has already learned about the file before any kind check. */
export interface ArtefactFileFacts {
  name: string;
  type: string;
  size: number;
  head: Uint8Array;
}

export type ArtefactFileVerdict =
  | { ok: true; kind: InterviewArtefactKindId; contentType: string; extension: string; fileName: string }
  | { ok: false; problem: ArtefactFileProblem };

/** Last path segment, no control characters, at most 200 characters; never empty. */
export function artefactFileName(raw: string, extension: string): string {
  const base = raw.split(/[\\/]/).pop() ?? "";
  const clean = base.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, FILE_NAME_MAX_CHARS);
  return clean === "" ? `upload.${extension}` : clean;
}

/** Size first; then extension, declared MIME type and first bytes must all name ONE kind. */
export function classifyArtefactFile(file: ArtefactFileFacts): ArtefactFileVerdict {
  if (file.size === 0) return { ok: false, problem: "file_empty" };
  if (file.size > INTERVIEW_ARTEFACT_MAX_BYTES) return { ok: false, problem: "file_too_large" };
  const extension = file.name.includes(".") ? (file.name.split(".").pop() ?? "").toLowerCase() : "";
  const mime = file.type.split(";")[0].trim().toLowerCase();
  const kind = INTERVIEW_ARTEFACT_KINDS.find((entry) => entry.extensions.includes(extension));
  if (!kind || !kind.mimeTypes.includes(mime) || !kind.magic(file.head)) {
    return { ok: false, problem: "file_type_not_accepted" };
  }
  return {
    ok: true, kind: kind.kind, contentType: kind.mimeTypes[0], extension,
    fileName: artefactFileName(file.name, extension),
  };
}

/** The canonical type's first extension, or null for a type no kind stores (`image/jpeg` → `jpg`). */
export function artefactExtension(contentType: string): string | null {
  const kind = INTERVIEW_ARTEFACT_KINDS.find((entry) => entry.mimeTypes[0] === contentType);
  return kind === undefined ? null : kind.extensions[0];
}
