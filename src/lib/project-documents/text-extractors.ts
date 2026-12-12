/**
 * File-type-specific content preparation for Claude AI extraction (EBATT-052).
 * Converts uploaded file buffers into Vercel AI SDK content parts.
 *
 * Supported paths:
 * - PDF: file part (proven pattern from EBATT-048 datasheet extraction)
 * - Images (PNG/JPG/WEBP): image part via Claude vision
 * - DOCX: file part (Claude handles DOCX natively — no mammoth.js dependency)
 */
import type { ImagePart, FilePart } from 'ai';
import type { ProjectFileType } from './types';

/** A content part that can be passed to Claude via Vercel AI SDK messages. */
export type FileContentPart = ImagePart | FilePart;

/**
 * Media type mapping for content parts. Partial because not every
 * ProjectFileType is AI-extractable — CSV (EBATT-264) is parsed
 * deterministically in the upload route and never reaches this path, so it is
 * intentionally absent and isExtractable('csv') is false.
 */
const MEDIA_TYPES: Partial<Record<ProjectFileType, string>> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
};

/**
 * Prepare a file buffer as a Claude-compatible content part.
 * PDFs and DOCX → file part. Images → image part (vision).
 * Returns null for unsupported file types.
 */
export function prepareContentPart(
  buffer: ArrayBuffer,
  fileType: ProjectFileType,
): FileContentPart | null {
  const mediaType = MEDIA_TYPES[fileType];
  if (!mediaType) return null;

  if (fileType === 'png' || fileType === 'jpg' || fileType === 'jpeg' || fileType === 'webp') {
    return { type: 'image', image: buffer, mediaType };
  }

  // PDF and DOCX: send as file part
  return { type: 'file', data: buffer, mediaType };
}

/** Check whether a file type is supported for extraction. */
export function isExtractable(fileType: ProjectFileType): boolean {
  return fileType in MEDIA_TYPES;
}

/** PDF magic bytes: %PDF- */
const PDF_MAGIC = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]);

/** Check first 5 bytes for the %PDF- magic header. */
export function isPdfMagicValid(buffer: ArrayBuffer): boolean {
  if (buffer.byteLength < 5) return false;
  const header = new Uint8Array(buffer, 0, 5);
  return header.every((byte, i) => byte === PDF_MAGIC[i]);
}

/**
 * Detect PDF encryption by scanning raw bytes for the /Encrypt dictionary marker.
 * Per ISO 32000, the /Encrypt entry appears in the trailer/xref when encryption is active.
 * Only scans the last ~4KB of the file (where trailer lives) to avoid false positives
 * from body text and to keep performance constant regardless of file size.
 *
 * Returns { encrypted: false } for non-PDF buffers (graceful no-op).
 */
export function detectPdfEncryption(
  buffer: ArrayBuffer,
): { encrypted: boolean; reason?: string } {
  if (!isPdfMagicValid(buffer)) {
    return { encrypted: false };
  }

  const bytes = new Uint8Array(buffer);
  // Scan the last 4KB (or full file if smaller) for /Encrypt marker
  const scanStart = Math.max(0, bytes.length - 4096);
  const tail = new TextDecoder('ascii', { fatal: false }).decode(
    bytes.slice(scanStart),
  );

  if (tail.includes('/Encrypt')) {
    return {
      encrypted: true,
      reason: 'PDF contains /Encrypt dictionary — file is password-protected or encrypted',
    };
  }

  return { encrypted: false };
}
