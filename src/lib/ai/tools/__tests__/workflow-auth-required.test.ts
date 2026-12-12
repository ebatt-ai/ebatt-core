/**
 * EBATT-277 Sprint 1 (closes #241) — unit tests for the structured
 * authRequired signal on the unauthenticated workflow/resume tool path.
 *
 * Proves the empty-userId guards short-circuit BEFORE any DB access (the DB
 * binding throws on any property access), and that buildAuthRequiredResult
 * returns the documented shape.
 */
import { describe, it, expect, vi } from "vitest";
import {
  buildAuthRequiredResult,
  AUTH_REQUIRED_MESSAGE,
  SIGN_IN_URL,
} from "../auth-required";
import { createWorkflowResumeTools } from "../workflow-resume-tools";
import { createWorkflowProjectTools } from "../workflow-project-tools";
import type { AIEnv } from "../../provider";
import { getActiveWorkflow } from "@/lib/project-workflow/queries";

// workflow-project-tools pulls in step-executors -> calculation-tools, which
// imports `server-only` (a build-time guard that throws in a non-RSC graph).
// Neutralise it so the factory modules import under vitest's node environment.
vi.mock("server-only", () => ({}));

// Mock the query module so case 3 (non-empty userId) reaches the DB path
// without a live D1 binding. Cases 1/2 must NOT touch these — the throwing DB
// stub below proves the guard short-circuits first.
vi.mock("@/lib/project-workflow/queries", () => ({
  getActiveWorkflow: vi.fn(),
  createProjectWorkflow: vi.fn(),
}));

// A DB binding that throws on ANY property access. If a guard fails to
// short-circuit, the tool will reach env.DB and this throws — making the
// short-circuit assertion falsifiable.
const throwingDB = new Proxy(
  {},
  {
    get() {
      throw new Error("env.DB must not be accessed when userId is empty");
    },
  },
) as AIEnv["DB"];

const throwingEnv = {
  ANTHROPIC_API_KEY: "test-key",
  DB: throwingDB,
} as AIEnv;

const execOpts = {
  toolCallId: "call-1",
  messages: [] as never[],
  abortSignal: undefined as unknown as AbortSignal,
};

describe("EBATT-277 authRequired signal (Sprint 1)", () => {
  it("checkActiveWorkflow with empty userId returns authRequired and never touches env.DB", async () => {
    const tools = createWorkflowResumeTools(throwingEnv, "");
    const result = await tools.checkActiveWorkflow.execute!({}, execOpts);

    expect(result).toEqual({
      authRequired: true,
      message: AUTH_REQUIRED_MESSAGE,
      signInUrl: SIGN_IN_URL,
      blockedAction: "resume your project",
    });
    expect(getActiveWorkflow).not.toHaveBeenCalled();
  });

  it("runProjectWorkflow with empty userId returns authRequired (not a throw)", async () => {
    const tools = createWorkflowProjectTools(throwingEnv, "");
    const result = await tools.runProjectWorkflow.execute!(
      {
        batteryId: "bat-1",
        batterySource: "catalog",
        requirements: {},
      },
      execOpts,
    );

    expect(result).toMatchObject({
      authRequired: true,
      signInUrl: SIGN_IN_URL,
      blockedAction: "start a project workflow",
    });
  });

  it("with a non-empty userId the guard is skipped and the DB path is reached", async () => {
    vi.mocked(getActiveWorkflow).mockResolvedValueOnce(null);
    // Benign env.DB sentinel so the (now reached) query path does not hit the
    // throwing proxy.
    const env = { ANTHROPIC_API_KEY: "test-key", DB: {} as AIEnv["DB"] } as AIEnv;
    const tools = createWorkflowResumeTools(env, "user-123");
    const result = (await tools.checkActiveWorkflow.execute!({}, execOpts)) as {
      authRequired?: unknown;
      hasActiveWorkflow?: boolean;
    };

    expect(getActiveWorkflow).toHaveBeenCalledWith(env.DB, "user-123");
    expect(result.authRequired).toBeUndefined();
    expect(result.hasActiveWorkflow).toBe(false);
  });

  it("buildAuthRequiredResult returns the documented shape", () => {
    expect(buildAuthRequiredResult("resume your project")).toEqual({
      authRequired: true,
      message: AUTH_REQUIRED_MESSAGE,
      signInUrl: SIGN_IN_URL,
      blockedAction: "resume your project",
    });
  });
});
