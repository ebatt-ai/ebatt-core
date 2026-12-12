/**
 * Model-conditional Anthropic provider options for the chat route (EBATT-477),
 * and the four model lanes (EBATT-928).
 *
 * Each lane declares its own options. The old Haiku 4.5 400-guard — return no
 * options for anything that is not DEFAULT_MODEL — is gone: Haiku 5.5 accepts
 * adaptive thinking, so the fast lane sends `thinking` and `effort` itself. An
 * `undefined` return now means only that the id belongs to neither assistant
 * routing lane (the chat lane or the fast lane).
 *
 * `MODEL_LANES` names each lane's model id and the lane-level options its calls
 * send, so a later switch can move exactly one lane. The assistant constants
 * keep their names; the interviewer reads its own `INTERVIEWER_MODEL`.
 */
import type { AnthropicProviderOptions } from "@ai-sdk/anthropic";
import type { streamText, SystemModelMessage } from "ai";
import {
  DEFAULT_MODEL,
  FAST_MODEL,
  INTERVIEWER_MODEL,
  UTILITY_MODEL,
} from "./provider";

/**
 * `ai`'s provider-agnostic provider options type (`Record<string, JSONObject>`),
 * derived from `streamText`'s own call signature.
 *
 * ai@6.0.333 imports `ProviderOptions` from `@ai-sdk/provider-utils` but does
 * not re-export it, and this module may not import `@ai-sdk/provider-utils`
 * directly: EBATT-722 A1 (respondent-view.test.ts) pins the chat-side import
 * graph to `@ai-sdk/anthropic` as its only `@ai-sdk/*` package. Deriving the
 * type keeps that guard intact while still typing the return value with the
 * SDK's options type.
 */
type ProviderOptions = NonNullable<
  Parameters<typeof streamText>[0]["providerOptions"]
>;

/**
 * Reasoning effort for the chat lane.
 *
 * `medium` is OD-57.1's decision (2026-12-10): every Assistant chat turn runs on
 * Opus 5.5 at medium with the server-side fallback. The old `low` setting was a
 * latency lever for Sonnet 5 (Amendment §A-1 measured 30–48 s turns at its `high`
 * default); Opus 5.5's wall-clock at `medium` is measured on the deployed worker
 * and recorded in the as-built, not gated here.
 *
 * The installed @ai-sdk/anthropic@3.0.143 accepts `low | medium | high | xhigh |
 * max` (dist/index.d.ts:302); `xhigh` is new since 3.0.45.
 */
export const CHAT_EFFORT = "medium" as const;

/**
 * Thinking mode for the chat lane.
 *
 * Sonnet 5 runs adaptive thinking when `thinking` is OMITTED (unlike Sonnet
 * 4.6), at default effort — that implicit behaviour is what produced the
 * measured 30–48 s turns (spec AMENDMENT §A-1). Being explicit here is the fix.
 *
 * Opus 5.5 rejects `thinking: { type: "disabled" }` at every effort, so the old
 * latency fallback of switching thinking off is no longer available on the chat
 * lane. Adaptive thinking stays on; wall-clock is measured on the deployed worker
 * and recorded in the as-built, not gated.
 *
 * Note there is deliberately no `budgetTokens` key anywhere in this module:
 * that key is a 400 on Sonnet 5 (spec §2.1 fact 1) and only belongs to the
 * `enabled` variant of the union.
 */
export const CHAT_THINKING = { type: "adaptive" } as const;

/** The four Anthropic model lanes this tree configures. */
export type ModelLane =
  | "assistant-chat"
  | "assistant-fast"
  | "assistant-utility"
  | "interviewer";

/** One lane's model id and its lane-level `anthropic` options. */
export interface ModelLaneDefinition {
  /** Declared in provider.ts, the tree's only model-id declarer. */
  readonly modelId: string;
  /**
   * The lane-level `anthropic` option object its calls send, or null when the lane
   * sends none: utility is owned by each call site (its structured-output mode).
   * Every assistant lane that has a model of its own declares its options here.
   */
  readonly options: AnthropicProviderOptions | null;
}

/**
 * The assistant-chat payload (OD-57.1): adaptive thinking at medium effort with
 * the server-side fallback. The provider adds the `server-side-fallback-2026-07-01`
 * beta header itself when `fallbacks: "default"` is present; no application code
 * sets that header.
 */
const CHAT_ANTHROPIC_OPTIONS = {
  thinking: CHAT_THINKING,
  effort: CHAT_EFFORT,
  fallbacks: "default",
} as const satisfies AnthropicProviderOptions;

/**
 * The assistant-fast payload (summaries, decisions extraction and, until
 * Sprint 3, short anonymous turns). Haiku 5.5 has no server-side fallback, so
 * this object carries thinking and effort only — never `fallbacks`.
 */
const FAST_ANTHROPIC_OPTIONS = {
  thinking: { type: "adaptive" },
  effort: "high",
} as const satisfies AnthropicProviderOptions;

/** The interviewer reader's payload (read-message.ts:130-135). */
const INTERVIEWER_ANTHROPIC_OPTIONS = {
  structuredOutputMode: "outputFormat",
  thinking: { type: "disabled" },
} as const satisfies AnthropicProviderOptions;

/**
 * One entry per lane. A later switch changes one lane's model id (provider.ts)
 * or this entry, and no other lane moves. Every value below is today's value.
 *
 * `assistant-utility` has no lane-level options because its call sites each pass
 * their own structured-output mode: the classification call in extraction-engine
 * keeps `jsonTool` with the #3338 repair, and its two extraction calls use
 * `outputFormat` with thinking disabled (EBATT-BUGFIX-3359); the four tool
 * modules: thinking disabled. `assistant-chat` declares adaptive thinking at
 * medium effort with `fallbacks: "default"`; `assistant-fast` declares adaptive
 * thinking at high effort and no `fallbacks` (Haiku 5.5 has no server-side
 * fallback).
 */
export const MODEL_LANES = {
  "assistant-chat": { modelId: DEFAULT_MODEL, options: CHAT_ANTHROPIC_OPTIONS },
  "assistant-fast": { modelId: FAST_MODEL, options: FAST_ANTHROPIC_OPTIONS },
  "assistant-utility": { modelId: UTILITY_MODEL, options: null },
  interviewer: { modelId: INTERVIEWER_MODEL, options: INTERVIEWER_ANTHROPIC_OPTIONS },
} satisfies Record<ModelLane, ModelLaneDefinition>;

/** The two lanes the Assistant router selects between. Their ids must differ. */
const ASSISTANT_ROUTING_LANES = ["assistant-chat", "assistant-fast"] as const;
type AssistantRoutingLane = (typeof ASSISTANT_ROUTING_LANES)[number];

/** The routing lane that owns `modelId`, or null when it is not a chat-lane id. */
function assistantLaneForModel(modelId: string): AssistantRoutingLane | null {
  for (const lane of ASSISTANT_ROUTING_LANES) {
    if (MODEL_LANES[lane].modelId === modelId) return lane;
  }
  return null;
}

/**
 * Build the `providerOptions` argument for `streamText` for a given model id.
 *
 * The return type is the SDK's provider-agnostic `ProviderOptions`, not
 * `{ anthropic: AnthropicProviderOptions }`: at @ai-sdk/anthropic@3.0.143 that
 * type carries `fallbacks[].thinking` / `output_config` as
 * `Record<string, unknown>`, which ai@6.0.333's `Record<string, JSONObject>`
 * rejects (TS2322, EBATT-745). `satisfies` below still checks every Anthropic
 * field against the provider's own type.
 *
 * The lookup is limited to the two assistant routing lanes; every other lane is
 * never resolved by id, so an unknown id is the only `undefined` case.
 *
 * @param modelId - the model id actually selected by the router for this turn.
 * @returns the lane's Anthropic provider options for the chat and fast lanes,
 *   and `undefined` for an id outside those two lanes, which leaves the
 *   provider defaults in place.
 */
export function buildAnthropicOptions(
  modelId: string,
): ProviderOptions | undefined {
  const lane = assistantLaneForModel(modelId);
  if (lane === null) return undefined;
  const options = MODEL_LANES[lane].options;
  if (options === null) return undefined;
  return { anthropic: options } satisfies ProviderOptions;
}

/**
 * The Anthropic prompt-cache breakpoint for the static chat prefix.
 *
 * It MUST ride on a system MESSAGE, never on the top-level `providerOptions`
 * returned by {@link buildAnthropicOptions}. At @ai-sdk/anthropic@3.0.45 a
 * top-level `AnthropicProviderOptions.cacheControl` type-checked but was never
 * read, so it cached nothing while appearing to succeed. Since 3.0.143
 * (EBATT-745) it is forwarded as the request's top-level `cache_control`
 * (dist/index.mjs:4550-4551): a second, request-level cache directive that the
 * one-breakpoint design of ADR-021 does not use. The breakpoint below is read
 * from the system message (dist/index.mjs:1276-1281, 2653) at 3.0.143 too, and
 * anthropic-request-shape.test.ts pins where it lands. Do not "simplify" it
 * back onto buildAnthropicOptions.
 */
const CACHE_BREAKPOINT = {
  anthropic: { cacheControl: { type: "ephemeral" } },
} as const;

/**
 * Split the chat system prompt into a cacheable static block and a volatile tail.
 *
 * Anthropic renders `tools` → `system` → `messages` and a breakpoint caches
 * everything up to and including the marked block, so the single breakpoint on
 * block 0 caches the tool definitions AND the static prompt — which is where the
 * ~91 K uncached input tokens of spec Amendment §B-3 live. One breakpoint is
 * enough; MAX_CACHE_BREAKPOINTS is 4.
 *
 * Both entries must stay in `streamText`'s `system` parameter. Injecting a
 * `role: "system"` entry into `messages` instead makes the converter throw
 * `UnsupportedFunctionalityError` once user/assistant turns separate the groups.
 *
 * INVARIANT: `staticBase` must be a build-time constant. Any per-request text
 * placed in it silently destroys the cache for every subsequent turn — that is
 * the original defect this exists to fix.
 *
 * @param staticBase - build-time-constant prefix; carries the cache breakpoint.
 * @param volatileTail - per-request text; appended as a second, uncached block.
 *   An empty string yields a single block rather than an empty trailing one.
 */
export function buildCachedSystemBlocks(
  staticBase: string,
  volatileTail: string,
): SystemModelMessage[] {
  const blocks: SystemModelMessage[] = [
    { role: "system", content: staticBase, providerOptions: CACHE_BREAKPOINT },
  ];
  if (volatileTail) {
    blocks.push({ role: "system", content: volatileTail });
  }
  return blocks;
}
