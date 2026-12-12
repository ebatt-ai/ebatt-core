/**
 * EBATT-221 Sprint 5 / EBATT-268 Sprint 1 — POST /api/v1/ai/threads/[id]/export-pdf
 * (§3.5, FR-chat-1..5).
 *
 * Prepare endpoint: assembles the CHAT_TRANSCRIPT render input and returns it as
 * JSON. The browser renders ChatTranscriptPDF and uploads it via /doc-register/save
 * (the proven EBATT-257/266 client flow). The server no longer renders the PDF —
 * @react-pdf/renderer's renderToBuffer cannot run on the Cloudflare Workers runtime
 * and 500s for any real payload (drawings-500 class, #304/#321).
 *
 * Flow:
 *   1. Session auth (anon has no thread; cross-user/cross-tenant collapse to 404).
 *   2. SELECT the thread scoped by (id, tenantId, userId) → 404 on miss.
 *   3. SELECT project_contexts (PDF header) + the exporting user's display name.
 *   4. SELECT all ai_messages ORDER BY turn_index ASC.
 *   5. extractDecisions(apiKey, transcript) — sibling helper (plan F1b); degrades
 *      to [] on any failure or a missing API key so export never blocks on AI.
 *   6. Return apiSuccess({ input }) — the assembled ChatTranscriptPDF render input.
 */
import { NextRequest } from 'next/server';
import { apiError, apiSuccess } from '@/lib/api/response';
import { authenticateRequest } from '@/lib/api/auth-middleware';
import { extractDecisions, extractTextFromContent } from '@/lib/ai/chat-store';
import type { AiThreadRow, AiMessageRow } from '@/lib/ai/chat-store';
import { resolveUserDisplayName, type UserDisplayNameRow } from '@/lib/auth/display-name';
import type { D1Database, R2Bucket } from '@/lib/cloudflare-types';

export const dynamic = 'force-dynamic';

interface RouteEnv {
  DB: D1Database;
  PROJECT_DOCS: R2Bucket;
  ANTHROPIC_API_KEY?: string;
}

function readEnv(): RouteEnv | undefined {
  return (globalThis as unknown as Record<symbol, { env: RouteEnv }>)[
    Symbol.for('__cloudflare-context__')
  ]?.env;
}

/** role: text transcript for the decisions-extraction prompt. */
function buildTranscript(messages: AiMessageRow[]): string {
  return messages
    .map((m) => {
      let body: string;
      try {
        body = extractTextFromContent(JSON.parse(m.content_json));
      } catch {
        body = m.content_json;
      }
      return `${m.role}: ${body}`;
    })
    .join('\n');
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const env = readEnv();
  if (!env?.DB || !env?.PROJECT_DOCS) {
    return apiError('internal_error', 'Service temporarily unavailable', { status: 503 });
  }

  const auth = await authenticateRequest(request, env);
  if (!auth.success) {
    return apiError('authentication_error', auth.error, { status: auth.status });
  }

  const { id } = await params;
  const { tenantId, userId } = auth.context;

  try {
    // Ownership/existence scoped to caller's tenant + user → one 404 for
    // cross-user, cross-tenant, and genuinely-absent threads (§8.2, no leak).
    const thread = await env.DB.prepare(
      `SELECT * FROM ai_threads WHERE id = ? AND tenant_id = ? AND user_id = ?`,
    )
      .bind(id, tenantId, userId)
      .first<AiThreadRow>();
    if (!thread) {
      return apiError('validation_error', 'Thread not found', { status: 404 });
    }

    const project = await env.DB.prepare(
      `SELECT id, name, project_code, stage FROM project_contexts WHERE id = ? AND tenant_id = ?`,
    )
      .bind(thread.project_context_id, tenantId)
      .first<{ id: string; name: string; project_code: string; stage: number }>();
    if (!project) {
      return apiError('validation_error', 'Project not found', { status: 404 });
    }

    const user = await env.DB.prepare(
      `SELECT email, first_name, last_name FROM users WHERE id = ? AND tenant_id = ?`,
    )
      .bind(userId, tenantId)
      .first<UserDisplayNameRow>();

    const { results } = await env.DB.prepare(
      `SELECT * FROM ai_messages WHERE thread_id = ? ORDER BY turn_index ASC`,
    )
      .bind(id)
      .all<AiMessageRow>();
    const messages = results ?? [];

    // §3.5 decisions extraction — degrade to [] on any failure (export must not
    // block on the AI step) or when no API key is configured.
    let decisions: string[] = [];
    if (env.ANTHROPIC_API_KEY && messages.length > 0) {
      try {
        decisions = await extractDecisions(env.ANTHROPIC_API_KEY, buildTranscript(messages));
      } catch (err) {
        console.error(
          JSON.stringify({
            event: 'chat_transcript_decisions_extraction_failed',
            threadId: id,
            error: err instanceof Error ? err.message : String(err),
          }),
        );
      }
    }

    const generatedAt = Math.floor(Date.now() / 1000);

    // Assembled render input — the browser renders ChatTranscriptPDF from this and
    // uploads via /doc-register/save (no server-side render; see file header).
    const input = {
      thread,
      messages,
      project: { name: project.name, code: project.project_code, stage: project.stage },
      decisionsExtracted: decisions,
      userName: resolveUserDisplayName(user),
      generatedAt,
    };

    return apiSuccess({ input }, { standard: 'EBATT-221' });
  } catch (err) {
    console.error(
      JSON.stringify({
        event: 'chat_transcript_export_error',
        threadId: id,
        error: err instanceof Error ? err.message : String(err),
      }),
    );
    return apiError('internal_error', 'Failed to export chat transcript', { status: 500 });
  }
}
