/**
 * AI tool for user battery data extraction (EBATT-048 Sprint 2, EBATT-063 R2 fix).
 * Factory pattern with closure-based userId injection (same as quote tools).
 * Reuses extractBatterySpecs() engine from EBATT-038.
 *
 * EBATT-063: Replaced pdfUrl (HTTP fetch) with uploadId/r2Key (R2 direct fetch)
 * to fix HTML-instead-of-PDF errors when AI hallucinated URLs.
 */
import { tool } from "ai";
import { z } from "zod";
import type { AIEnv } from "../provider";
import { extractBatterySpecs } from "@/lib/ai/tools/datasheet-tools";
import { failureSentence } from "@/lib/project-documents/extraction-failure";
import { noteDataToolFailure } from "@/lib/ai/tool-failure";
import { detectPdfEncryption } from "@/lib/project-documents/text-extractors";
import {
  createUserExtraction,
  updateUserExtractionStatus,
  getUserBatteryCount,
  getUserBatteries,
  MAX_USER_BATTERIES,
} from "@/lib/user-batteries/queries";
import type { UserBatteryRow } from "@/lib/user-batteries/schemas";

// In-memory rate limiter: 3 extractions per hour per user (matches extract route)
const toolRateMap = new Map<string, { count: number; windowStart: number }>();
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;
const RATE_LIMIT_MAX = 3;

function checkToolRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = toolRateMap.get(userId);

  if (!entry || now - entry.windowStart > RATE_LIMIT_WINDOW_MS) {
    toolRateMap.set(userId, { count: 1, windowStart: now });
    return true;
  }

  if (entry.count >= RATE_LIMIT_MAX) return false;
  entry.count++;
  return true;
}

/** Minimal battery summary for token efficiency. */
interface UserBatterySummary {
  id: string;
  manufacturer: string | null;
  modelName: string;
  chemistry: string;
  nominalVoltage: number;
  capacityAh: number;
  createdAt: number;
}

function toSummary(row: UserBatteryRow): UserBatterySummary {
  return {
    id: row.id,
    manufacturer: row.manufacturer,
    modelName: row.model_name,
    chemistry: row.chemistry,
    nominalVoltage: row.nominal_voltage,
    capacityAh: row.nominal_capacity_ah,
    createdAt: row.created_at,
  };
}

/**
 * The caller's own upload row, by uploadId or by r2Key; null when absent or another user's (#2182).
 * The column name comes from a closed pair, never from input, and the value is bound.
 */
async function resolveOwnedUpload(
  db: AIEnv["DB"],
  userId: string,
  ref: { uploadId?: string; r2Key?: string },
): Promise<{ r2_key: string; filename: string } | null> {
  return ref.uploadId
    ? db
        .prepare("SELECT r2_key, filename FROM project_document_uploads WHERE id = ? AND user_id = ?")
        .bind(ref.uploadId, userId)
        .first<{ r2_key: string; filename: string }>()
    : db
        .prepare("SELECT r2_key, filename FROM project_document_uploads WHERE r2_key = ? AND user_id = ?")
        .bind(ref.r2Key, userId)
        .first<{ r2_key: string; filename: string }>();
}

/**
 * Create user battery tools with injected env bindings and userId.
 * Merged separately in the chat route handler where userId is available.
 */
export function createUserBatteryTools(env: AIEnv, userId: string) {
  return {
    extractUserBatteryData: tool({
      description:
        "Extract battery specifications from a PDF datasheet uploaded by the user. Use the uploadId from the user's recent file upload message (e.g., 'Upload ID: abc-123'). Do NOT construct URLs — the tool fetches directly from R2 storage.",
      inputSchema: z.object({
        uploadId: z
          .string()
          .optional()
          .describe(
            "ID from project_document_uploads table. Found in the chat message after user uploads a file (e.g., 'Upload ID: abc-123')."
          ),
        r2Key: z
          .string()
          .optional()
          .describe(
            "Direct R2 object key (fallback if uploadId is unavailable); must be one of your own uploads. Format: project-docs/{userId}/{uuid}.{ext}"
          ),
        manufacturerHint: z
          .string()
          .optional()
          .describe("Manufacturer name hint to improve extraction accuracy"),
        chemistryHint: z
          .enum(["VRLA", "VLA", "LiFePO4", "NiCd"])
          .optional()
          .describe("Expected battery chemistry to improve extraction accuracy"),
      }),
      execute: async (input): Promise<
        | {
            extractionId: string;
            manufacturer: { name: string; country?: string; website_url?: string };
            batteries: unknown[];
            dischargeRates: unknown[];
            confidence: number;
            warnings: string[];
            message: string;
          }
        | { error: string }
      > => {
        try {
          // Validate: at least one identifier required
          if (!input.uploadId && !input.r2Key) {
            return { error: "Provide either uploadId or r2Key to identify the PDF file." };
          }

          // R2 binding check
          if (!env.PROJECT_DOCS) {
            return { error: "R2 storage not available. Contact support." };
          }

          // Rate limit check
          if (!checkToolRateLimit(userId)) {
            return { error: "Extraction rate limit reached (3 per hour). Try again later." };
          }

          // Battery count limit check
          const currentCount = await getUserBatteryCount(env.DB, userId);
          if (currentCount >= MAX_USER_BATTERIES) {
            return {
              error: `Battery limit reached (${currentCount}/${MAX_USER_BATTERIES}). Delete some batteries before uploading more.`,
            };
          }

          // Both identifiers resolve through the caller's own upload row; a model-supplied key is never
          // fetched as given (#2182).
          const upload = await resolveOwnedUpload(env.DB, userId, input);
          if (!upload) {
            return { error: "Upload not found or access denied." };
          }
          const resolvedR2Key = upload.r2_key;
          const resolvedFilename = upload.filename;

          // Fetch PDF from R2
          const r2Object = await env.PROJECT_DOCS.get(resolvedR2Key);
          if (!r2Object) {
            return { error: "PDF file not found in storage. It may have been deleted." };
          }

          const pdfBuffer = await r2Object.arrayBuffer();
          if (pdfBuffer.byteLength === 0) {
            return { error: "PDF file is empty." };
          }

          // Content guard: detect HTML responses (e.g., error pages stored accidentally)
          const firstBytes = new Uint8Array(pdfBuffer.slice(0, 20));
          const header = new TextDecoder().decode(firstBytes);
          if (header.startsWith("<!") || header.toLowerCase().startsWith("<html")) {
            return { error: "File content is HTML, not a valid PDF." };
          }

          // Encryption guard: detect password-protected PDFs before sending to AI
          const encryption = detectPdfEncryption(pdfBuffer);
          if (encryption.encrypted) {
            return {
              error: "This PDF appears to be password-protected or encrypted. Please remove the password protection and re-upload the document.",
            };
          }

          // Create extraction record
          const extractionId = await createUserExtraction(env.DB, {
            userId,
            filename: resolvedFilename,
            r2Key: resolvedR2Key,
          });

          await updateUserExtractionStatus(env.DB, extractionId, {
            status: "extracting",
          });

          // Run AI extraction
          const apiKey = env.ANTHROPIC_API_KEY;
          const extraction = await extractBatterySpecs(apiKey, pdfBuffer, {
            manufacturer_name: input.manufacturerHint ?? "Unknown",
            chemistry_hint: input.chemistryHint,
          });

          if (!extraction.success) {
            await updateUserExtractionStatus(env.DB, extractionId, {
              status: "error",
            });
            // The engine already logged the code; its `error` is eBatt's sentence.
            return { error: failureSentence(extraction.code) };
          }

          // Save extraction result (status: 'review')
          await updateUserExtractionStatus(env.DB, extractionId, {
            status: "review",
            extractedData: JSON.stringify(extraction.data),
          });

          return {
            extractionId,
            manufacturer: extraction.data.manufacturer,
            batteries: extraction.data.batteries,
            dischargeRates: extraction.data.dischargeRates,
            confidence: extraction.data.confidence,
            warnings: extraction.data.warnings ?? [],
            message: `Extracted ${extraction.data.batteries.length} battery model(s). Review the data and click "Confirm & Save" to add them to your battery collection, or "Discard" to reject.`,
          };
        } catch (err) {
          return { error: noteDataToolFailure("extractUserBatteryData", err) };
        }
      },
    }),

    listUserBatteries: tool({
      description:
        "List the user's uploaded batteries. Returns a summary of all batteries the user has added from PDF datasheets.",
      inputSchema: z.object({}),
      execute: async (): Promise<
        | { batteries: UserBatterySummary[]; total: number; message: string }
        | { error: string }
      > => {
        try {
          const batteries = await getUserBatteries(env.DB, userId);
          const summaries = batteries.map(toSummary);
          return {
            batteries: summaries,
            total: summaries.length,
            message:
              summaries.length === 0
                ? "You haven't uploaded any batteries yet. Upload a PDF datasheet to get started."
                : `You have ${summaries.length} uploaded battery model(s).`,
          };
        } catch (err) {
          return { error: noteDataToolFailure("listUserBatteries", err) };
        }
      },
    }),
  };
}
