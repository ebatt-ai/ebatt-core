/**
 * EBATT-936 Sprint 2 guard: the Assistant supplies no engineering value the user did not give.
 *
 * Static-source only (`node:fs` + regex, no compiler API), the same convention as
 * `src/__tests__/ai/model-literal-guard.test.ts`. The numeric-fallback census is duplicated in
 * `scripts/verify-assistant-no-silent-defaults.ts` (RA-5190-static); both copies use the same
 * allowlist matched by file + exact expression, and both fail on a stale entry, so source drift
 * cannot produce a false green from either side.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { BATTERY_ASSISTANT_PROMPT } from "@/lib/ai/system-prompts";
import { IEEE485_SIZING_TEMPLATE } from "@/lib/ai/tools/input-templates";

const ROOT = process.cwd();
const TOOLS_DIR = join(ROOT, "src", "lib", "ai", "tools");
const SKIP_DIRS = new Set(["__tests__"]);
/** A numeric `??` fallback. A schema `.default(...)` is not a hit and is intentionally not matched. */
const NUMERIC_FALLBACK = /\?\?\s*\d/;

/**
 * SPEC §2.3: every remaining numeric `??` under `src/lib/ai/tools/`, by file + exact expression.
 * Counts/display fallbacks only. An engineering fallback is a defect, not an allowlist entry.
 */
const ALLOWLIST: Record<string, readonly string[]> = {
  "src/lib/ai/tools/battery-tools.ts": ["byCause[e.cause] ?? 0"],
  "src/lib/ai/tools/comms-tools.ts": ["params.links?.length ?? 0"],
  "src/lib/ai/tools/design-tools.ts": ["room?.length ?? 0", "room?.width ?? 0", "room?.height ?? 0"],
  "src/lib/ai/tools/project-document-tools.ts": ["doc.extractionConfidence ?? 0", "limit ?? 10"],
  "src/lib/ai/tools/quote-tools.ts": ["rest.quantity ?? 1"],
  "src/lib/ai/tools/workflow-tools.ts": [
    "params.agingFactor ?? 1.25",
    "params.designMargin ?? 0.1",
    "(data?.alternatives as unknown[])?.length ?? 0",
    "violations?.length ?? 0",
    "(data?.candidates as unknown[])?.length ?? 1",
    "(data?.complianceNotes as unknown[])?.length ?? 0",
    "(data?.warnings as unknown[])?.length ?? 0",
  ],
};

function collectTsFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectTsFiles(join(dir, entry.name), acc);
    } else if (entry.name.endsWith(".ts")) {
      acc.push(relative(ROOT, join(dir, entry.name)));
    }
  }
  return acc;
}

const TOOL_FILES = collectTsFiles(TOOLS_DIR);

describe("EBATT-936 — no silent engineering default", () => {
  it("matches a real numeric fallback and not a schema default", () => {
    expect(NUMERIC_FALLBACK.test("const v = params.x ?? 100;")).toBe(true);
    expect(NUMERIC_FALLBACK.test("agingFactor: params.agingFactor ?? 1.25")).toBe(true);
    expect(NUMERIC_FALLBACK.test("maxResults: z.number().int().default(5)")).toBe(false);
  });

  it("sweeps every non-test .ts file under src/lib/ai/tools", () => {
    expect(TOOL_FILES.length).toBeGreaterThan(15);
    expect(TOOL_FILES.some((p) => p.includes("__tests__"))).toBe(false);
    expect(TOOL_FILES).toContain("src/lib/ai/tools/battery-tools.ts");
  });

  it("has no numeric fallback outside the §2.3 allowlist and no stale entry", () => {
    const unmatched: string[] = [];
    const matched = new Set<string>();
    for (const rel of TOOL_FILES) {
      const lines = readFileSync(join(ROOT, rel), "utf-8").split("\n");
      lines.forEach((line, i) => {
        if (!NUMERIC_FALLBACK.test(line)) return;
        const needle = (ALLOWLIST[rel] ?? []).find((entry) => line.includes(entry));
        if (!needle) unmatched.push(`${rel}:${i + 1}: ${line.trim()}`);
        else matched.add(`${rel}\u0000${needle}`);
      });
    }
    expect(
      unmatched,
      "these numeric fallbacks are not in the SPEC §2.3 allowlist (remove an engineering default; " +
        "only a count/display fallback may be listed):\n" + unmatched.join("\n"),
    ).toEqual([]);
    const stale = Object.entries(ALLOWLIST)
      .flatMap(([rel, needles]) => needles.map((needle) => ({ rel, needle })))
      .filter(({ rel, needle }) => !matched.has(`${rel}\u0000${needle}`))
      .map(({ rel, needle }) => `${rel}: "${needle}" no longer matches`);
    expect(stale, `stale allowlist entries:\n${stale.join("\n")}`).toEqual([]);
  });

  it("leaves the IEEE 485 temperature and momentary duration blank", () => {
    const field = (id: string) => IEEE485_SIZING_TEMPLATE.fields.find((f) => f.id === id)!;
    expect(field("temperature").defaultValue).toBeUndefined();
    expect(field("momentaryDurationSeconds").defaultValue).toBeUndefined();
  });

  it("keeps only the ADR-0016 margin and ageing defaults, with their source named", () => {
    const field = (id: string) => IEEE485_SIZING_TEMPLATE.fields.find((f) => f.id === id)!;
    expect(field("designMargin").defaultValue).toBe("1.15");
    expect(field("agingFactor").defaultValue).toBe("1.25");
    expect(field("designMargin").validationHint).toContain("ADR-0016");
    expect(field("agingFactor").validationHint).toContain("ADR-0016");
  });

  it("tells the model to ask for gaps and names only the allowed default families", () => {
    expect(BATTERY_ASSISTANT_PROMPT).not.toContain("sensible defaults");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Never fill a gap");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("ADR-019");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("ADR-077");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("ADR-0016");
    expect(BATTERY_ASSISTANT_PROMPT).toContain("Never default temperature, system voltage, load or autonomy");
  });
});
