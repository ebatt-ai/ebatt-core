/**
 * EBATT-477 Sprint 3 — model-conditional Anthropic provider options.
 *
 * Deliberately does NOT mock `@/lib/ai/provider`: this suite exercises the real
 * DEFAULT_MODEL / FAST_MODEL constants, because the whole point of the module is
 * that it stays coupled to them.
 */
import { describe, it, expect } from "vitest";
import type { SystemModelMessage } from "ai";
import {
  buildAnthropicOptions,
  buildCachedSystemBlocks,
  CHAT_EFFORT,
  CHAT_THINKING,
} from "@/lib/ai/provider-options";
import { DEFAULT_MODEL, FAST_MODEL } from "@/lib/ai/provider";
import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";

/** Effort values both @ai-sdk/anthropic@3.0.45 and 3.0.143 accept; 3.0.143 adds "xhigh" (dist/index.d.ts:302). */
const ACCEPTED_EFFORTS = ["low", "medium", "high", "max"];

describe("buildAnthropicOptions (EBATT-477 Sprint 3)", () => {
  it("should return adaptive thinking at medium effort with the default fallback for DEFAULT_MODEL", () => {
    expect(buildAnthropicOptions(DEFAULT_MODEL)).toEqual({
      anthropic: { thinking: { type: "adaptive" }, effort: "medium", fallbacks: "default" },
    });
  });

  it("should return adaptive thinking at high effort for FAST_MODEL", () => {
    const options = buildAnthropicOptions(FAST_MODEL);
    expect(options).toEqual({
      anthropic: { thinking: { type: "adaptive" }, effort: "high" },
    });
    expect(options?.anthropic).not.toHaveProperty("fallbacks");
  });

  it("should return undefined for an unknown model id", () => {
    expect(buildAnthropicOptions("some-other-model")).toBeUndefined();
  });

  it("should never emit budgetTokens anywhere — it is a 400 on Sonnet 5", () => {
    const serialized = JSON.stringify(buildAnthropicOptions(DEFAULT_MODEL));
    expect(serialized).not.toContain("budgetTokens");
  });

  // Sprint 5 KEEPS this assertion rather than inverting it. At @ai-sdk/anthropic@3.0.45
  // a top-level `cacheControl` was never read (a silent no-op); since 3.0.143 (EBATT-745)
  // it becomes the request's top-level `cache_control`, a second cache directive the
  // one-breakpoint design (ADR-021) does not use. The real breakpoint rides on a
  // system message — see the buildCachedSystemBlocks suite below.
  it("should not emit cacheControl — the one breakpoint rides on system block 0 (ADR-021)", () => {
    const options = buildAnthropicOptions(DEFAULT_MODEL);
    expect(options?.anthropic).not.toHaveProperty("cacheControl");
  });

  it("should use an effort value the installed provider accepts", () => {
    expect(ACCEPTED_EFFORTS).toContain(CHAT_EFFORT);
  });

  it("should expose the thinking mode as a named constant for the §7 fallback", () => {
    expect(CHAT_THINKING).toEqual({ type: "adaptive" });
  });

  it("should be coupled to DEFAULT_MODEL = claude-opus-5-5", () => {
    expect(DEFAULT_MODEL).toBe("claude-opus-5-5");
  });
});

/**
 * The predicate the whole sprint rests on: block 0 is the build-time-constant
 * base and it — and only it — carries the ephemeral cache breakpoint.
 *
 * Extracted so the falsifiability control below can run the SAME function
 * against a deliberately-wrong fixture and prove it goes red (spec §9.1: a
 * vacuous assertion that cannot fail is not a gate).
 */
function isCacheablePrefix(blocks: SystemModelMessage[], staticBase: string): boolean {
  const first = blocks[0];
  if (!first || first.content !== staticBase) return false;
  const cc = (first.providerOptions as { anthropic?: { cacheControl?: unknown } } | undefined)
    ?.anthropic?.cacheControl;
  return JSON.stringify(cc) === JSON.stringify({ type: "ephemeral" });
}

describe("buildCachedSystemBlocks (EBATT-477 Sprint 5)", () => {
  const TAIL = "PROJECT CONTEXT: volatile per-request text";

  it("should put an ephemeral cache breakpoint on block 0", () => {
    const blocks = buildCachedSystemBlocks(BATTERY_ASSISTANT_PROMPT, TAIL);
    expect(blocks[0].providerOptions).toEqual({
      anthropic: { cacheControl: { type: "ephemeral" } },
    });
  });

  it("should make block 0 EXACTLY the static base — identity, not containment", () => {
    // Identity is the invariant that makes caching work: any per-request byte in
    // block 0 changes the prefix every turn and cacheReadTokens returns to 0.
    const blocks = buildCachedSystemBlocks(BATTERY_ASSISTANT_PROMPT, TAIL);
    expect(blocks[0].content).toBe(BATTERY_ASSISTANT_PROMPT);
    expect(blocks[0].role).toBe("system");
  });

  it("should emit exactly one block when the volatile tail is empty", () => {
    const blocks = buildCachedSystemBlocks(BATTERY_ASSISTANT_PROMPT, "");
    expect(blocks).toHaveLength(1);
  });

  it("should emit two blocks with the uncached tail second", () => {
    const blocks = buildCachedSystemBlocks(BATTERY_ASSISTANT_PROMPT, TAIL);
    expect(blocks).toHaveLength(2);
    expect(blocks[1].content).toBe(TAIL);
    expect(blocks[1].role).toBe("system");
    // A second breakpoint on volatile text would burn a cache-write every turn.
    expect(blocks[1].providerOptions).toBeUndefined();
  });

  it("should satisfy the cacheable-prefix predicate", () => {
    expect(isCacheablePrefix(buildCachedSystemBlocks(BATTERY_ASSISTANT_PROMPT, TAIL), BATTERY_ASSISTANT_PROMPT))
      .toBe(true);
  });

  describe("falsifiability control (spec §9.1)", () => {
    it("should REJECT a volatile-first ordering — the exact pre-Sprint-5 defect", () => {
      const wrong: SystemModelMessage[] = [
        { role: "system", content: `${TAIL}\n\n---\n\n${BATTERY_ASSISTANT_PROMPT}`,
          providerOptions: { anthropic: { cacheControl: { type: "ephemeral" } } } },
      ];
      expect(isCacheablePrefix(wrong, BATTERY_ASSISTANT_PROMPT)).toBe(false);
    });

    it("should REJECT a correctly-ordered prefix that carries no breakpoint", () => {
      const wrong: SystemModelMessage[] = [
        { role: "system", content: BATTERY_ASSISTANT_PROMPT },
        { role: "system", content: TAIL },
      ];
      expect(isCacheablePrefix(wrong, BATTERY_ASSISTANT_PROMPT)).toBe(false);
    });
  });
});
