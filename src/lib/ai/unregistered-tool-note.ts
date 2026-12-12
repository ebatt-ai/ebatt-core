/**
 * Per-request note naming tools the static base prompt advertises but this lane did not
 * register (#2300). The base prompt is one cached constant per tenant (EBATT-477), so a
 * lane with fewer tools names the missing ones in its volatile block instead.
 */
import { extractBacktickedIdentifiers } from "./system-prompts";
import { BASE_TOOLS, GATED_TOOLS } from "./tool-manifest";
import { WORKFLOW_TIER_TOOL_NAMES } from "./tools";
import { SIGN_IN_URL } from "./tools/auth-required";

/** Which chat lane assembled the tool map (route.ts tool assembly). */
export type ChatToolLane = "anon" | "signedIn" | "project";

/** First line of the note; tests key off it. */
export const UNREGISTERED_TOOL_NOTE_HEADING = "## Tools not available in this conversation";

/** Every name that is a real tool in the manifest. */
const VOCABULARY = new Set([...BASE_TOOLS, ...Object.keys(GATED_TOOLS)]);

// Retired workflow tier: named in the base prompt only in an anti-instruction (T12),
// so no lane unlocks it (EBATT-552; operator ruling A2).
const RETIRED = new Set<string>(WORKFLOW_TIER_TOOL_NAMES);

/** True for a real manifest tool that some lane can register (not the retired workflow tier). */
export function isAdvertisableTool(name: string): boolean {
  return VOCABULARY.has(name) && !RETIRED.has(name);
}

/** What the user must do to reach a capability this lane cannot offer. */
const LANE_GUIDANCE: Readonly<Record<ChatToolLane, string>> = {
  anon: `they need to sign in (${SIGN_IN_URL}), then open or create a project, to use it`,
  signedIn:
    'they need to open or create a project (the "Active project" picker at the top of the chat) to use it',
  project: "it is not available on this site",
};

/** Returns null when the map covers every tool the base prompt names. */
export function buildUnregisteredToolNote(
  basePrompt: string,
  registeredToolNames: readonly string[],
  lane: ChatToolLane,
): string | null {
  const registered = new Set(registeredToolNames);
  const missing = extractBacktickedIdentifiers(basePrompt)
    .filter((n) => isAdvertisableTool(n) && !registered.has(n))
    .sort();
  if (missing.length === 0) return null;
  const names = missing.map((n) => `\`${n}\``).join(", ");
  return [
    UNREGISTERED_TOOL_NOTE_HEADING,
    `The instructions above mention these tools, but they are not available in this conversation: ${names}. ` +
      `Do not call them. If the user asks for something that needs one, do not attempt it; ` +
      `reply in plain text that ${LANE_GUIDANCE[lane]}.`,
  ].join("\n\n");
}
