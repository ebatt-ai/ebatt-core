/**
 * EBATT-551 (PRD D4) — a withdrawn chat tool stays withdrawn.
 *
 * prompt-tool-coherence.test.ts T9 cannot see a deleted tool: it keeps only names the factories
 * still build, so a prompt that names a deleted tool reads as prose (audit
 * docs/audits/project-context-package-tool-dispatch.md §8 W10). Nothing else reads tool
 * descriptions or the starter-prompt registry. WITHDRAWN_TOOL_NAMES is a tombstone, not a
 * vocabulary: adding a name records a withdrawal.
 */
import { describe, it, expect, vi } from "vitest";

// server-only is a Next.js build guard imported transitively by the tools barrel.
vi.mock("server-only", () => ({}));

import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";
import { STARTER_PROMPTS } from "@/lib/ai/intents";
import type { AIEnv } from "@/lib/ai/provider";
import { buildChatToolMap } from "./tools/support/chat-tool-map";

const WITHDRAWN_TOOL_NAMES = ["compileDesignPackage"] as const;
// Factories read env at execute time (prompt-tool-coherence.test.ts:48-52), so a stub suffices.
const TOOLS = buildChatToolMap({ DB: {} } as unknown as AIEnv, "user-tombstone");
/** Non-vacuity floor: the map holds 60+ tool descriptions today; fewer means it failed to build. */
const MIN_DESCRIBED_TOOLS = 50;

/** Every text the model reads that could steer it to a tool, labelled by where it lives. */
function steeringSurfaces(): Array<[string, string]> {
  const tools = TOOLS as Record<string, { description?: string }>;
  return [
    ["BATTERY_ASSISTANT_PROMPT", BATTERY_ASSISTANT_PROMPT],
    ...Object.entries(tools).map(([name, t]): [string, string] => [`${name}.description`, t.description ?? ""]),
    ...Object.entries(STARTER_PROMPTS.prompts).map(([intent, p]): [string, string] => [
      `starter-prompts.json ${intent}`,
      `${p.system_addendum}\n${p.assistant_opener}\n${p.auto_invoke_tool ?? ""}`,
    ]),
  ];
}

describe("T13 — a withdrawn tool is advertised nowhere (EBATT-551, D4)", () => {
  it("reads real surfaces (non-vacuity)", () => {
    const surfaces = steeringSurfaces();
    expect(surfaces.filter(([where]) => where.endsWith(".description")).length).toBeGreaterThan(MIN_DESCRIBED_TOOLS);
    expect(surfaces.some(([, text]) => text.includes("generateQuoteRequest"))).toBe(true);
  });

  it.each(WITHDRAWN_TOOL_NAMES)("no prompt, tool description or starter prompt names %s", (name) => {
    const naming = steeringSurfaces().filter(([, text]) => text.includes(name)).map(([where]) => where);
    expect(naming, `${name} is withdrawn (PRD D4) but is still named in: ${naming.join(", ")}`).toEqual([]);
  });

  it.each(WITHDRAWN_TOOL_NAMES)("no chat lane registers %s", (name) => {
    expect(Object.keys(TOOLS), `${name} is withdrawn (PRD D4) but a factory still builds it`).not.toContain(name);
  });
});
