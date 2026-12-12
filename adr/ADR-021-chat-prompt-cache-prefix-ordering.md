# ADR-021: Chat system prompt is a cache-partitioned two-block structure

- **Status:** Accepted
- **Date:** 2026-09-07
- **Spec:** EBATT-477 — Assistant model refresh (Sonnet 5, adaptive thinking, prompt caching)
- **Deciders:** planner / builder (Sprint 5)

## Context

`src/app/api/v1/ai/chat/route.ts` assembled `systemPrompt` by repeatedly
**prepending** per-request text (the workflow header, the `pcPreamble`, the
authenticated-memory `chatContext`) onto the static `BATTERY_ASSISTANT_PROMPT`
constant. Anthropic's prompt cache is a byte-exact **prefix** match; any
change anywhere in the prefix invalidates every cache breakpoint that follows
it. Because per-request content sat in front of the static prompt, the
effective prefix differed on every single turn, so no request could ever hit
the cache — Amendment §B-2 measured `cacheReadTokens = 0` in production
against a prompt whose static base alone was ~91K tokens.

Adding `cacheControl` to `providerOptions.anthropic` without fixing this order
would have shipped a feature that reports success and caches nothing, which is
exactly the failure class this project's Claim ↔ Effect Parity gate exists to
catch (`.claude/rules/quality-gates.md`). Sprint 5 also discovered that
`AnthropicProviderOptions.cacheControl` (the shape spec §4 originally proposed)
is declared in the `@ai-sdk/anthropic@3.0.45` zod schema so it type-checks, but
`doGenerate`/`doStream` never read it — grep for
`anthropicOptions.cacheControl` over the installed `dist/index.mjs` returns
zero hits. That path is dead: any cache implementation depending on it caches
nothing while type-checking cleanly.

## Decision

The chat route's system prompt is two `SystemModelMessage` entries, not one
mutated string:

1. **Block 0 — the cached base.** `BATTERY_ASSISTANT_PROMPT` plus the optional
   workflow header, unchanged since before this spec, carrying
   `providerOptions.anthropic.cacheControl = { type: "ephemeral" }` on the
   message itself (verified live: `dist/index.mjs:1719-1726` maps a system
   message's `providerOptions` to the wire `cache_control` field, and
   `dist/index.mjs:2401` coalesces adjacent system messages into one block, so
   emitting two entries does not raise `UnsupportedFunctionalityError`).
2. **Block 1 — the volatile tail.** Every per-request fragment
   (`pcPreamble`, `chatContext`, the workflow header serialization, the
   intent-addendum) is pushed onto a `volatileParts` array and joined with the
   pre-existing `"\n\n---\n\n"` separator, in the order
   `header → pcPreamble → chatContext → addendum`. No fragment text or framing
   changed — only which block it lands in and the order within block 1.

Block 0 MUST remain a build-time constant. Nothing per-request — not a header,
not a session id, not a feature flag — may be concatenated into it. A future
edit that mixes request-specific text into block 0 silently reverts this fix
with no test failure, because the route still returns 200 and streams a
correct answer; only the cache-hit ratio regresses. `SystemModelMessage`
array order is `tools → system → messages` per the Anthropic wire format, so
this single breakpoint on block 0 also covers the tool definitions.

## Consequences

- **Positive:** turn 2 of a chat thread now measures a real cache hit.
  Verified live against production by the deployer on
  `wrangler tail`-correlated logs: `cacheReadTokens = 56828`,
  `inputTokens = 63453`, ratio `0.8956` — well above the spec's `>= 0.5`
  minimum and the first non-zero, environment-verified measurement across all
  5 sprints of this spec.
- **Positive:** the fix required no dependency bump (`@ai-sdk/anthropic`
  stays `^3.0.45`) and no new Anthropic-side configuration — the breakpoint is
  expressed entirely as a `providerOptions` value on a `SystemModelMessage`.
- **Negative:** any future contributor adding a new source of per-request
  system-prompt text must know to push it onto `volatileParts`, not to
  concatenate onto `BATTERY_ASSISTANT_PROMPT` or block 0 — this is an
  implicit invariant enforced only by code comments and the Sprint 5 test
  suite (`chat-route.test.ts`, `provider-options.test.ts`), not by a type.
- **Neutral / open:** the top-level `providerOptions.anthropic.cacheControl`
  field remains declared in the SDK's types and continues to type-check even
  though the provider ignores it at runtime. No follow-up spec exists to file
  an upstream issue against `@ai-sdk/anthropic`; a future contributor reaching
  for that field by habit will get silent no-op caching, not a compile error.

## Alternatives Considered

- **Top-level `providerOptions.anthropic.cacheControl`** (spec §4's original
  proposal). Rejected — verified dead in the installed provider version;
  would type-check and ship while caching nothing.
- **Per-tool cache breakpoint** (cache each tool definition individually
  instead of the system block). Viable fallback (labelled F1 in the Sprint 5
  plan) if the single system-block breakpoint had not covered tool
  definitions, but the coalescing behavior in `dist/index.mjs:2401` made it
  unnecessary — not implemented.
- **Duplicate the base prompt** so both a cached and mutated copy exist.
  Rejected — doubles input tokens on every request, working directly against
  the cost motivation for caching at all.

## References

- Spec: `docs/agent-comms/EBATT-477/SPEC.md` (§2.2 "The caching blocker,
  measured"; §8.A Runtime Acceptance)
- Plan: `docs/plans/EBATT-477-Sprint5-implementation-plan.md` (§11 ADR Required)
- Implementation: `src/app/api/v1/ai/chat/route.ts`,
  `src/lib/ai/provider-options.ts` (commit `ff1147ab`)
- Related ADRs: none (first ADR touching the AI chat route)
