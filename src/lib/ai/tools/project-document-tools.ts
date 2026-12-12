/**
 * AI tool definitions for project document interpretation (EBATT-052).
 * Factory pattern: createProjectDocumentTools(env, userId) returns tool set.
 * Loads extraction results from D1, no external API calls.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { getUploadById, listUserUploads, updateUploadStatus } from "@/lib/project-documents/queries";
import { identifyGaps } from "@/lib/project-documents/extraction-schemas";
import { mergeExtractionResults } from "@/lib/project-documents/merge-engine";
import { analyzeGaps } from "@/lib/project-documents/gap-analyzer";
import { parseLoadSchedule, type ParseLoadResult } from "@/lib/project-documents/load-bridge";
import { buildDutyCycleProfile } from "@/lib/project-documents/extraction-to-requirements";
import {
  extractProjectParameters,
  isExtractionError,
  isDatasheetRouting,
} from "@/lib/project-documents/extraction-engine";
import { failureSentence, storedFailureCode } from "@/lib/project-documents/extraction-failure";
import { getPageTexts } from "@/lib/project-documents/page-text/page-text-store";
import {
  buildFieldEvidence,
  type FieldEvidence,
} from "@/lib/project-documents/page-text/quote-locator";
import type {
  ProjectDocument,
  ProjectType,
  ProjectFileType,
  MergedExtractionResult,
} from "@/lib/project-documents/types";

/** Format a document record for tool output (token-efficient). */
function toDocumentSummary(doc: ProjectDocument): Record<string, unknown> {
  return {
    uploadId: doc.id,
    filename: doc.filename,
    fileType: doc.fileType,
    status: doc.status,
    projectType: doc.projectType,
    confidence: doc.extractionConfidence,
    createdAt: doc.createdAt,
  };
}

/** The loadSteps preview (EBATT-249 S3, flattened in EBATT-962 S4); preview only, never writes. */
function buildLoadStepsPreview(params: Record<string, unknown>): ParseLoadResult | null {
  const sched = params.loadScheduleSummary;
  const raw = typeof sched === "string" && sched.trim() !== "" ? sched : params.loadSummary;
  const schedule = typeof raw === "string" && raw.trim() !== "" ? raw : null;
  if (schedule === null) return null;
  // Non-positive or non-finite voltage is engineering nonsense — treat it as absent.
  const v = params.systemVoltage;
  const voltage = typeof v === "number" && Number.isFinite(v) && v > 0 ? v : null;
  const parsed = parseLoadSchedule(schedule, voltage);
  // EBATT-962 Sprint 4 / EBATT-971 A4: the builder's profile (period schedule, or the summary when the
  // schedule is unusable) is exactly the flattened steps Confirm writes; a usable string has no
  // skipped entry, so skippedCount is 0. An unusable string keeps the raw parse's own count below.
  if (parsed.status === "ok") {
    const profile = buildDutyCycleProfile(params);
    if (profile !== null) {
      const steps = profile.steps.map((s) => ({ ...s, source: "extracted" as const }));
      return { status: "ok", steps, skippedCount: 0 };
    }
  }
  return parsed;
}

/**
 * Create project document tools with injected env bindings.
 * Requires userId for user-scoped D1 queries.
 */
export function createProjectDocumentTools(env: AIEnv, userId?: string) {
  return {
    interpretProjectDocument: tool({
      description:
        "Retrieve and display AI-extracted parameters from an uploaded project document. Returns structured electrical, spatial, environmental, compliance, and battery preference parameters with gap analysis. When existingContext is provided (from a previous document extraction), merges results with source attribution and conflict detection.",
      inputSchema: z.object({
        uploadId: z.string().describe("ID of the uploaded project document"),
        existingContext: z
          .object({
            params: z.record(z.string(), z.unknown()).describe("Previously extracted parameters"),
            sourceMap: z
              .record(
                z.string(),
                z.object({
                  value: z.unknown(),
                  source: z.string(),
                  uploadId: z.string(),
                }),
              )
              .optional()
              .describe("Source attribution from previous extraction"),
            conflicts: z
              .array(
                z.object({
                  field: z.string(),
                  sources: z.array(
                    z.object({
                      value: z.unknown(),
                      source: z.string(),
                      uploadId: z.string(),
                    }),
                  ),
                }),
              )
              .optional()
              .describe("Existing conflicts from previous merges"),
            projectTypes: z
              .array(z.string())
              .optional()
              .describe("Project types from previous documents"),
          })
          .optional()
          .describe(
            "Context from previous document extractions — pass this when the user uploads a second or subsequent document to merge results",
          ),
      }),
      execute: async ({ uploadId, existingContext }): Promise<Record<string, unknown>> => {
        if (!userId) {
          return { error: "Authentication required to access project documents" };
        }

        const doc = await getUploadById(env.DB, uploadId, userId);
        if (!doc) {
          return { error: "Document not found or access denied" };
        }

        if (doc.status === "pending" || doc.status === "extracting") {
          return {
            error: "Extraction is still in progress. Please wait and try again.",
            status: doc.status,
            uploadId: doc.id,
          };
        }

        if (doc.status === "error") {
          const errorInfo = doc.extractedParams as {
            error?: string;
            phase?: string;
          } | null;
          const phase = errorInfo?.phase ?? "unknown";
          // EBATT-777 (A1): the stored code picks eBatt's sentence; a row written before it keeps the phase text.
          const code = storedFailureCode(errorInfo);
          const phaseDescriptions: Record<string, string> = {
            content_prep: "The document format couldn't be processed",
            classification: "The document type couldn't be identified",
            extraction: "Parameters couldn't be extracted from this document",
            unknown: "The extraction failed for an unknown reason",
          };
          const phaseDescription = phaseDescriptions[phase] ?? phaseDescriptions["unknown"];

          return {
            error: `Extraction failed: ${phaseDescription}.`,
            status: "error",
            uploadId: doc.id,
            filename: doc.filename,
            failurePhase: phase,
            ...(code ? { failureCode: code } : {}),
            // EBATT-544 (#1125): stored text is shown only when the engine wrote it for the user
            // (content_prep, extraction-engine.ts:178, :188); older rows may hold provider text.
            failureMessage: phase === "content_prep" && errorInfo?.error
              ? errorInfo.error
              : code ? failureSentence(code) : phaseDescription,
            suggestions: [
              "Use the retryDocumentExtraction tool to retry extraction without re-uploading",
              "Enter parameters manually — I can help with a structured form",
              "Start from a project template if you know the project type",
            ],
          };
        }

        if (!doc.extractedParams) {
          return {
            error: "No extraction results available for this document.",
            status: doc.status,
            uploadId: doc.id,
          };
        }

        const params = doc.extractedParams;
        const projectType = (doc.projectType ?? "general") as ProjectType;

        // Multi-document merge when existingContext is provided
        if (existingContext) {
          const existing: MergedExtractionResult = {
            params: existingContext.params,
            sourceMap: (existingContext.sourceMap ?? {}) as MergedExtractionResult["sourceMap"],
            conflicts: (existingContext.conflicts ?? []) as MergedExtractionResult["conflicts"],
            gaps: identifyGaps(existingContext.params),
            projectTypes: (existingContext.projectTypes ?? []) as ProjectType[],
          };

          const merged = mergeExtractionResults(
            existing,
            { projectType, confidence: doc.extractionConfidence ?? 0, params, gaps: [], warnings: [] },
            doc.filename,
            doc.id,
          );

          const gapAnalysis = analyzeGaps(merged.params, merged.projectTypes[0] ?? "general");
          const loadSteps = buildLoadStepsPreview(merged.params);

          return {
            uploadId: doc.id,
            filename: doc.filename,
            status: doc.status,
            merged: true,
            mergedParams: merged.params,
            sourceMap: merged.sourceMap,
            conflicts: merged.conflicts,
            projectTypes: merged.projectTypes,
            gaps: merged.gaps,
            gapCount: merged.gaps.length,
            hasGaps: merged.gaps.length > 0,
            gapAnalysis: {
              criticalGaps: gapAnalysis.criticalGaps,
              optionalGaps: gapAnalysis.optionalGaps,
              completenessPercent: gapAnalysis.completenessPercent,
              canStartWorkflow: gapAnalysis.canStartWorkflow,
            },
            ...(loadSteps !== null ? { loadSteps } : {}),
          };
        }

        // EBATT-925 W1-4: per-field page/quote evidence from the stored page text.
        // A read failure omits the map rather than failing the extraction result.
        let evidence: Record<string, FieldEvidence> | undefined;
        try {
          const pageTexts = doc.fileType === "pdf" ? await getPageTexts(env.DB, doc.id) : [];
          evidence = buildFieldEvidence(params, pageTexts);
        } catch (error) {
          console.error(
            JSON.stringify({
              event: "page_text_evidence_error",
              uploadId: doc.id,
              error: error instanceof Error ? error.message : String(error),
            }),
          );
        }

        // Single document — standard flow
        const gaps = identifyGaps(params);
        const gapAnalysis = analyzeGaps(params, projectType);
        const loadSteps = buildLoadStepsPreview(params);

        return {
          uploadId: doc.id,
          filename: doc.filename,
          fileType: doc.fileType,
          status: doc.status,
          projectType: doc.projectType,
          confidence: doc.extractionConfidence,
          params,
          gaps,
          gapCount: gaps.length,
          hasGaps: gaps.length > 0,
          gapAnalysis: {
            criticalGaps: gapAnalysis.criticalGaps,
            optionalGaps: gapAnalysis.optionalGaps,
            completenessPercent: gapAnalysis.completenessPercent,
            canStartWorkflow: gapAnalysis.canStartWorkflow,
          },
          ...(loadSteps !== null ? { loadSteps } : {}),
          ...(evidence ? { evidence } : {}),
        };
      },
    }),

    listProjectDocuments: tool({
      description:
        "List the user's uploaded project documents with their extraction status. Use to find uploadIds for interpretProjectDocument.",
      inputSchema: z.object({
        limit: z.number().optional().describe("Max results to return (default 10)"),
      }),
      execute: async ({ limit }): Promise<Record<string, unknown>> => {
        if (!userId) {
          return { error: "Authentication required to access project documents" };
        }

        const { uploads, total } = await listUserUploads(env.DB, userId, {
          limit: limit ?? 10,
        });

        return {
          documents: uploads.map(toDocumentSummary),
          total,
        };
      },
    }),

    retryDocumentExtraction: tool({
      description:
        "Retry AI extraction on a previously failed or pending project document. Reads the original file from R2 and re-runs the two-pass extraction engine. Use when interpretProjectDocument returns an error status.",
      inputSchema: z.object({
        uploadId: z.string().describe("ID of the uploaded project document to retry"),
      }),
      execute: async ({ uploadId }): Promise<Record<string, unknown>> => {
        if (!userId) {
          return { error: "Authentication required to retry extraction" };
        }

        // Verify document exists and user owns it
        const doc = await getUploadById(env.DB, uploadId, userId);
        if (!doc) {
          return { error: "Document not found or access denied" };
        }

        // Only retry error or pending documents
        if (doc.status !== "error" && doc.status !== "pending") {
          return {
            error: `Cannot retry document with status '${doc.status}'. Only 'error' or 'pending' documents can be retried.`,
            status: doc.status,
            uploadId: doc.id,
          };
        }

        // Read file from R2
        if (!env.PROJECT_DOCS) {
          return { error: "Document storage unavailable. Please try again later." };
        }

        const r2Object = await env.PROJECT_DOCS.get(doc.r2Key);
        if (!r2Object) {
          return {
            error: "Original file not found in storage. Please re-upload the document.",
            uploadId: doc.id,
          };
        }

        const fileBuffer = await r2Object.arrayBuffer();

        // Update status to extracting
        await updateUploadStatus(env.DB, uploadId, { status: "extracting" });

        // Re-run extraction
        const result = await extractProjectParameters(
          env.ANTHROPIC_API_KEY,
          fileBuffer,
          doc.fileType as ProjectFileType,
        );

        if (isExtractionError(result)) {
          await updateUploadStatus(env.DB, uploadId, {
            status: "error",
            extractedParams: JSON.stringify({
              error: result.message,
              phase: result.phase,
              code: result.code,
            }),
          });

          return {
            error: `Retry failed: ${result.message}`,
            status: "error",
            uploadId: doc.id,
            filename: doc.filename,
            failurePhase: result.phase,
            failureCode: result.code,
            failureMessage: result.phase === "content_prep" ? result.message : failureSentence(result.code),
            suggestions: [
              "Enter parameters manually — I can help with a structured form",
              "Start from a project template if you know the project type",
            ],
          };
        }

        // Datasheet routing — not supported from retry tool
        if (isDatasheetRouting(result)) {
          return {
            success: false,
            error: 'Document detected as datasheet — re-upload to trigger battery extraction',
            uploadId: doc.id,
            filename: doc.filename,
            routedTo: 'battery_extraction',
          };
        }

        // Extraction succeeded — update D1
        await updateUploadStatus(env.DB, uploadId, {
          status: "review",
          projectType: result.projectType,
          extractedParams: JSON.stringify(result.params),
          extractionConfidence: result.confidence,
        });

        return {
          success: true,
          retried: true,
          uploadId: doc.id,
          filename: doc.filename,
          status: "review",
          projectType: result.projectType,
          confidence: result.confidence,
          params: result.params,
          gaps: result.gaps,
          warnings: result.warnings,
        };
      },
    }),
  };
}
