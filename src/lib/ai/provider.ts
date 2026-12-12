/**
 * Anthropic provider factory for Vercel AI SDK.
 * Uses explicit env injection — CF Workers bindings are passed in,
 * not read from process.env, because streamText tool functions
 * don't inherit the Next.js request context.
 */
import { createAnthropic } from "@ai-sdk/anthropic";

/** CF Workers environment bindings relevant to AI features. */
export interface AIEnv {
  ANTHROPIC_API_KEY: string;
  DB: import("@/lib/cloudflare-types").D1Database;
  /** KV namespace for AI tool result caching (optional — performance optimization). */
  AI_CACHE?: import("./cache").KVNamespace;
  /** R2 bucket for manufacturer datasheet PDF storage (EBATT-038). */
  DATASHEET_STORAGE?: import("@/lib/cloudflare-types").R2Bucket;
  /** R2 bucket for project document storage (EBATT-052). */
  PROJECT_DOCS?: import("@/lib/cloudflare-types").R2Bucket;
  /** R2 bucket for hybrid simulation output storage (EBATT-107). */
  WORKFLOW_OUTPUTS?: import("@/lib/cloudflare-types").R2Bucket;
}

/** Assistant-chat lane: every Assistant chat turn (OD-57.1). */
export const DEFAULT_MODEL = "claude-opus-5-5";

/** Assistant-fast lane: thread summaries and decisions extraction only. */
export const FAST_MODEL = "claude-haiku-5-5";

/**
 * Assistant-utility lane: server-side structured extraction and single-shot tool
 * calls (risk, clarifying, project, recommendation, datasheet, project-documents).
 * Kept separate from the chat constant so a chat change cannot re-version every
 * stored `datasheet_extractions.extraction_model` provenance row.
 */
export const UTILITY_MODEL = "claude-sonnet-5";

/**
 * Interviewer lane: the AI interview chat and its message reader
 * (`src/lib/interviews/ai/read-message.ts`). Declared separately from
 * DEFAULT_MODEL because the interviewer's approved eval baseline is Sonnet 5 and
 * the Assistant's model must be able to move without it (W1-7, OD-56.8); the two
 * constants are not aliases.
 */
export const INTERVIEWER_MODEL = "claude-sonnet-5";

/**
 * Create an Anthropic provider instance with explicit API key.
 * Call this in the route handler where you have access to env bindings.
 */
export function createProvider(apiKey: string): ReturnType<typeof createAnthropic> {
  return createAnthropic({ apiKey });
}

/**
 * Extract AI-relevant env bindings from the CF Workers context.
 * Secrets: process.env (opennextjs-cloudflare bridges all bindings).
 * D1/R2: globalThis Symbol (standard CF Workers pattern).
 * Returns null if bindings are missing.
 */
export function getAIEnv(): AIEnv | null {
  const cfCtx = (globalThis as any)[Symbol.for("__cloudflare-context__")]?.env;
  const db = cfCtx?.DB;
  const apiKey =
    process.env.ANTHROPIC_API_KEY ?? cfCtx?.ANTHROPIC_API_KEY;

  if (!db || !apiKey) return null;

  const aiCache = cfCtx?.AI_CACHE ?? undefined;
  const datasheetStorage = cfCtx?.DATASHEET_STORAGE ?? undefined;
  const projectDocs = cfCtx?.PROJECT_DOCS ?? undefined;
  const workflowOutputs = cfCtx?.WORKFLOW_OUTPUTS ?? undefined;

  return { ANTHROPIC_API_KEY: apiKey, DB: db, AI_CACHE: aiCache, DATASHEET_STORAGE: datasheetStorage, PROJECT_DOCS: projectDocs, WORKFLOW_OUTPUTS: workflowOutputs };
}
