/**
 * EBATT-497 Sprint 1 — the tool registry's tier partition.
 *
 * T1 pins the §2.3 census (23 core / 58 full / 40 project-without-workflow) so
 * that adding a factory is a deliberate act rather than a silent widening of a
 * chat lane. T2 asserts, in BOTH directions, that the exported tier arrays are
 * exactly what the factories produce — the arrays are consumed by the chat
 * route's gating story, so a transcription that drifts from the code would be
 * worse than no array at all.
 */
import { describe, it, expect, vi } from "vitest";

// server-only is a Next.js build guard imported transitively by the tools
// barrel (calculation-tools) — no-op it in the test runner.
vi.mock("server-only", () => ({}));

import {
  createAllTools,
  PROJECT_TIER_TOOL_NAMES,
  WORKFLOW_TIER_TOOL_NAMES,
} from "@/lib/ai/tools";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

// Minimal AIEnv stub. Every factory closes over `env` and reads its bindings at
// EXECUTE time, not at factory time (spec §4.3(a)), so constructing the whole
// registry needs no live D1 binding. If this stub ever stops being sufficient,
// a factory has started touching `env` eagerly — report that as a finding
// rather than widening the stub until the test goes quiet.
const env = { DB: {} } as unknown as AIEnv;

/**
 * The §2.3 census, pinned. Adding a factory must update BOTH the count here and
 * the matching tier array in src/lib/ai/tools/index.ts, in the same change.
 */
const CORE_TOOL_COUNT = 23;
const PROJECT_TIER_TOOL_COUNT = 17;
const WORKFLOW_TIER_TOOL_COUNT = 18;

function toolNames(options: {
  includeProject: boolean;
  includeWorkflow: boolean;
}): string[] {
  return Object.keys(createAllTools(env, testActor("user-1"), options));
}

const CORE = toolNames({ includeProject: false, includeWorkflow: false });
const WITH_PROJECT = toolNames({ includeProject: true, includeWorkflow: false });
const WITH_WORKFLOW = toolNames({ includeProject: false, includeWorkflow: true });
const FULL = toolNames({ includeProject: true, includeWorkflow: true });

/** Names present in `withTier` that the core set does not already provide. */
function addedByTier(withTier: string[]): string[] {
  const core = new Set(CORE);
  return withTier.filter((name) => !core.has(name));
}

function partitionFailure(tier: string, actual: string[], declared: readonly string[]): string {
  const actualSet = new Set(actual);
  const declaredSet = new Set<string>(declared);
  const missing = [...declaredSet].filter((n) => !actualSet.has(n));
  const unexpected = [...actualSet].filter((n) => !declaredSet.has(n));
  return [
    `${tier} tier drifted from its exported array (EBATT-497 §4.2).`,
    missing.length
      ? `Declared in the array but NOT produced by any factory: ${missing.join(", ")}.`
      : "",
    unexpected.length
      ? `Produced by a factory but NOT declared in the array: ${unexpected.join(", ")}.`
      : "",
    "Update the factory and the array together, and update the count in this file.",
    "Do not delete this assertion — it is the only thing keeping the gate honest.",
  ]
    .filter(Boolean)
    .join(" ");
}

function countFailure(tier: string, actual: string[], expected: number): string {
  return (
    `${tier} tier is ${actual.length} tools, expected ${expected} (EBATT-497 §2.3). ` +
    `A factory was added to or removed from src/lib/ai/tools/index.ts. Decide which tier ` +
    `the change belongs to, update the count here and the §4.2 array together. ` +
    `Current names: ${actual.join(", ")}.`
  );
}

describe("createAllTools tier partition (EBATT-497)", () => {
  describe("T1 — census", () => {
    it("registers only the core tools when both tiers are off", () => {
      expect(CORE.length, countFailure("Core", CORE, CORE_TOOL_COUNT)).toBe(
        CORE_TOOL_COUNT,
      );
    });

    it("registers core + project + workflow when both tiers are on", () => {
      const expected =
        CORE_TOOL_COUNT + PROJECT_TIER_TOOL_COUNT + WORKFLOW_TIER_TOOL_COUNT;
      expect(FULL.length, countFailure("Full", FULL, expected)).toBe(expected);
    });

    it("registers core + project when only the project tier is on", () => {
      const expected = CORE_TOOL_COUNT + PROJECT_TIER_TOOL_COUNT;
      expect(
        WITH_PROJECT.length,
        countFailure("Core+project", WITH_PROJECT, expected),
      ).toBe(expected);
    });

    it("adds no duplicate keys across tiers — the counts are sums, not overwrites", () => {
      // Deliberately summed from the EXPORTED arrays, not from the pinned
      // counts above: if a name were duplicated across two tiers the spread in
      // createAllTools would silently keep one, FULL.length would come in short
      // of the sum, and this goes red. Asserting uniqueness over FULL itself
      // cannot work — FULL is Object.keys(), whose entries are unique by
      // language guarantee, so such an assertion is vacuously true (the
      // vacuous-green hazard this spec's §2.5 warns about).
      const sumOfTiers =
        CORE.length +
        PROJECT_TIER_TOOL_NAMES.length +
        WORKFLOW_TIER_TOOL_NAMES.length;
      expect(
        FULL.length,
        `The full registry is ${FULL.length} tools but the three tiers sum to ` +
          `${sumOfTiers}. A name is registered by more than one tier, so a spread ` +
          `in createAllTools is overwriting it — the surviving implementation ` +
          `depends on merge order. Rename the colliding tool.`,
      ).toBe(sumOfTiers);
    });
  });

  describe("T2 — partition matches the exported arrays in both directions", () => {
    it("the project tier is exactly PROJECT_TIER_TOOL_NAMES", () => {
      const added = addedByTier(WITH_PROJECT);
      expect(
        [...added].sort(),
        partitionFailure("Project", added, PROJECT_TIER_TOOL_NAMES),
      ).toEqual([...PROJECT_TIER_TOOL_NAMES].sort());
    });

    it("the workflow tier is exactly WORKFLOW_TIER_TOOL_NAMES", () => {
      const added = addedByTier(WITH_WORKFLOW);
      expect(
        [...added].sort(),
        partitionFailure("Workflow", added, WORKFLOW_TIER_TOOL_NAMES),
      ).toEqual([...WORKFLOW_TIER_TOOL_NAMES].sort());
    });

    it("the two tiers do not overlap", () => {
      const workflow = new Set<string>(WORKFLOW_TIER_TOOL_NAMES);
      const overlap = PROJECT_TIER_TOOL_NAMES.filter((n) => workflow.has(n));
      expect(overlap).toEqual([]);
    });
  });

  describe("T3 — fail-closed default (EBATT-552)", () => {
    it("a bare createAllTools call registers no workflow-tier tool", () => {
      const workflow = new Set<string>(WORKFLOW_TIER_TOOL_NAMES);
      const leaked = (tools: object): string[] =>
        Object.keys(tools).filter((n) => workflow.has(n));
      expect(leaked(createAllTools(env, testActor()))).toEqual([]);
      expect(leaked(createAllTools(env, testActor("user-123")))).toEqual([]);
      // Non-vacuity control: the same names ARE produced when the tier is opened,
      // so the empty results above are not an artefact of a misspelled array.
      expect(leaked(createAllTools(env, testActor("user-123"), { includeWorkflow: true }))).toEqual(
        expect.arrayContaining(["runProjectWorkflow", "initiateBatteryDesign"]),
      );
    });
  });
});
