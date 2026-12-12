/**
 * POST /api/v1/project-documents/upload
 * Upload a project document (PDF/DOCX/PNG/JPG/WEBP), store in R2, create D1 record.
 * Auth-gated (any authenticated user), rate-limited (5/hour/user).
 * EBATT-052 Sprint 1 Phase 2.
 * EBATT-539: an upload with an owned projectId is filed to that project's register as a SPECIFICATION before extraction starts.
 */
import { NextRequest } from "next/server";
import { authenticateRequest } from "@/lib/api/auth-middleware";
import { apiSuccess, apiError } from "@/lib/api/response";
import {
  createUploadRecord,
  countRecentUploads,
  updateUploadStatus,
} from "@/lib/project-documents/queries";
import { UPLOAD_RATE_LIMIT } from "@/lib/project-documents/types";
import { checkUploadRateLimit, getMaxFileSize, getMimeType, resolveFileType } from "@/lib/project-documents/upload-validation";
import { verifyProjectContextOwnership } from "@/lib/doc-register/ownership";
import { computeSha256 } from "@/lib/doc-register/storage";
import { ASSISTANT_UPLOAD_DOC_TYPE, fileUploadToProject } from "@/lib/doc-register/file-upload";
import { runExtractionInBackground } from "@/lib/doc-register/extraction-bg";
import { parseCsvLoadList } from "@/lib/project-documents/csv-load-bridge";
import { runPageTextIntake } from "@/lib/project-documents/page-text/page-text-store";
import type { LoadStep, LoadProfile } from "@/lib/project-context/types";
import type { D1Database, R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env {
  DB: D1Database;
  PROJECT_DOCS?: R2Bucket;
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);

  try {
    const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]
      ?.env;
    const env: Env = { DB: cfCtx?.DB, PROJECT_DOCS: cfCtx?.PROJECT_DOCS };

    if (!env.DB) {
      return apiError("internal_error", "Service temporarily unavailable", {
        status: 503,
        requestId,
      });
    }

    // Auth check
    const auth = await authenticateRequest(request, env as any);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }

    // In-memory rate limit
    if (!checkUploadRateLimit(auth.context.userId)) {
      return apiError(
        "rate_limit_exceeded",
        `Upload rate limit: ${UPLOAD_RATE_LIMIT} per hour`,
        { requestId },
      );
    }

    // D1-backed rate limit (survives worker restarts)
    const recentCount = await countRecentUploads(
      env.DB,
      auth.context.userId,
    );
    if (recentCount >= UPLOAD_RATE_LIMIT) {
      return apiError(
        "rate_limit_exceeded",
        `Upload rate limit: ${UPLOAD_RATE_LIMIT} per hour`,
        { requestId },
      );
    }

    // Parse multipart form data
    const formData = await request.formData();
    const file = formData.get("file");
    const workflowId = formData.get("workflow_id");
    // EBATT-539 (D3): the project the Assistant was opened from. CSV ignores it (D-11).
    const rawProjectId = formData.get("projectId");
    const projectId =
      typeof rawProjectId === "string" && rawProjectId.trim() ? rawProjectId.trim() : null;

    if (!file || typeof file === "string") {
      return apiError(
        "validation_error",
        "File is required (multipart field: file)",
        { requestId },
      );
    }

    const filename = file.name || "document";

    // Validate MIME / extension
    const fileType = resolveFileType(file.type, filename);
    if (!fileType) {
      return apiError(
        "validation_error",
        `Unsupported file type. Accepted: PDF, DOCX, PNG, JPG, WEBP, CSV`,
        { requestId },
      );
    }

    // Validate file size
    const maxSize = getMaxFileSize(fileType);
    if (file.size > maxSize) {
      return apiError(
        "validation_error",
        `File exceeds maximum size of ${Math.round(maxSize / (1024 * 1024))}MB for ${fileType.toUpperCase()} files`,
        { requestId },
      );
    }

    // CSV load-list short-circuit (EBATT-264): parse deterministically — no AI,
    // no R2/D1 persistence. Returns the strict proposedLoadPatch for the
    // client-side Apply/Reject card; CSV uploads are transient.
    if (fileType === "csv") {
      const csvText = new TextDecoder().decode(await file.arrayBuffer());

      // systemVoltageV is client-supplied (Sprint 3 wires it from project
      // context); absent/garbage → null → amp-only rows surface needsVoltage.
      const rawV = formData.get("system_voltage_v");
      const systemVoltageV =
        typeof rawV === "string" && rawV.trim() !== "" && Number.isFinite(Number(rawV))
          ? Number(rawV)
          : null;

      const result = parseCsvLoadList(csvText, systemVoltageV);

      // Build the strict patch by EXPLICIT field map — never spread the parsed
      // step (it carries `source: 'extracted'`, which breaches the .strict()
      // patchContext boundary). Mirror design-tools.ts:288-294.
      const steps: LoadStep[] =
        result.status === "empty"
          ? []
          : result.steps.map((s) => ({
              durationMinutes: s.durationMinutes,
              loadKw: s.loadKw,
              label: s.label,
            }));
      const loadProfile: LoadProfile = { presetId: null, steps };

      const loadStatus = result.status; // 'ok' | 'needsVoltage' | 'empty'
      const skippedCount = result.status === "empty" ? 0 : result.skippedCount;
      const ampsOnlyCount =
        result.status === "needsVoltage" ? result.ampsOnlyCount : 0;
      const loadSummary =
        loadStatus === "needsVoltage"
          ? `${ampsOnlyCount} load step(s) are amps-only; provide the DC system voltage to convert.`
          : loadStatus === "empty"
            ? "No load rows recognized in the CSV."
            : `Parsed ${steps.length} load step(s)${skippedCount > 0 ? ` (${skippedCount} skipped)` : ""}.`;

      return apiSuccess(
        {
          filename,
          fileType,
          status: "parsed" as const, // NOT "extracting" — client must not poll
          loadStatus,
          proposedLoadPatch: steps.length > 0 ? { loadProfile } : undefined,
          loadSummary,
          ampsOnlyCount,
          skippedCount,
        },
        { standard: "EBATT-264", requestId },
      );
    }

    // EBATT-539: check the project before anything is stored. Not found and not
    // yours are one 404, as on POST /api/v1/projects/{id}/requirements (D-8).
    if (projectId && !env.PROJECT_DOCS) {
      return apiError("internal_error", "Storage not configured", { status: 503, requestId });
    }
    if (
      projectId &&
      !(await verifyProjectContextOwnership(env.DB, auth.context.tenantId, projectId, auth.context.userId))
    ) {
      return apiError("internal_error", "Project not found", { status: 404, requestId });
    }

    // Read file buffer
    const fileBuffer = await file.arrayBuffer();

    // Upload to R2 (user-scoped key)
    const r2Key = `project-docs/${auth.context.userId}/${crypto.randomUUID()}.${fileType}`;
    if (env.PROJECT_DOCS) {
      await env.PROJECT_DOCS.put(r2Key, fileBuffer, {
        httpMetadata: { contentType: getMimeType(fileType) },
        customMetadata: {
          uploadedBy: auth.context.email,
          userId: auth.context.userId,
          originalFilename: filename,
        },
      });
    }

    // Create D1 record with status='pending'
    const uploadId = await createUploadRecord(env.DB, {
      userId: auth.context.userId,
      workflowId:
        typeof workflowId === "string" && workflowId.trim()
          ? workflowId.trim()
          : null,
      filename,
      fileType,
      r2Key,
      fileSizeBytes: file.size,
    });

    // EBATT-539: file it under the project's E1 before extraction starts, so the
    // project page lists it as soon as this response returns (#1141 J1, D-3).
    const filed = projectId
      ? await fileUploadToProject(env.DB, {
          tenantId: auth.context.tenantId,
          userId: auth.context.userId,
          projectId,
          uploadId,
          docType: ASSISTANT_UPLOAD_DOC_TYPE,
          title: filename,
          filename,
          mimeType: getMimeType(fileType),
          r2Key,
          sha256: await computeSha256(fileBuffer),
          fileSizeBytes: file.size,
        })
      : null;

    // EBATT-925 W1-4: per-page text, before the model extraction. Runs with no
    // Anthropic key too; a failure is logged by the store and never fails the upload.
    await runPageTextIntake(env.DB, uploadId, auth.context.tenantId, fileBuffer, fileType);

    // Kick off AI extraction in the background (fire-and-forget).
    // Returns immediately so the UI is not blocked.
    const apiKey =
      process.env.ANTHROPIC_API_KEY ?? cfCtx?.ANTHROPIC_API_KEY;

    if (apiKey) {
      // Mark as extracting before returning
      await updateUploadStatus(env.DB, uploadId, { status: "extracting" });

      // Durable, dual-writing extraction (EBATT-290). Anchored to the OpenNext
      // Cloudflare execution context's waitUntil so the work survives isolate
      // teardown after the response returns; falls back to fire-and-forget when
      // no ctx is present (e.g. unit tests). The client polls
      // GET /api/v1/project-documents/[id]/status for results.
      const task = runExtractionInBackground({
        db: env.DB,
        apiKey,
        uploadId,
        fileBuffer,
        fileType,
        filename,
      }).catch((err) => {
        console.error(JSON.stringify({
          event: "background_extraction_error",
          requestId,
          uploadId,
          error: err instanceof Error ? err.message : String(err),
        }));
      });

      const ctx = (
        globalThis as unknown as Record<
          symbol,
          { ctx?: { waitUntil?: (p: Promise<unknown>) => void } }
        >
      )[Symbol.for("__cloudflare-context__")]?.ctx;
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(task);
      }
    }

    return apiSuccess(
      {
        uploadId,
        filename,
        fileType,
        fileSizeBytes: file.size,
        status: apiKey ? ("extracting" as const) : ("pending" as const),
        r2Key,
        projectId,
        filedDocId: filed?.docRegisterId ?? null,
        docNumber: filed?.docNumber ?? null,
      },
      { standard: "EBATT-052", requestId },
    );
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "project_document_upload_error",
        requestId,
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
