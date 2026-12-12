/** EBATT-924 Sprint 4: the LFP-1 naming rule in the battery assistant prompt. */
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { EBATT_PERSONA_SENTENCE } from "@/lib/ai/persona";
import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";

describe("battery assistant prompt LFP-1 naming", () => {
  it("should name the LFP-1 method and forbid IEEE 485 for lithium", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("LFP-1 (ADR-077)");
    expect(BATTERY_ASSISTANT_PROMPT).toContain('never write "IEEE 485" for lithium');
  });

  it("should keep the ventilation and lead-acid standards", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("EN 50272-2");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("lead-acid and NiCd sizing");
  });

  it("should keep the host brand out of the shared tail (white-label isolation)", () => {
    // A branded tenant replaces only the persona sentence and keeps the rest of
    // the prompt byte-identical (EBATT-683 T1-3), so no host-brand token may
    // appear after it.
    const tail = BATTERY_ASSISTANT_PROMPT.slice(EBATT_PERSONA_SENTENCE.length);
    expect(tail).not.toMatch(/\beBatt\b/);
  });
});
