/**
 * Upload validation helpers for POST /api/v1/project-documents/upload.
 * EBATT-539 D-16: moved verbatim from `upload/route.ts` to keep the route
 * under the 300-line cap. The rate limiter keeps its module-level state here.
 */
import {
  ACCEPTED_MIME_TYPES,
  MAX_FILE_SIZES,
  UPLOAD_RATE_LIMIT,
  type ProjectFileType,
} from "./types";

/** In-memory rate limiter: 5 uploads per hour per user. */
const uploadRateMap = new Map<
  string,
  { count: number; windowStart: number }
>();
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

export function checkUploadRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = uploadRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    uploadRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= UPLOAD_RATE_LIMIT) {
    return false;
  }

  entry.count++;
  return true;
}

/** Resolve file extension from MIME type. */
export function resolveFileType(
  mimeType: string,
  filename: string,
): ProjectFileType | null {
  // Check MIME type first
  const fromMime = ACCEPTED_MIME_TYPES[mimeType];
  if (fromMime) return fromMime;

  // Fallback: check file extension
  const ext = filename.split(".").pop()?.toLowerCase();
  if (ext === "pdf") return "pdf";
  if (ext === "docx") return "docx";
  if (ext === "png") return "png";
  if (ext === "jpg" || ext === "jpeg") return "jpg";
  if (ext === "webp") return "webp";
  // Browsers often send a blank or "application/vnd.ms-excel" MIME for .csv,
  // so the extension fallback is required (EBATT-264).
  if (ext === "csv") return "csv";

  return null;
}

/** Get the max file size for a given file type. */
export function getMaxFileSize(fileType: ProjectFileType): number {
  if (fileType === "pdf") return MAX_FILE_SIZES.pdf;
  if (fileType === "docx") return MAX_FILE_SIZES.docx;
  if (fileType === "csv") return MAX_FILE_SIZES.csv;
  return MAX_FILE_SIZES.image;
}

/** Map file type to MIME for R2 storage. */
export function getMimeType(fileType: ProjectFileType): string {
  switch (fileType) {
    case "pdf":
      return "application/pdf";
    case "docx":
      return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
    case "png":
      return "image/png";
    case "jpg":
    case "jpeg":
      return "image/jpeg";
    case "webp":
      return "image/webp";
    case "csv":
      return "text/csv";
  }
}
