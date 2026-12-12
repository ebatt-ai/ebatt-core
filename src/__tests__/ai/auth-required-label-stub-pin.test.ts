/**
 * EBATT-BUGFIX-2311 (#2311) — the client card router keeps the repair stub's name as a literal
 * (importing the stub module would pull the server tool graph into the client bundle). Pin the
 * literal to the server constant so a rename cannot silently break the sign-in card's label.
 * Node environment: the stub module imports server-only code, which a jsdom test cannot load.
 */
import { describe, it, expect, vi } from "vitest";

// The tools barrel pulls in server-only modules — no-op it in the test runner.
vi.mock("server-only", () => ({}));

import { UNAVAILABLE_TOOL_STUB } from "@/lib/ai/unregistered-tool-repair";
import { UNAVAILABLE_TOOL_STUB_NAME } from "@/components/ai/ToolResultCard";

describe("unavailable-tool stub name pin (#2311)", () => {
  it("should keep the client stub-name literal equal to the server stub name", () => {
    expect(UNAVAILABLE_TOOL_STUB_NAME).toBe(UNAVAILABLE_TOOL_STUB);
  });
});
