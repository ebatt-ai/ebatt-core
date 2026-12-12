/**
 * EBATT-497 Sprint 3 — the system prompt may not advertise a tool the request
 * did not register (#961).
 *
 * Sprint 2 fixed the TOOL half: a project-scoped chat now registers the project
 * tier off `projectId` instead of `workflowId`. This file pins the PROMPT half
 * and stops the two drifting apart again.
 *
 * THE VOCABULARY IS BUILT FROM THE FACTORIES, NEVER TRANSCRIBED (§2.5 — "the
 * registry is the vocabulary"). A hand-copied list of tool names would rot on
 * the first rename and would then assert nothing, which is worse than no test:
 * it would look green while the defect returned.
 *
 * The assertion is deliberately ONE-DIRECTIONAL (§2.6): advertised ⇒
 * registered. The converse — every registered tool must be named in the prompt
 * — is NOT asserted and must not be added. Tools are routinely selected from
 * their own `description`, so requiring a prompt mention would force dead prose
 * into the prompt for every new tool.
 */
import { describe, it, expect, vi } from "vitest";

// server-only is a Next.js build guard imported transitively by the tools
// barrel (calculation-tools) — no-op it in the test runner.
vi.mock("server-only", () => ({}));

import {
  BATTERY_ASSISTANT_PROMPT,
  extractBacktickedIdentifiers,
} from "@/lib/ai/system-prompts";
import { createAllTools } from "@/lib/ai/tools";
import { createQuoteTools } from "@/lib/ai/tools/quote-tools";
import { createQuoteStatusTools } from "@/lib/ai/tools/quote-status-tools";
import { createComparisonTools } from "@/lib/ai/tools/comparison-tools";
import { createVendorMatchTools } from "@/lib/ai/tools/vendor-match-tools";
import { createUserBatteryTools } from "@/lib/ai/tools/user-battery-tools";
import { createRecommendationTools } from "@/lib/ai/tools/recommendation-tools";
import { createWorkflowResumeTools } from "@/lib/ai/tools/workflow-resume-tools";
import { createPackageTools } from "@/lib/ai/tools/package-tools";
import { createDesignTools } from "@/lib/ai/tools/design-tools";
import { createDeliverableTools } from "@/lib/ai/tools/deliverable-tools";
import { createWorkflowProjectTools } from "@/lib/ai/tools/workflow-project-tools";
import { createWorkflowOptionalTools } from "@/lib/ai/tools/workflow-optional-tools";
import { createSaveDeliverableTool } from "@/lib/ai/tools/save-deliverable-tool";
import { buildUnregisteredToolNote } from "@/lib/ai/unregistered-tool-note";
import { anonToolActor } from "@/lib/ai/tools/tool-actor";
import type { AIEnv } from "@/lib/ai/provider";
import { testActor } from "@/__tests__/ai/tools/support/test-actor";

// Every factory closes over `env` and reads its bindings at EXECUTE time, not at
// factory time (§4.3(a)), so assembling the whole registry needs no live D1. If
// this stub stops being sufficient, a factory has started touching `env`
// eagerly — report that as a finding rather than widening the stub.
const env = { DB: {} } as unknown as AIEnv;
const USER = "user-1";
const PROJECT = "project-1";
const TENANT = "ebatt";

/**
 * The tool map a PROJECT-SCOPED authed chat assembles — `{ messages, projectId }`
 * with no `workflowId`, which is the only shape the production transport sends
 * (useBatteryAssistantState.prepareSendMessagesRequest). Mirrors the authed
 * branch of src/app/api/v1/ai/chat/route.ts with `hasProject: true` (the
 * workflow tier is registered by no chat lane since EBATT-552).
 *
 * `wrapToolsWithPerTurnCache` is omitted deliberately: it rewrites execute
 * bodies and leaves the KEYS untouched, and keys are all this file reads.
 */
const PROJECT_LANE_TOOL_NAMES = new Set(
  Object.keys({
    ...createAllTools(
      env,
      testActor(USER, TENANT),
      { includeProject: true, includeWorkflow: false },
    ),
    ...createSaveDeliverableTool(env, testActor(USER, TENANT)),
    ...createQuoteTools(env, testActor(USER, TENANT), PROJECT),
    ...createQuoteStatusTools(env, USER),
    ...createComparisonTools(env, USER),
    ...createVendorMatchTools(env),
    ...createUserBatteryTools(env, USER),
    ...createRecommendationTools(env, testActor(USER, TENANT)),
    // hasProject-gated route-level factories (§4.3(c)).
    ...createWorkflowResumeTools(env, USER),
    ...createPackageTools(env, testActor(USER, TENANT), PROJECT),
    ...createDesignTools(env, testActor(USER, TENANT), PROJECT),
    ...createDeliverableTools(env, USER),
  }),
);

/** Names the workflow gate ADDS on top of core — computed, not transcribed. */
const WORKFLOW_GATED_TOOL_NAMES = (() => {
  const core = new Set(
    Object.keys(
      createAllTools(
        env,
        testActor(USER, TENANT),
        { includeProject: false, includeWorkflow: false },
      ),
    ),
  );
  const withWorkflowTier = Object.keys(
    createAllTools(
      env,
      testActor(USER, TENANT),
      { includeProject: false, includeWorkflow: true },
    ),
  ).filter((name) => !core.has(name));
  return new Set([
    ...withWorkflowTier,
    ...Object.keys(createWorkflowProjectTools(env, USER)),
    ...Object.keys(createWorkflowOptionalTools(env, USER)),
  ]);
})();

/** Every name that is a real tool somewhere in the registry. */
const KNOWN_TOOL_NAMES = new Set([
  ...PROJECT_LANE_TOOL_NAMES,
  ...WORKFLOW_GATED_TOOL_NAMES,
]);

/** Backticked identifiers in `prompt` that are real tool names. */
function advertisedTools(prompt: string): string[] {
  return extractBacktickedIdentifiers(prompt).filter((id) =>
    KNOWN_TOOL_NAMES.has(id),
  );
}

/**
 * The ONE tool name the base prompt may advertise without registering it.
 *
 * `submitLoadProfile` survives in the base prompt inside an ANTI-instruction —
 * "do not use it to apply project loads" — which the project-scoped lane needs
 * PRECISELY BECAUSE the tool is absent there. Deleting it would make the model
 * MORE likely to reach for a missing tool, not less. T12 asserts it stays an
 * anti-instruction, so this exception cannot be reused to smuggle a positive
 * instruction back in. EBATT-497 §5 Sprint 3 / T10.
 */
const BASE_PROMPT_ANTI_INSTRUCTION_EXCEPTIONS = new Set(["submitLoadProfile"]);

/** The anti-instruction T12 requires to accompany every base `submitLoadProfile`. */
const ANTI_INSTRUCTION_PHRASE = "do not use it to apply project loads";

/** Collapse the prompt's hard-wrapped lines so phrase matching is line-agnostic. */
function normalise(text: string): string {
  return text.replace(/\s+/g, " ");
}

describe("EBATT-497 — prompt/tool coherence (#961)", () => {
  describe("T8 — the extractor actually extracts", () => {
    it("finds real tool names in the base prompt, including interpretProjectDocument", () => {
      const advertised = advertisedTools(BATTERY_ASSISTANT_PROMPT);
      // A regex that silently matched nothing would make T9 vacuously green —
      // the exact hazard §2.5 warns about. Anchor on a name the base prompt is
      // required to keep advertising: interpretProjectDocument is project-tier
      // and is the tool the owner's #961 report was actually about.
      expect(
        advertised.length,
        "extractBacktickedIdentifiers returned no known tool names from " +
          "BATTERY_ASSISTANT_PROMPT. Either the regex broke or the prompt stopped " +
          "using backticks — T9 below would now be vacuously green. Fix the " +
          "extractor before touching T9.",
      ).toBeGreaterThan(0);
      expect(advertised).toContain("interpretProjectDocument");
    });
  });

  describe("T9 — the base prompt advertises only project-lane tools", () => {
    it("names no tool that a { messages, projectId } chat fails to register", () => {
      const offenders = advertisedTools(BATTERY_ASSISTANT_PROMPT)
        .filter((name) => !PROJECT_LANE_TOOL_NAMES.has(name))
        .filter((name) => !BASE_PROMPT_ANTI_INSTRUCTION_EXCEPTIONS.has(name));

      expect(
        offenders,
        `BATTERY_ASSISTANT_PROMPT advertises ${offenders.length} tool(s) that a ` +
          `project-scoped chat does not register: ${offenders.join(", ")}. This is ` +
          `EBATT-497 / #961 — the model is being told to call a tool that is not in ` +
          `its tool map, and the user sees an error card. The legacy workflow tier ` +
          `is retired from every chat lane (EBATT-552, PRD D1), so there is no ` +
          `gated segment to move it to: remove the instruction, or register the ` +
          `tool on the project gate. Do NOT widen ` +
          `BASE_PROMPT_ANTI_INSTRUCTION_EXCEPTIONS without a T12-style guard.`,
      ).toEqual([]);
    });
  });

  describe("T12 — the one exception stays an anti-instruction", () => {
    it("mentions submitLoadProfile in the base prompt only to warn against it", () => {
      const sentences = normalise(BATTERY_ASSISTANT_PROMPT).split(/(?<=\.)\s+/);
      const mentions = sentences.filter((s) => s.includes("submitLoadProfile"));

      expect(
        mentions.length,
        "BATTERY_ASSISTANT_PROMPT no longer mentions submitLoadProfile at all. " +
          "The anti-instruction was deleted, not moved — the project-scoped lane " +
          "needs it PRECISELY BECAUSE the tool is absent there (EBATT-497 §5). " +
          "Restore it, or delete the exception from " +
          "BASE_PROMPT_ANTI_INSTRUCTION_EXCEPTIONS so T9 enforces it again.",
      ).toBeGreaterThan(0);

      for (const sentence of mentions) {
        expect(
          sentence.includes(ANTI_INSTRUCTION_PHRASE),
          `A base-prompt sentence names submitLoadProfile without the ` +
            `"${ANTI_INSTRUCTION_PHRASE}" warning:\n  ${sentence}\n` +
            `BASE_PROMPT_ANTI_INSTRUCTION_EXCEPTIONS exempts this name from T9 ` +
            `solely because it appears in an ANTI-instruction. A positive ` +
            `instruction here would tell a project-scoped chat to call a tool it ` +
            `did not register, under cover of that exception.`,
        ).toBe(true);
      }
    });
  });

  // #2300: the base prompt is one cached constant, so a lane that registers fewer
  // tools must name the rest in its per-request note. Both maps mirror route.ts.
  describe("#2300 — lanes without the project tier name what they lack", () => {
    // checkActiveWorkflow is the route's one inline stub for anonymous callers
    // (census C2b pins it), so it is registered in this lane.
    const ANON_LANE_TOOL_NAMES = new Set([
      ...Object.keys(createAllTools(env, anonToolActor(TENANT), { includeProject: false })),
      "checkActiveWorkflow",
    ]);

    const SIGNED_IN_LANE_TOOL_NAMES = new Set(
      Object.keys({
        ...createAllTools(env, testActor(USER, TENANT), {
          includeProject: false,
          includeWorkflow: false,
        }),
        ...createSaveDeliverableTool(env, testActor(USER, TENANT)),
        ...createQuoteTools(env, testActor(USER, TENANT), null),
        ...createQuoteStatusTools(env, USER),
        ...createComparisonTools(env, USER),
        ...createVendorMatchTools(env),
        ...createUserBatteryTools(env, USER),
        ...createRecommendationTools(env, testActor(USER, TENANT)),
      }),
    );

    const lanes: Array<["anon" | "signedIn", Set<string>]> = [
      ["anon", ANON_LANE_TOOL_NAMES],
      ["signedIn", SIGNED_IN_LANE_TOOL_NAMES],
    ];

    it.each(lanes)(
      "the %s lane's note covers every advertised tool it does not register",
      (kind, laneNames) => {
        const note =
          buildUnregisteredToolNote(BATTERY_ASSISTANT_PROMPT, [...laneNames], kind) ?? "";
        const offenders = advertisedTools(BATTERY_ASSISTANT_PROMPT).filter(
          (name) =>
            !laneNames.has(name) &&
            !BASE_PROMPT_ANTI_INSTRUCTION_EXCEPTIONS.has(name) &&
            !note.includes(`\`${name}\``),
        );
        expect(offenders).toEqual([]);
        // Non-vacuity: a note that named nothing would pass the filter above.
        expect(note).toContain("`assessDesignRisk`");
      },
    );

    it("names authed route-level tools for the anonymous lane but not the signed-in one", () => {
      const anonNote =
        buildUnregisteredToolNote(BATTERY_ASSISTANT_PROMPT, [...ANON_LANE_TOOL_NAMES], "anon") ?? "";
      const signedInNote =
        buildUnregisteredToolNote(
          BATTERY_ASSISTANT_PROMPT,
          [...SIGNED_IN_LANE_TOOL_NAMES],
          "signedIn",
        ) ?? "";
      expect(anonNote).toContain("`generateQuoteRequest`");
      expect(signedInNote).not.toContain("`generateQuoteRequest`");
    });

    it("returns no note for the project lane (A2 removes the retired tool)", () => {
      expect(
        buildUnregisteredToolNote(BATTERY_ASSISTANT_PROMPT, [...PROJECT_LANE_TOOL_NAMES], "project"),
      ).toBeNull();
    });
  });
});
