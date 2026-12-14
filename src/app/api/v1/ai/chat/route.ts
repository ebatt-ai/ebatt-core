/**
 * POST /api/v1/ai/chat
 * Auth-gated streaming chat endpoint using Vercel AI SDK + Anthropic.
 * Session auth required from day one — never expose an unprotected LLM endpoint.
 *
 * Sprint 2: Added 6 battery engineering tools + Zod message validation.
 * Sprint 4: UIMessage stream format for useChat + backward-compatible CoreMessage format.
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { streamText, stepCountIs, convertToModelMessages, tool } from "ai";
import type { UIMessage, ModelMessage, TextStreamPart, ToolSet } from "ai";
import type { D1Database } from "@/lib/cloudflare-types";
import { authenticateRequestAllowAnon } from "@/lib/api/auth-middleware";
import { apiError } from "@/lib/api/response";
import { checkRollingWindow, recordHit } from "@/lib/rate-limit/rolling-window";
import { extractFingerprintInputs, computeFingerprint } from "@/lib/auth/fingerprint";
import { createProvider, getAIEnv } from "@/lib/ai/provider";
import { selectModel } from "@/lib/ai/model-router";
import { buildAnthropicOptions, buildCachedSystemBlocks } from "@/lib/ai/provider-options";
import { buildProjectContextAwarePrompt } from "@/lib/ai/system-prompts";
import { assistantBasePrompt } from "@/lib/ai/persona";
import { buildUnregisteredToolNote, type ChatToolLane } from "@/lib/ai/unregistered-tool-note";
import { chatStreamErrorText } from "@/lib/ai/chat-stream-error";
import { beginStartedReply, releaseStartedReply, releaseOnStreamError, type StartedReply } from "@/lib/ai/started-reply";
import { UNAVAILABLE_TOOL_STUB, unavailableToolStub, repairToUnavailableStub } from "@/lib/ai/unregistered-tool-repair";
import { repeatsStoredTail } from "@/lib/ai/unanswered-turn";
import { createAllTools } from "@/lib/ai/tools";
import { anonToolActor, toolActorFromAuth } from "@/lib/ai/tools/tool-actor";
import { filterToolsForSite, siteToolAccessOrClosed } from "@/lib/ai/tool-manifest";
import { formatChatContextForPrompt } from "@/lib/ai/project-context";
import { recordQuantities } from "@/lib/ai/reply-check";
import { buildProjectRecord } from "@/lib/ai/project-record";
import { createReplyCheckTransform, replyCheckHistory } from "@/lib/ai/reply-check/transform";
import { createRefusalTransform } from "@/lib/ai/refusal";
import {
  getOrCreateActiveThread,
  appendTurn,
  loadActiveThreadForUser,
  getThreadCapStatus,
  maybeCompactThread,
  type AiThreadRow,
  type AiMessageRow,
} from "@/lib/ai/chat-store";
import { getProjectContext } from "@/lib/project-context/queries";
import { createQuoteTools } from "@/lib/ai/tools/quote-tools";
import { createQuoteStatusTools } from "@/lib/ai/tools/quote-status-tools";
import { createComparisonTools } from "@/lib/ai/tools/comparison-tools";
import { createVendorMatchTools } from "@/lib/ai/tools/vendor-match-tools";
import { wrapToolsWithPerTurnCache } from "@/lib/ai/per-turn-tool-cache";
import { createUserBatteryTools } from "@/lib/ai/tools/user-battery-tools";
import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import { createWorkflowResumeTools } from "@/lib/ai/tools/workflow-resume-tools";
import { createPackageTools } from "@/lib/ai/tools/package-tools";
import { createDesignTools } from "@/lib/ai/tools/design-tools";
import { withProjectHeldInputs, loadProjectRecord } from "@/lib/ai/tools/project-held-inputs";
import { createDeliverableTools } from "@/lib/ai/tools/deliverable-tools";
import { createSaveDeliverableTool } from "@/lib/ai/tools/save-deliverable-tool";
import { buildAuthRequiredResult, PROJECT_NOT_FOUND_MESSAGE } from "@/lib/ai/tools/auth-required";
import { gateChatLanes } from "@/lib/ai/chat-lane-gate";
import { pruneMessages, pruneModelMessages } from "@/lib/ai/context-pruner";
import { sanitizeToolMessages } from "@/lib/ai/sanitize-tool-messages";
import { BUILD_VERSION } from "@/lib/build-version";
import type { AssistantMessageMetadata } from "@/lib/ai/assistant-message-metadata";
import { computeSummary, parseSseChunk } from "@/lib/ai/stream-metrics";
import type { ChunkMetric } from "@/lib/ai/stream-metrics";
import { collectTurnParts, persistAssistantTurn } from "@/lib/ai/chat-turn-parts";
import { scheduleBackground } from "@/lib/schedule-background";

export const dynamic = "force-dynamic";

/** Rate limit: per-user, in-memory (resets on worker restart). */
const rateLimitMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 10;
const RATE_WINDOW_MS = 60_000;

/**
 * EBATT-477 Sprint 5: separator joining the volatile system-prompt fragments.
 * Byte-identical to the framing the pre-Sprint-5 prepend/append chain used, so
 * the reorder changes fragment ORDER only — never fragment text.
 */
const SYSTEM_PART_SEPARATOR = "\n\n---\n\n";

/** EBATT-216 Sprint 2: anon-chat double-key rolling window (30 req / 5 min). */
const ANON_MAX = 30;
const ANON_WINDOW_MS = 5 * 60 * 1000;

function checkRateLimit(userId: string): boolean {
  const now = Date.now();
  const entry = rateLimitMap.get(userId);
  if (!entry || now > entry.resetAt) {
    rateLimitMap.set(userId, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  entry.count++;
  return entry.count <= RATE_LIMIT;
}

/** Zod schema for CoreMessage format (backward compat with curl/direct API). */
const coreMessageSchema = z.object({
  role: z.enum(["user", "assistant", "system"]),
  content: z.string().min(1),
});

const coreMessagesSchema = z.array(coreMessageSchema).min(1);

/** Zod schema for UIMessage format (from useChat/@ai-sdk/react). */
const uiMessageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant", "system"]),
  parts: z.array(z.object({ type: z.string() }).passthrough()).min(1),
});

const uiMessagesSchema = z.array(uiMessageSchema).min(1);

/** Detect whether messages are UIMessage format (have parts array). */
function isUIMessageFormat(messages: unknown[]): boolean {
  return Array.isArray(messages) && messages.length > 0 &&
    typeof messages[0] === "object" && messages[0] !== null &&
    "parts" in messages[0] && Array.isArray((messages[0] as Record<string, unknown>).parts);
}

/**
 * Append a turn, retrying once on the `idx_ai_messages_thread_turn` UNIQUE race
 * (fallback F3): a concurrent same-thread append can take our turn_index slot —
 * re-read total_turns and retry once before giving up.
 */
async function appendTurnWithRetry(
  db: D1Database,
  thread: AiThreadRow,
  message: ModelMessage,
  options: {
    role?: AiMessageRow["role"]; toolCallsJson?: string; toolResultsJson?: string;
    modelId?: string;
    /** EBATT-481 §2.4: pre-minted PRIMARY KEY. Safe across the retry below —
     *  `appendTurn` batches its INSERT with the ai_threads UPDATE, so a throwing
     *  attempt lands neither statement and no row holds this id. */
    id?: string;
  },
): Promise<AiMessageRow> {
  try {
    return await appendTurn(db, thread, message, options);
  } catch (err) {
    const fresh = await db.prepare(`SELECT total_turns FROM ai_threads WHERE id = ?`)
      .bind(thread.id).first<{ total_turns: number }>();
    if (!fresh) throw err;
    return appendTurn(db, { ...thread, total_turns: fresh.total_turns }, message, options);
  }
}

export async function POST(request: NextRequest): Promise<Response> {
  const requestId = crypto.randomUUID().slice(0, 16);
  let startedReply: StartedReply | null = null;

  try {
    // 1. Get env bindings
    const aiEnv = getAIEnv();
    if (!aiEnv) {
      return apiError("internal_error", "AI service not configured", {
        status: 503,
        requestId,
      });
    }

    // 2. Authenticate (anon-allowed; EBATT-216 Sprint 2).
    const auth = await authenticateRequestAllowAnon(request, aiEnv);
    if (!auth.success) {
      return apiError("authentication_error", auth.error, {
        status: auth.status,
        requestId,
      });
    }
    const isAnon = auth.anon;

    // 3. Rate limit — authenticated: per-user window; anon: double-key
    //    (IP + fingerprint) rolling window of 30 req / 5 min.
    if (isAnon) {
      const fpInputs = extractFingerprintInputs(request);
      const ip = fpInputs.ip ?? "unknown";
      const fp = await computeFingerprint(fpInputs);
      const ipCheck = checkRollingWindow("chat_ip", ip, ANON_MAX, ANON_WINDOW_MS);
      const fpCheck = checkRollingWindow("chat_fp", fp, ANON_MAX, ANON_WINDOW_MS);
      if (!ipCheck.allowed || !fpCheck.allowed) {
        const retryAfter = Math.max(ipCheck.retryAfterSec, fpCheck.retryAfterSec);
        const res = apiError(
          "rate_limit_exceeded",
          "Too many requests. Slow down or sign up to continue.",
          { status: 429, requestId },
        );
        res.headers.set("Retry-After", String(retryAfter));
        return res;
      }
      recordHit("chat_ip", ip);
      recordHit("chat_fp", fp);
    } else if (!checkRateLimit(auth.context.userId)) {
      return apiError("rate_limit_exceeded", "Too many requests. Try again in a minute.", {
        status: 429,
        requestId,
      });
    }

    // 4. Parse and validate request body
    const body = await request.json().catch(() => null);
    if (!body || !body.messages) {
      return apiError("validation_error", "Request body must include a 'messages' array", {
        requestId,
      });
    }

    // 5. Detect message format and convert to ModelMessage[]
    let modelMessages;
    // EBATT-3361: the reply check reads the unpruned conversational history; `modelMessages`
    // stays the pruned prompt the provider receives.
    let replyCheckMessages;
    const rawMessages = body.messages as unknown[];

    if (isUIMessageFormat(rawMessages)) {
      // UIMessage format from useChat/@ai-sdk/react
      const parsed = uiMessagesSchema.safeParse(rawMessages);
      if (!parsed.success) {
        return apiError("validation_error", "Invalid UIMessage format: each message must have id, role, and non-empty parts array", {
          requestId,
        });
      }
      // SDK option drops parts whose tool-call has not reached a terminal state, preventing
      // orphan tool-call ModelMessages when streaming is interrupted (Stop button, mid-stream).
      const converted = await convertToModelMessages(parsed.data as UIMessage[], {
        ignoreIncompleteToolCalls: true,
      });
      modelMessages = sanitizeToolMessages(pruneModelMessages(converted));
      replyCheckMessages = converted;
    } else {
      // CoreMessage format (curl, direct API calls)
      const parsed = coreMessagesSchema.safeParse(rawMessages);
      if (!parsed.success) {
        return apiError("validation_error", "Invalid messages format: each message must have role (user|assistant|system) and non-empty content string", {
          requestId,
        });
      }
      // Prune conversation history (sliding window) — CoreMessage only
      modelMessages = pruneMessages(parsed.data);
      replyCheckMessages = parsed.data;
    }

    // 5a. EBATT-222 Sprint 1 (FR-wiz-1/2): optional intent deep-link transport.
    // The client derives `intentSystemAddendum` from the starter-prompt registry
    // and may pass an `autoInvokeTool` hint. Both are read only for authenticated
    // callers — anonymous chat carries no addendum (§2.1, EBATT-216 boundary).
    // Injection into the system prompt is first-turn-only; see §6c below.
    const intentSystemAddendum =
      !isAnon && typeof body.intentSystemAddendum === "string" && body.intentSystemAddendum.length > 0
        ? body.intentSystemAddendum
        : undefined;
    const autoInvokeTool =
      !isAnon && typeof body.autoInvokeTool === "string" && body.autoInvokeTool.length > 0
        ? body.autoInvokeTool
        : undefined;

    // 5b. EBATT-208: Load ProjectContext preamble if projectId supplied.
    // Anon callers have no user-scoped project context: skip entirely.
    const projectId = !isAnon && typeof body.projectId === "string" ? body.projectId : undefined;
    // EBATT-552 (PRD D1): project_contexts is the only project id. A `workflowId` in the
    // body is ignored: it opens no tool tier, adds no prompt text and keys no row.

    // EBATT-518 (PRD decision 7): REFUSE an id the caller does not own; never skip
    // it. A skipped id still opened the tool tiers below, was closed over by
    // createQuoteTools/createPackageTools/createDesignTools, and keyed the
    // ai_threads row written in §6b. One 404 for "not found" and "not yours"
    // (AC#2); `lane` is logged, never returned. OUTSIDE any try on purpose: a gate
    // that throws reaches the outer catch as a 500. After the rate limit on
    // purpose: refused requests count against it.
    if (!isAnon) {
      const gate = await gateChatLanes(aiEnv.DB, auth.context.tenantId, auth.context.userId, { projectId });
      if (gate.refused) {
        console.warn(JSON.stringify({ event: "chat_lane_refused", requestId, lane: gate.lane }));
        return apiError("validation_error", PROJECT_NOT_FOUND_MESSAGE, { status: 404, requestId });
      }
    }

    let pcPreamble = "";
    let replyCheckRecord: ReturnType<typeof recordQuantities> | null = null;
    if (projectId && !isAnon) {
      try {
        const pc = await getProjectContext(aiEnv.DB, projectId, auth.context.userId);
        // Ownership is settled above; null here means deleted in between. Optional text.
        if (pc) { pcPreamble = buildProjectContextAwarePrompt(pc); replyCheckRecord = recordQuantities(buildProjectRecord(pc)); }
      } catch (pcErr) {
        console.error(JSON.stringify({
          event: "project_context_load_error",
          requestId,
          projectId,
          error: pcErr instanceof Error ? pcErr.message : String(pcErr),
        }));
      }
    }

    // EBATT-477 Sprint 5: the system prompt is a CACHE-PARTITIONED pair. The static
    // base carries the Anthropic cache breakpoint; every per-request fragment goes in
    // the volatile tail. Do NOT put per-request text into the static base — that
    // silently reverts the cache regression with no test failure.
    const volatileParts: string[] = [];

    // EBATT-208: the PC preamble is per-request, so it belongs in the volatile tail.
    if (pcPreamble) {
      volatileParts.push(pcPreamble);
    }

    // 6b. EBATT-221 Sprint 2 (FR-mem-1/3/4/5/8): authenticated chat persistence.
    // Gated on projectId (= project_context_id, NOT workflowId) AND !isAnon —
    // anonymous chat writes zero rows (§2.9). Thread setup never blocks the
    // stream: any failure here logs and falls back to a non-persisted turn.
    let persistThread: AiThreadRow | null = null;
    let threadCapWarning = false;
    if (projectId && !isAnon) {
      try {
        const thread = await getOrCreateActiveThread(
          aiEnv.DB, auth.context.tenantId, auth.context.userId, projectId,
        );

        // Cap gate (§2.6): 402 before streaming once past the hard cap + grace.
        const cap = await getThreadCapStatus(aiEnv.DB, auth.context.userId, thread);
        threadCapWarning = cap.warning;
        if (cap.exceeded) {
          return apiError(
            "validation_error",
            "Free-tier conversation limit reached. Upgrade to Pro to continue.",
            {
              status: 402,
              requestId,
              details: { code: "thread_cap_exceeded", upgradeUrl: "/credits" },
            },
          );
        }

        // FR-mem-5: inject saved memory (latest checkpoint + recent raw turns).
        const memory = await loadActiveThreadForUser(
          aiEnv.DB, auth.context.tenantId, auth.context.userId, projectId,
        );
        const lastUserMsg = modelMessages[modelMessages.length - 1];
        // EBATT-789 (A3): Retry on an unanswered turn resends the stored user row. Store it once,
        // and do not recall it into the prompt as well as sending it.
        const isRetry = Boolean(lastUserMsg) && repeatsStoredTail(memory.messages, lastUserMsg);
        const chatContext = formatChatContextForPrompt({
          checkpoint: memory.checkpoint,
          recentTurns: isRetry ? memory.messages.slice(0, -1) : memory.messages,
        });
        if (chatContext) volatileParts.push(chatContext);

        // Persist the user's turn pre-stream (§2.5). Bump the in-memory
        // total_turns so onFinish's assistant turn gets the next index.
        if (lastUserMsg && lastUserMsg.role === "user" && !isRetry) {
          const userRow = await appendTurnWithRetry(aiEnv.DB, thread, lastUserMsg, { role: "user" });
          persistThread = { ...thread, total_turns: userRow.turn_index };
        } else {
          persistThread = thread;
        }
        startedReply = await beginStartedReply(aiEnv.DB, thread.id, requestId);
      } catch (persistErr) {
        // Definition of Failure guard: never regress the chat for persistence.
        console.error(JSON.stringify({
          event: "chat_thread_persist_setup_error",
          requestId,
          projectId,
          error: persistErr instanceof Error ? persistErr.message : String(persistErr),
        }));
        persistThread = null;
      }
    }

    // EBATT-481 §2.2: mint the assistant row's PRIMARY KEY *before* the stream so
    // the same value can be handed to the client and to `appendTurn`. Minted only
    // when a thread exists — an anonymous or project-less turn writes no row, so
    // emitting an id for it would offer the user a thumb that 404s. Must stay
    // AFTER the block above, which is where `persistThread` takes its final value.
    const assistantMessageId = persistThread ? crypto.randomUUID() : null;

    // 6c. EBATT-222 Sprint 1+2 (FR-wiz-2, §2.2/§2.3): inject the intent starter
    // addendum into the assembled system prompt for the FIRST turn only.
    //
    // "First turn" = the deep-link landing, before any model reply exists. Two
    // client shapes reach here on that turn:
    //   - Sprint-2 (as-built): the opener is PRESENTATIONAL — it never enters the
    //     useChat messages array — so the only POST is the user's first reply and
    //     the body is `messages: [{ role: "user", ... }]` (no assistant message).
    //   - Sprint-1 legacy shape: a lone synthetic assistant opener, or empty.
    // Both are "no assistant turn has happened yet". On any subsequent turn (a
    // real assistant reply already exists, e.g. [assistant, user] or
    // [user, assistant, user]) the addendum is dropped to preserve continuity
    // (FR-wiz-3); the client also stops sending it after the first user turn.
    //
    // The `autoInvokeTool` value is a system-prompt hint, not a hard force — the
    // Vercel AI SDK has no force-tool knob (§11.1). Appended last so it is the
    // most recent instruction the model sees.
    const hasAssistantTurn = modelMessages.some((m) => m.role === "assistant");
    const isLoneAssistantOpener =
      modelMessages.length === 1 && modelMessages[0].role === "assistant";
    const isFirstTurn = !hasAssistantTurn || isLoneAssistantOpener;
    if (intentSystemAddendum && isFirstTurn) {
      const addendum = autoInvokeTool
        ? `${intentSystemAddendum}\n\nAs your first action this turn, invoke the \`${autoInvokeTool}\` tool before replying in prose.`
        : intentSystemAddendum;
      volatileParts.push(addendum);
    }

    // 7. Create tools and stream response
    // One gate (EBATT-497 §4.3), keyed off what its tools need:
    //   - `hasProject` — tools that operate on a project (documents, cost, design,
    //     packages, deliverables). Keyed off `projectId`.
    // The legacy workflow tier is registered by no chat lane (PRD D1, EBATT-552).
    // Gating the project tier is what bounds prompt size + TTFT (below).
    // Anon callers (EBATT-216 Sprint 2) get the stateless reference tool subset only —
    // no save-deliverable, no quote/comparison/user-battery/workflow/package tools.
    const provider = createProvider(aiEnv.ANTHROPIC_API_KEY);
    // EBATT-497 (#961): the gate that actually holds in production. `projectId` is
    // already !isAnon-narrowed above, so this can never be true for an anonymous
    // caller. The production chat transport
    // (useBatteryAssistantState.prepareSendMessagesRequest) sends projectId and
    // never workflowId, which is why the old single workflowId gate left the whole
    // project tier unregistered in every real project-scoped chat while the system
    // prompt still advertised it.
    const hasProject = Boolean(projectId);
    // EBATT-683 Sprint 2: the site's owner-org capabilities decide which manifest tools register.
    const siteAccess = await siteToolAccessOrClosed(aiEnv.DB, auth.context.tenantId, requestId);
    const assembledTools = filterToolsForSite(isAnon
      ? {
          // EBATT-497 §4.1: `includeProject: false` is LOAD-BEARING. The flag
          // defaults to TRUE, so omitting it would hand anonymous callers the
          // whole 17-tool project tier (documents, cost, expert advice). This
          // preserves today's anon surface exactly and is permanent.
          ...createAllTools(aiEnv, anonToolActor(auth.context.tenantId), { includeProject: false }),
          // EBATT-277 (#241): anon callers have no resume tool, yet the base
          // prompt still tells the model to call checkActiveWorkflow. Register
          // a stub that returns a structured authRequired signal so the route
          // does not produce a confused reply with no sign-in guidance.
          checkActiveWorkflow: tool({
            description:
              "Check if the user has an active project workflow to resume. The user is not signed in, so this returns an authentication-required signal.",
            inputSchema: z.object({}),
            execute: async () => buildAuthRequiredResult("resume your project"),
          }),
        }
      : {
          // EBATT-497 Sprint 2 (#961): the two tiers are driven by their own
          // gates. `includeProject: hasProject` is the headline fix — before it,
          // the 17-tool project tier only loaded when a workflowId was present,
          // which no production request ever carries.
          ...createAllTools(aiEnv, toolActorFromAuth(auth.context), { includeProject: hasProject }),
          ...createSaveDeliverableTool(aiEnv, toolActorFromAuth(auth.context)),
          ...createQuoteTools(aiEnv, toolActorFromAuth(auth.context), projectId ?? null),
          ...createQuoteStatusTools(aiEnv, auth.context.userId),
          ...createComparisonTools(aiEnv, auth.context.userId),
          ...wrapToolsWithPerTurnCache(createVendorMatchTools(aiEnv), [
            "searchLocalVendorProducts",
            "getInstallerAvailability",
          ]),
          ...createUserBatteryTools(aiEnv, auth.context.userId),
          ...createRecommendationTools(aiEnv, toolActorFromAuth(auth.context), { projectId: projectId ?? null }),
          // EBATT-497 §4.3(c): project-scoped route-level factories. These need a
          // project, not a workflow, so they ride the `hasProject` gate.
          // checkActiveWorkflow (from createWorkflowResumeTools) is here rather
          // than below because it DISCOVERS a workflow — gating it on already
          // having one is circular; the anon lane stubs it (EBATT-277 / #241).
          //
          // This supersedes the EBATT-258 patch, whose reason is preserved here:
          // that change cherry-picked `applyExtractedLoads` out of the workflowId
          // hole so the Apply/Reject card (PatchConfirmationCard) could surface
          // for the projectId-only production transport (F15 / #309). Registering
          // all of createDesignTools on the project gate covers that case and the
          // other six design tools with it, so the single-key spread is gone.
          ...(hasProject
            ? {
                ...createWorkflowResumeTools(aiEnv, auth.context.userId),
                ...createPackageTools(aiEnv, toolActorFromAuth(auth.context), projectId ?? null),
                ...createDesignTools(aiEnv, toolActorFromAuth(auth.context), projectId ?? null),
                ...createDeliverableTools(aiEnv, auth.context.userId),
              }
            : {}),
        }, siteAccess);
    // EBATT-542 (#1137): in a project chat, tools take the values the project holds
    // from its saved record, read afresh per call. `projectId` is ownership-gated
    // above (EBATT-518) and never set for anonymous callers (:274).
    // Bound outside the closure: the `isAnon` narrowing of `auth` does not reach into it.
    const heldOwnerId = isAnon ? undefined : auth.context.userId;
    const tools = projectId && heldOwnerId
      ? withProjectHeldInputs(assembledTools, () => loadProjectRecord(aiEnv.DB, projectId, heldOwnerId))
      : assembledTools;

    // #2300: the static base names tools this lane may not register. Name them in the
    // volatile tail (never the cached base) so the model answers in prose instead of calling
    // a missing tool. unshift, not push: the intent addendum must stay last (EBATT-222).
    const basePrompt = assistantBasePrompt(auth.tenant);
    const lane: ChatToolLane = isAnon ? "anon" : hasProject ? "project" : "signedIn";
    const toolNote = buildUnregisteredToolNote(basePrompt, Object.keys(tools), lane);
    if (toolNote) volatileParts.unshift(toolNote);

    // #2300 attempt 4: the note alone did not stop production calls to a missing tool, so a
    // lane that is missing advertised tools also registers one stub the AI SDK can repair onto
    // (experimental_repairToolCall below). Added after filterToolsForSite/withProjectHeldInputs
    // because it is not a manifest tool; the project lane never gets it (operator ruling C2).
    const chatTools = toolNote && lane !== "project"
      ? { ...tools, [UNAVAILABLE_TOOL_STUB]: unavailableToolStub(lane) }
      : tools;

    const requestStartMs = Date.now();
    const routing = selectModel(modelMessages);
    // Structured log line — every branch is the chat lane after OD-57.3, so this
    // records the turn mix (reason + signals) for future tuning. Stays at info
    // level so it lands in the standard Cloudflare Workers log feed.
    console.log(
      JSON.stringify({
        event: "ai_model_routed",
        requestId,
        model: routing.model,
        reason: routing.reason,
        lastUserChars: routing.signals.lastUserChars,
        userTurnCount: routing.signals.userTurnCount,
        hasToolHistory: routing.signals.hasToolHistory,
      }),
    );
    // EBATT-497 §4.5: the gate combination and the resulting map size, so a
    // regression in tool registration is visible in the log feed without a
    // repro. `toolCount` alone distinguishes every lane; `chat-route.test.ts`
    // pins the counts, which is why the name list is not logged on every turn.
    // §8.A RA-5 reads this line.
    console.log(
      JSON.stringify({
        event: "ai_tools_registered",
        requestId,
        isAnon,
        hasProject,
        toolCount: Object.keys(chatTools).length,
      }),
    );
    const result = streamText({
      model: provider(routing.model),
      // EBATT-477 Sprint 5: two system blocks, breakpoint on the static one.
      // A plain `system: string` becomes `{role,content}` with NO providerOptions
      // key at all (ai/dist/index.mjs:1276), so a string can never carry a cache
      // breakpoint — the array branch is load-bearing, not stylistic.
      // The base is a module-level constant: EBATT-477 Sprint 5 put the Anthropic cache
      // breakpoint on it (§7.3), so it is cacheable by construction.
      // EBATT-552: one static base prompt for every lane; the workflow phase segment is
      // no longer appended (EBATT-552 Sprint 6 deleted it).
      system: buildCachedSystemBlocks(basePrompt, volatileParts.join(SYSTEM_PART_SEPARATOR)),
      messages: modelMessages,
      // EBATT-949 Sprint 2: the refusal transform runs second, so it sees the
      // reply check's corrected text and its injected line is not itself checked.
      experimental_transform: [
        createReplyCheckTransform({
          model: provider(routing.model),
          record: replyCheckRecord,
          ...replyCheckHistory(replyCheckMessages),
          threadId: persistThread?.id ?? null,
          messageId: assistantMessageId,
          modelId: routing.model,
          requestId,
        }),
        createRefusalTransform({
          requestId,
          threadId: persistThread?.id ?? null,
          modelId: routing.model,
        }),
      ],
      tools: chatTools,
      // #2300 attempt 4: a call to a real manifest tool this lane lacks becomes the stub's
      // honest sign-in/project answer instead of a raw "unavailable tool" error card.
      experimental_repairToolCall: async ({ toolCall, error, tools: activeTools }) =>
        repairToUnavailableStub(toolCall, error, Object.keys(activeTools), siteAccess),
      maxOutputTokens: 16000,
      stopWhen: stepCountIs(10),
      // OD-57.1: adaptive thinking at medium effort with the server-side fallback
      // for the chat lane; the fast lane sends its own options. `undefined` is
      // returned only for an id outside the two assistant lanes.
      providerOptions: buildAnthropicOptions(routing.model),
      // BUG-FIX-149: AI SDK can leave tool-call.input undefined when invoking
      // a tool whose inputSchema is z.object({}). On step 2+, Anthropic then
      // rejects with `tool_use.input: Field required`. Run sanitizeToolMessages
      // on every step's messages to normalise input → {} and drop orphan pairs.
      prepareStep: async ({ messages }) => ({
        messages: sanitizeToolMessages(messages),
      }),
      // EBATT-792 (OD-2, amendment 1): only an error that ends the reply gives the unit back.
      onError: releaseOnStreamError(startedReply),
      // EBATT-221 (§2.5): persist the assistant turn + tool rows after the stream, then schedule
      // compaction. A persistence failure never propagates into the SSE stream.
      // EBATT-477 Sprint 3: unconditional so anonymous and no-project turns also emit the usage line.
      onFinish: async (event) => {
        // `inputTokenDetails.cacheReadTokens` is the real cache-read signal (the providerMetadata
        // field does not exist); read it, never hardcode 0. Logged before, and outside, the
        // persistence try/catch so a persistence failure cannot swallow it.
        const usage = event.totalUsage;
        console.log(JSON.stringify({
          event: "ai_chat_usage",
          requestId,
          model: routing.model,
          // OD-57 amendment 5: the model the provider actually answered with
          // (`event.response.modelId`), which can differ from the routed id under
          // the server-side fallback.
          responseModelId: event.response?.modelId ?? null,
          cacheReadTokens: usage?.inputTokenDetails?.cacheReadTokens ?? 0,
          cacheWriteTokens: usage?.inputTokenDetails?.cacheWriteTokens ?? 0,
          inputTokens: usage?.inputTokens ?? 0,
          outputTokens: usage?.outputTokens ?? 0,
        }));

        // EBATT-949 Sprint 2 / OD-57.4: a refusal is an error that ends the reply.
        // Release the pending unit before persistence, so a failed write cannot
        // leave it counted. `releaseStartedReply` is idempotent, and the normal
        // stored-reply release below is a no-op after this one. The refusal is
        // NOT persisted as an assistant turn (amendment 2), so return before the
        // persistence try; the user still sees REFUSAL_LINE in the stream.
        const refused = event.finishReason === "content-filter";
        if (refused) await releaseStartedReply(startedReply);

        const thread = persistThread;
        if (!thread) return;
        if (refused) return;
        try {
          await persistAssistantTurn(
            (t, message, options) => appendTurnWithRetry(aiEnv.DB, t, message, options),
            thread,
            // EBATT-536 (#1123): event.toolCalls/toolResults/text are the FINAL
            // step's only (ai@6.0.69); every step lives on event.steps.
            // Cast (F1): this route's concrete tool set is not assignable to
            // StepResult<ToolSet> (TS2345); only `content` is read.
            collectTurnParts(
              (event.steps ?? []) as Parameters<typeof collectTurnParts>[0],
              event.text,
            ),
            routing.model,
            assistantMessageId,
          );
          await releaseStartedReply(startedReply);
          // EBATT-221 (R1/F1): compaction is eventually consistent and never
          // blocks the stream; the next turn re-checks it. #1425: a throwing
          // waitUntil now logs one line instead of passing silently.
          scheduleBackground(
            maybeCompactThread(
              { DB: aiEnv.DB, ANTHROPIC_API_KEY: aiEnv.ANTHROPIC_API_KEY },
              thread.id,
            ),
            "chat_background_waituntil_failed",
          );
        } catch (finishErr) {
          console.error(JSON.stringify({
            event: "chat_thread_persist_finish_error",
            requestId,
            threadId: thread.id,
            error: finishErr instanceof Error ? finishErr.message : String(finishErr),
          }));
        }
      },
    });

    const response = result.toUIMessageStreamResponse({
      headers: {
        "X-Request-Id": requestId,
        "X-Build-Version": BUILD_VERSION,
        "Cache-Control": "no-store",
        "X-Accel-Buffering": "no",
        "Connection": "keep-alive",
        // EBATT-221 Sprint 2: surface thread id + free-tier cap warning so the
        // client (Sprint 4) can rehydrate + render the upgrade banner.
        ...(persistThread ? { "x-thread-id": persistThread.id } : {}),
        ...(threadCapWarning ? { "x-thread-cap-warning": "true" } : {}),
      },
      // EBATT-777 (A1): a failed stream says why, in eBatt's words, with the request id (#1125).
      onError: chatStreamErrorText(requestId),
      // Tool errors keep today's text: with onError set, the SDK would otherwise rewrite them in the
      // history sent back to the model (ai@6.0.333 index.d.ts:2304-2316).
      redactToolErrors: false,
      // EBATT-481 §2.5: emitted on BOTH `start` and `finish`. The value does not
      // depend on onFinish having run (the id is pre-minted), so this is not a
      // race — the pair exists only because which part `@ai-sdk/react@3.0.71`
      // merges onto `UIMessage.metadata` is unverified until the spec's §8.A
      // runtime probe (Sprint 6). The key is absent entirely when no row will be
      // written, so an anonymous turn carries no id.
      ...(assistantMessageId
        ? {
            messageMetadata: ({
              part,
            }: {
              part: TextStreamPart<ToolSet>;
            }): AssistantMessageMetadata | undefined =>
              part.type === "start" || part.type === "finish"
                ? { serverMessageId: assistantMessageId }
                : undefined,
          }
        : {}),
    });

    // EBATT-216 Sprint 2: attach Set-Cookie to the HTTP response headers (not
    // the SSE event frames) so the browser stores the anon session id.
    if (auth.anon && auth.anonCookieToSet) {
      response.headers.append("Set-Cookie", auth.anonCookieToSet);
    }

    // Instrument the response stream to measure chunk timing
    const originalBody = response.body;
    if (!originalBody) return response;

    const metrics: ChunkMetric[] = [];
    const decoder = new TextDecoder();
    const instrumentedStream = originalBody.pipeThrough(
      new TransformStream<Uint8Array, Uint8Array>({
        transform(chunk, controller) {
          const text = decoder.decode(chunk, { stream: true });
          const offsetMs = Date.now() - requestStartMs;
          // One metric per SSE frame, not per network chunk: a chunk can carry
          // several `data:` frames, and classifying the chunk as a whole hides
          // any tool call that shares a boundary with text.
          for (const frame of parseSseChunk(text)) {
            metrics.push({ offsetMs, chars: frame.chars, type: frame.type });
          }
          controller.enqueue(chunk);
        },
        flush() {
          // Log summary on stream completion. The arithmetic lives in
          // computeSummary() so there is exactly one implementation to drift.
          const summary = computeSummary(metrics);
          if (summary) {
            console.log(JSON.stringify({
              event: "stream_metrics",
              requestId,
              ...summary,
            }));
          }
        },
      }),
    );

    return new Response(instrumentedStream, {
      status: response.status,
      headers: response.headers,
    });
  } catch (error) {
    await releaseStartedReply(startedReply);
    console.error(JSON.stringify({
      event: "ai_chat_error",
      requestId,
      error: error instanceof Error ? error.message : String(error),
    }));
    return apiError("internal_error", "An unexpected error occurred", {
      requestId,
    });
  }
}
