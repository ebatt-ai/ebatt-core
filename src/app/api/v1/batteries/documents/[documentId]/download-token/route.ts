/**
 * POST /api/v1/batteries/documents/[documentId]/download-token
 *
 * Mint a short-lived HMAC download token for a promoted battery document
 * (`battery_documents`, seeded by the EBATT-317 promotion engine). Auth-gated to
 * any authenticated user — catalog documents are reference data for logged-in
 * users, NOT public — so it reuses the Sprint 1 admin-route auth chain MINUS
 * `requireRole`.
 *
 * A **link-only** row (`r2_key IS NULL`) has no mirrored bytes; it returns
 * `{ source_url }` and no token (the client opens the manufacturer's page). A
 * **mirrored** row returns `{ token, expires_at }`; the token is redeemed at
 * `GET /api/v1/batteries/documents/download/[token]`.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import { getDocumentById } from "@/lib/batteries/document-queries";
import {
  generateDocumentToken,
  verifyDocumentToken,
  DOC_TOKEN_TTL_SECONDS,
} from "@/lib/batteries/document-tokens";
import { D1Database } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ documentId: string }> },
): Promise<Response> {
  const startTime = performance.now();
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

    const auth = await authenticateRequest(request, env);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // battery_documents.id is TEXT — validate non-empty, do NOT parseInt.
    const { documentId } = await params;
    if (!documentId || documentId.trim().length === 0) {
      return apiError("validation_error", "Document ID is required", {
        status: 400,
        requestId,
      });
    }

    const doc = await getDocumentById(env.DB, documentId);
    if (!doc) {
      return apiError("validation_error", "Document not found", {
        status: 404,
        requestId,
      });
    }

    const responseTimeMs = Math.round(performance.now() - startTime);

    // Link-only row: no mirrored bytes, hand back the external provenance URL.
    if (doc.r2_key === null) {
      return apiSuccess(
        { source_url: doc.source_url },
        { standard: "EBATT-319", requestId, responseTimeMs },
      );
    }

    // Mirrored row: mint a token and report its exact expiry. Decoding the
    // just-minted token guarantees `expires_at` equals the signed `exp` (no
    // Date.now() drift between generation and the response).
    const token = generateDocumentToken(doc.id);
    const verified = verifyDocumentToken(token);
    const expiresAt =
      verified?.exp ?? Math.floor(Date.now() / 1000) + DOC_TOKEN_TTL_SECONDS;
    return apiSuccess(
      { token, expires_at: expiresAt },
      { standard: "EBATT-319", requestId, responseTimeMs },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "battery_document_mint_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
