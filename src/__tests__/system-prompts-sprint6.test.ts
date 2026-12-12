/**
 * EBATT-255 Sprint 6 — AI system-prompt route retarget to /design-studio plus
 * the design-studio vocabulary (block-vs-cell, sector trade-off, never re-ask).
 *
 * The legacy /room-layout, /room-layout-3d, and /h2-zones surfaces now collapse
 * onto /design-studio (Sprints 1–2). The system prompt's user-facing CTAs must
 * point at the consolidated route — no /room-layout substring may remain in the
 * studio CTAs (SPEC §5 Sprint 6 test case 4). "/room-layout" is a substring of
 * "/room-layout-3d", so asserting its absence covers both legacy paths.
 */
import { describe, it, expect } from "vitest";
import {
  BATTERY_ASSISTANT_PROMPT,
  buildProjectAwarePrompt,
} from "@/lib/ai/system-prompts";

describe("EBATT-255 Sprint 6: system-prompt /design-studio retarget", () => {
  it("contains no legacy /room-layout or /h2-zones substring in the studio CTAs", () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("/room-layout");
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("/h2-zones");
  });

  it("targets the consolidated /design-studio surface (3D + plan-view preset)", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("/design-studio");
  });

  it("adds the block-vs-cell / sector-tradeoff / never-re-ask design vocabulary", () => {
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Block vs. cell");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Sector trade-off");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Never re-ask confirmed values");
  });

  it("preserves the retarget after a project-aware header is appended", () => {
    const assembled = buildProjectAwarePrompt(BATTERY_ASSISTANT_PROMPT, {
      header: "Project: Data Center Alpha",
    });
    expect(assembled).not.toContain("/room-layout");
    expect(assembled).toContain("/design-studio");
  });
});
