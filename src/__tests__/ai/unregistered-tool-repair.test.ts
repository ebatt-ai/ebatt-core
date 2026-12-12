/**
 * #2300 attempt 4 — repair of unregistered tool calls onto the one stub. Real `ai` module
 * (so `NoSuchToolError.isInstance` is the production check), synthetic data only.
 */
import { describe, it, expect, vi } from "vitest";
import { InvalidToolInputError, NoSuchToolError } from "ai";

// The tools barrel pulls in server-only modules — no-op it in the test runner.
vi.mock("server-only", () => ({}));

import {
  UNAVAILABLE_TOOL_STUB,
  repairToUnavailableStub,
  unavailableToolResult,
  unavailableToolStub,
} from "@/lib/ai/unregistered-tool-repair";
import type { SiteToolAccess } from "@/lib/ai/tool-manifest";

const OPERATOR: SiteToolAccess = { kind: "operator" };
const WITH_STUB = [UNAVAILABLE_TOOL_STUB, "searchBatteries"];
const CALL = { type: "tool-call", toolCallId: "call-1", toolName: "assessDesignRisk", input: "{}" };

describe("#2300 attempt 4 — repairToUnavailableStub", () => {
  it("repairs an unregistered manifest tool onto the stub, keeping the id and passing the name", () => {
    const repaired = repairToUnavailableStub(
      CALL,
      new NoSuchToolError({ toolName: "assessDesignRisk" }),
      WITH_STUB,
      OPERATOR,
    );
    expect(repaired).not.toBeNull();
    expect(repaired?.toolName).toBe(UNAVAILABLE_TOOL_STUB);
    expect(JSON.parse(repaired?.input ?? "")).toEqual({ toolName: "assessDesignRisk" });
    expect(repaired?.toolCallId).toBe("call-1");
  });

  it("does not repair a name that is not in the manifest vocabulary", () => {
    expect(
      repairToUnavailableStub(
        { ...CALL, toolName: "notARealTool" },
        new NoSuchToolError({ toolName: "notARealTool" }),
        WITH_STUB,
        OPERATOR,
      ),
    ).toBeNull();
  });

  it("does not repair a retired workflow-tier name (submitLoadProfile)", () => {
    expect(
      repairToUnavailableStub(
        { ...CALL, toolName: "submitLoadProfile" },
        new NoSuchToolError({ toolName: "submitLoadProfile" }),
        WITH_STUB,
        OPERATOR,
      ),
    ).toBeNull();
  });

  it("does not repair an InvalidToolInputError (genuine model errors still surface)", () => {
    expect(
      repairToUnavailableStub(
        CALL,
        new InvalidToolInputError({
          toolName: "assessDesignRisk",
          toolInput: "{",
          cause: new Error("bad json"),
        }),
        WITH_STUB,
        OPERATOR,
      ),
    ).toBeNull();
  });

  it("does not repair in a lane that does not register the stub", () => {
    expect(
      repairToUnavailableStub(
        CALL,
        new NoSuchToolError({ toolName: "assessDesignRisk" }),
        ["searchBatteries"],
        OPERATOR,
      ),
    ).toBeNull();
  });

  it("does not promise a tool the site itself would not expose after sign-in", () => {
    expect(
      repairToUnavailableStub(
        { ...CALL, toolName: "estimateSystemCost" },
        new NoSuchToolError({ toolName: "estimateSystemCost" }),
        WITH_STUB,
        { kind: "org", capabilities: ["C1", "C2", "C3", "C5", "C6"] },
      ),
    ).toBeNull();
  });
});

describe("#2300 attempt 4 — unavailableToolResult and the stub", () => {
  it("gives an anonymous caller the sign-in card value naming the tool", () => {
    const result = unavailableToolResult("anon", "assessDesignRisk");
    expect(result).toMatchObject({
      authRequired: true,
      signInUrl: "/auth/login",
      blockedAction: "use assessDesignRisk",
    });
    expect(result.message).toContain("assessDesignRisk");
    expect(result.message).toContain("Sign in");
  });

  it("gives a signed-in caller without a project an explicit NOT DONE result", () => {
    const result = unavailableToolResult("signedIn", "assessDesignRisk");
    expect(result).toMatchObject({
      projectRequired: true,
      success: false,
      blockedAction: "use assessDesignRisk",
    });
    expect(result.message).toContain("assessDesignRisk");
    expect(result).not.toHaveProperty("error");
  });

  it("builds the stub with the lane's result and the original name as input", async () => {
    const stub = unavailableToolStub("anon");
    expect(stub.description).toContain("Never call this tool directly");
    const executed = await stub.execute?.({ toolName: "assessDesignRisk" }, {
      toolCallId: "call-1",
      messages: [],
    });
    expect(executed).toMatchObject({ authRequired: true });
  });
});
