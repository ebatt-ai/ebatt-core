/**
 * Shared structured "authentication required" signal for workflow/resume tools
 * (EBATT-277, closes #241).
 *
 * When an unauthenticated (anon, EBATT-216) caller reaches a tool that needs a
 * session, the tool returns this structured result instead of throwing or being
 * unavailable. The client card router (Sprint 2) and the model key off the
 * `authRequired` discriminant to surface a sign-in prompt.
 *
 * Pure TS, imports nothing — Workers-safe by construction and free of any
 * circular-import risk with the tool factories that import it.
 */

/** Path to the sign-in surface (src/app/auth/login). */
export const SIGN_IN_URL = "/auth/login";

export const AUTH_REQUIRED_MESSAGE =
  "It looks like you're not signed in. Please sign in or create an account to resume your project.";

/** Structured result a workflow/resume tool returns when there is no session. */
export interface AuthRequiredResult {
  /** Discriminant the client card router and the model key off. */
  authRequired: true;
  /** Friendly, model-surfaceable message. */
  message: string;
  /** Relative sign-in link for the card CTA. */
  signInUrl: string;
  /** Short label of the action that needed a session (e.g. "resume your project"). */
  blockedAction: string;
}

export function buildAuthRequiredResult(blockedAction: string): AuthRequiredResult {
  return {
    authRequired: true,
    message: AUTH_REQUIRED_MESSAGE,
    signInUrl: SIGN_IN_URL,
    blockedAction,
  };
}

/**
 * The single "this project is not available to you" value (EBATT-499, AC#2).
 *
 * Returned for BOTH conditions, deliberately:
 *   1. the project id does not exist, and
 *   2. the project exists but the caller does not own it.
 *
 * It is named "not found" rather than "denied" because the name is the
 * guardrail: a value called `denied` invites a future contributor to add a
 * reason field, and one distinguishing byte re-opens the enumeration oracle
 * AC#2 closes. There is no denial-specific variant to reach for.
 *
 * The literal matches what project-context-tools.ts:171 already returns, so
 * adopting it there is output-preserving. NOTE: design-tools.ts:359 returns a
 * DIFFERENT literal ("Project not found." — trailing period, no projectId);
 * adopting this constant there is a behaviour change and is P02-P12's call,
 * not an accident to make silently.
 *
 * NOT interchangeable with buildAuthRequiredResult above: that one is for an
 * UNAUTHENTICATED caller and renders a sign-in card. Returning it to an
 * authenticated non-owner discloses that the project exists.
 */
export const PROJECT_NOT_FOUND_MESSAGE = "Project not found";

export interface ProjectNotFoundResult {
  /** Always the shared literal — no denial-specific variant exists. */
  error: typeof PROJECT_NOT_FOUND_MESSAGE;
  /** Echoed back so the model can name the id it could not reach. */
  projectId: string;
}

export function buildProjectNotFoundResult(projectId: string): ProjectNotFoundResult {
  return { error: PROJECT_NOT_FOUND_MESSAGE, projectId };
}

/**
 * The single "this workflow is not available to you" value for the eight
 * legacy workflow tools (EBATT-508, PRD AC#2).
 *
 * Returned for BOTH conditions, deliberately:
 *   1. the workflow id does not exist, and
 *   2. it exists but the caller does not own its project.
 *
 * Indistinguishability here is structural, not a matched pair of strings: the
 * ownership gate runs BEFORE the orchestrator, and its resolving JOIN returns
 * no row in either case, so both exit through this one value. The
 * orchestrator's own `Workflow ${id} not found` (orchestrator.ts:103, :217,
 * :253, :291) becomes unreachable from these tools — which is the point, because it
 * names the id and would otherwise be an enumeration oracle.
 *
 * SEPARATE from PROJECT_NOT_FOUND_MESSAGE above rather than reusing it: these
 * tools are keyed on a workflow id, and echoing a `wf_*` id back under a
 * `projectId` key would mislabel it for the model. Both are "not found" values
 * with no denial-specific variant; neither has a reason field and neither
 * should acquire one.
 */
export const WORKFLOW_NOT_FOUND_MESSAGE = "Workflow not found";

export interface WorkflowNotFoundResult {
  /** Always the shared literal — no denial-specific variant exists. */
  error: typeof WORKFLOW_NOT_FOUND_MESSAGE;
  /** Echoed back so the model can name the workflow id it could not reach. */
  workflowId: string;
}

export function buildWorkflowNotFoundResult(workflowId: string): WorkflowNotFoundResult {
  return { error: WORKFLOW_NOT_FOUND_MESSAGE, workflowId };
}
