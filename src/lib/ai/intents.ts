/**
 * EBATT-222 Sprint 1: AI Assistant intent enum + starter-prompt registry.
 *
 * `?intent=` is a declarative deep-link surface (FR-wiz-1..2). The chat route
 * accepts an `intentSystemAddendum` (derived from the registry below) plus an
 * optional `autoInvokeTool` hint, and injects them into the assembled system
 * prompt for the FIRST turn only. The JSON registry is the source of truth and
 * is tunable without a TypeScript change (edit-and-redeploy).
 */
import { z } from "zod";
import starterPromptsJson from "./starter-prompts.json";

/**
 * Known `?intent=` values. `design-package` was withdrawn by EBATT-551 (PRD D4, #976): it steered
 * the assistant to `compileDesignPackage`, which could not succeed, and its opener named a fixture
 * project. A stale `?intent=design-package` link now parses to `resume`.
 */
export const KNOWN_INTENTS = [
  "ieee485-sizing",
  "pick-battery",
  "expert-review",
  "resume",
  "design-room",
] as const;

export type Intent = (typeof KNOWN_INTENTS)[number];

/** Parse a raw `?intent=` value; unknown / missing falls back to `resume`. */
export function parseIntent(raw: string | null): Intent {
  if (!raw) return "resume";
  return (KNOWN_INTENTS as readonly string[]).includes(raw)
    ? (raw as Intent)
    : "resume";
}

export interface StarterPrompt {
  system_addendum: string;
  assistant_opener: string;
  auto_invoke_tool: string | null;
}

export interface StarterPromptsRegistry {
  version: number;
  prompts: Record<Intent, StarterPrompt>;
}

const StarterPromptSchema = z.object({
  system_addendum: z.string(),
  assistant_opener: z.string(),
  auto_invoke_tool: z.string().nullable(),
});

const intentEnum = z.enum(KNOWN_INTENTS);

export const StarterPromptsRegistrySchema = z
  .object({
    version: z.number().int().positive(),
    prompts: z.record(intentEnum, StarterPromptSchema).refine(
      (prompts) => KNOWN_INTENTS.every((k) => k in prompts),
      { message: "starter-prompts registry must include every known intent" },
    ),
  })
  .transform((parsed): StarterPromptsRegistry => ({
    version: parsed.version,
    prompts: parsed.prompts as Record<Intent, StarterPrompt>,
  }));

/**
 * Validate the bundled starter-prompts.json at module-import time so the Worker
 * isolate fails fast on a malformed registry rather than serving requests with
 * a broken one. Parsed once and cached for the lifetime of the isolate.
 */
export const STARTER_PROMPTS: StarterPromptsRegistry =
  StarterPromptsRegistrySchema.parse(starterPromptsJson);

/** Look up the starter prompt for an intent (always defined for known intents). */
export function getStarterPrompt(intent: Intent): StarterPrompt {
  return STARTER_PROMPTS.prompts[intent];
}
