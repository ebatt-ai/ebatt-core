/**
 * GET /api/v1/batteries/documents/download/[token]
 *
 * Redeem an HMAC download token minted by
 * `POST /api/v1/batteries/documents/[documentId]/download-token` and stream the
 * datasheet bytes from the `DATASHEET_STORAGE` R2 bucket. Mirrors the live PDF
 * download route (`/api/download/[token]`) but returns JSON status codes (per
 * SPEC §4) instead of HTML pages.
 *
 * The token's signed `documentId` is the ONLY selector — there is no
 * user-supplied document id on this route, so a token for document A can never
 * resolve document B ("token for doc A cannot fetch doc B" is structural). A bad
 * or expired token yields 410, never 500.
 */
import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api/response";
import { getDocumentById } from "@/lib/batteries/document-queries";
import { verifyDocumentToken } from "@/lib/batteries/document-tokens";
import { getDatasheetBucket } from "@/lib/delivery/r2-types";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

/** Best-effort extension inference from the stored MIME type. */
const MIME_EXTENSIONS: Record<string, string> = {
  "application/pdf": "pdf",
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "text/plain": "txt",
  "text/csv": "csv",
  "application/zip": "zip",
  "application/octet-stream": "bin",
};

/**
 * Reduce an arbitrary title to a Content-Disposition-safe filename: printable
 * ASCII only (drops control chars incl CR/LF and all non-ASCII), with header /
 * path-traversal characters removed. Guards against header injection via a
 * hostile `title` (R4).
 */
function toSafeAscii(input: string): string {
  let out = "";
  for (const ch of input) {
    const code = ch.charCodeAt(0);
    if (code < 0x20 || code > 0x7e) continue; // controls (CR/LF/TAB) + non-ASCII
    if ('"\\/;,'.includes(ch)) continue; // header + path-separator chars
    out += ch;
  }
  return out.replace(/\s+/g, "_").replace(/^_+|_+$/g, "");
}

function safeFilename(doc: {
  id: string;
  title: string | null;
  mime_type: string | null;
}): string {
  const fallback = toSafeAscii(`document-${doc.id}`) || "document";
  let name = toSafeAscii(doc.title ?? "");
  if (name.length === 0) name = fallback;
  name = name.slice(0, 120);

  const ext = doc.mime_type ? MIME_EXTENSIONS[doc.mime_type] : undefined;
  if (ext && !name.toLowerCase().endsWith(`.${ext}`)) {
    name = `${name}.${ext}`;
  }
  return name;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const env = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env as Env;
    if (!env?.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    const { token } = await params;
    const payload = token ? verifyDocumentToken(token) : null;
    if (!payload) {
      return apiError("validation_error", "Download link expired or invalid", {
        status: 410,
        requestId,
      });
    }

    const doc = await getDocumentById(env.DB, payload.documentId);
    if (!doc) {
      return apiError("validation_error", "Document not found", {
        status: 404,
        requestId,
      });
    }

    // A link-only row should never have been minted a token; guard defensively.
    if (doc.r2_key === null) {
      return apiError(
        "validation_error",
        "No downloadable file for this document",
        { status: 404, requestId },
      );
    }

    const object = await getDatasheetBucket().get(doc.r2_key);
    if (!object) {
      return apiError("validation_error", "File not found in storage", {
        status: 404,
        requestId,
      });
    }

    return new NextResponse(object.body, {
      status: 200,
      headers: {
        "Content-Type": doc.mime_type ?? "application/octet-stream",
        "Content-Disposition": `attachment; filename="${safeFilename(doc)}"`,
        "Content-Length": String(doc.size_bytes ?? object.size),
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "battery_document_download_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
