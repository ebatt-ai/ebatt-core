/**
 * #2300 — the per-request unregistered-tool note. Synthetic prompt and maps only;
 * no live model calls and no `.env.local`.
 */
import { describe, it, expect, vi } from "vitest";

// The tools barrel pulls in server-only modules — no-op it in the test runner.
vi.mock("server-only", () => ({}));

import {
  buildUnregisteredToolNote,
  UNREGISTERED_TOOL_NOTE_HEADING,
} from "@/lib/ai/unregistered-tool-note";

const PROMPT =
  "Run `assessDesignRisk` with `systemVoltage` and `uploadId`, or `calculateIEEE485`.";

describe("#2300 — buildUnregisteredToolNote", () => {
  it("names the advertised tool the map lacks, says to sign in, and ignores parameter names", () => {
    const note = buildUnregisteredToolNote(PROMPT, ["calculateIEEE485"], "anon");
    expect(note?.startsWith(UNREGISTERED_TOOL_NOTE_HEADING)).toBe(true);
    expect(note).toContain("`assessDesignRisk`");
    expect(note).toContain("sign in");
    expect(note).not.toContain("systemVoltage");
    expect(note).not.toContain("uploadId");
    expect(note).not.toContain("`calculateIEEE485`");
  });

  it("returns null when the map has every advertised tool", () => {
    expect(buildUnregisteredToolNote(PROMPT, ["assessDesignRisk", "calculateIEEE485"], "anon")).toBeNull();
  });

  it("tells a signed-in caller without a project to open or create one, not to sign in", () => {
    const note = buildUnregisteredToolNote(PROMPT, [], "signedIn") ?? "";
    expect(note).toContain("open or create a project");
    expect(note).not.toContain("sign in");
  });

  it("never names a retired workflow-tier tool the prompt only warns against (A2)", () => {
    expect(buildUnregisteredToolNote("Never call `submitLoadProfile`.", [], "anon")).toBeNull();
  });
});
