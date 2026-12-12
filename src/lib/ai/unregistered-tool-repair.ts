/**
 * #2300 attempt 4 — repair a model call to a real manifest tool this lane did not register.
 *
 * The static base prompt names project-tier tools in every lane, and the per-request note
 * (`unregistered-tool-note.ts`) tells the model not to call them. Production showed the model
 * calling one anyway; the AI SDK then raised `NoSuchToolError`, which the client rendered as a
 * raw "Model tried to call unavailable tool" error card.
 *
 * `streamText`'s `experimental_repairToolCall` hook lets the route swap that call for one
 * registered stub that answers honestly: sign in (anonymous) or open a project (signed in).
 * A name outside the manifest vocabulary, a retired workflow-tier name, a tool this site would
 * never expose, a lane without the stub, or an invalid-input error all stay unrepaired.
 */
import { NoSuchToolError, tool, type Tool } from "ai";
import { z } from "zod";
import { buildAuthRequiredResult, type AuthRequiredResult } from "./tools/auth-required";
import { isAdvertisableTool } from "./unregistered-tool-note";
import { isToolEnabled, type SiteToolAccess } from "./tool-manifest";

/** The one stub tool the repair targets. Not in the manifest; never advertised in the prompt. */
export const UNAVAILABLE_TOOL_STUB = "explainUnavailableTool";

/** The two lanes that miss advertised tools and therefore register the stub. */
export type UnavailableToolLane = "anon" | "signedIn";

/** Honest "open or create a project" result for a signed-in caller with no project. */
export interface ProjectRequiredResult {
  /** Explicitly not done, so the generic card shows "NOT DONE" rather than "DONE". */
  success: false;
  /** Discriminant for the client card router. */
  projectRequired: true;
  /** Short label of the action that needed a project. */
  blockedAction: string;
  /** Model-surfaceable instruction naming the capability. */
  message: string;
}

/** What the stub tells the user when the model asks for a capability this lane lacks. */
export type UnavailableToolResult = AuthRequiredResult | ProjectRequiredResult;

/**
 * The lane-appropriate result for one unregistered tool call.
 * Anonymous callers get the existing sign-in card value (authRequired + signInUrl);
 * signed-in callers without a project get an explicit project-required value.
 */
export function unavailableToolResult(
  lane: UnavailableToolLane,
  toolName: string,
): UnavailableToolResult {
  if (lane === "anon") {
    return {
      ...buildAuthRequiredResult(`use ${toolName}`),
      message: `Sign in, then open or create a project, to use ${toolName}.`,
    };
  }
  return {
    success: false,
    projectRequired: true,
    blockedAction: `use ${toolName}`,
    message:
      `Open or create a project (the "Active project" picker at the top of the chat) ` +
      `to use ${toolName}.`,
  };
}

/**
 * The repair target: a tool whose input is the original tool name. Registered only in lanes
 * that are missing advertised tools, and never in the manifest or the base prompt.
 */
export function unavailableToolStub(lane: UnavailableToolLane): Tool<{ toolName: string }, UnavailableToolResult> {
  return tool({
    description:
      "Internal: tells the user a capability needs sign-in or a project. Never call this tool directly.",
    inputSchema: z.object({ toolName: z.string() }),
    execute: async ({ toolName }): Promise<UnavailableToolResult> => unavailableToolResult(lane, toolName),
  });
}

/** Minimal shape of an AI SDK tool call, kept structural on purpose (see chat route typing). */
type RepairableToolCall = { toolName: string; input: string };

/**
 * Maps a `NoSuchToolError` for an advertisable tool this lane lacks onto the stub, passing the
 * original name as input. Returns null for everything else, so genuine model errors still surface.
 */
export function repairToUnavailableStub<T extends RepairableToolCall>(
  toolCall: T,
  error: unknown,
  registeredToolNames: readonly string[],
  access: SiteToolAccess,
): T | null {
  if (!NoSuchToolError.isInstance(error)) return null;
  // No stub in this lane (the project lane, or a lane whose map covers the prompt): nothing to repair onto.
  if (!registeredToolNames.includes(UNAVAILABLE_TOOL_STUB)) return null;
  const toolName = toolCall.toolName;
  // A made-up name and a retired workflow-tier name (e.g. submitLoadProfile) stay unrepaired.
  if (!isAdvertisableTool(toolName)) return null;
  // The site would not offer it even after sign-in and a project, so promising it would be false.
  if (!isToolEnabled(toolName, access)) return null;
  return {
    ...toolCall,
    toolName: UNAVAILABLE_TOOL_STUB,
    input: JSON.stringify({ toolName }),
  };
}
