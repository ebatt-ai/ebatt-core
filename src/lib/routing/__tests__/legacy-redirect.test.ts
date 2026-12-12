/**
 * EBATT-255 Sprint 2 — buildRedirectQuery pure-helper param mapping.
 * Test case 5 (added by the plan): de-risks the redirect param mapping without
 * any Next.js internals — preserves incoming params, adds view/panel, drops
 * undefined, takes first-of-array.
 */
import { describe, it, expect } from "vitest";
import { buildRedirectQuery } from "../legacy-redirect";

describe("buildRedirectQuery (EBATT-255 Sprint 2)", () => {
  it("preserves projectId/intent and adds view=plan for /room-layout", () => {
    const qs = buildRedirectQuery(
      { projectId: "proj-1", intent: "design-room" },
      "plan",
      undefined,
    );
    const params = new URLSearchParams(qs.replace(/^\?/, ""));
    expect(params.get("projectId")).toBe("proj-1");
    expect(params.get("intent")).toBe("design-room");
    expect(params.get("view")).toBe("plan");
    expect(params.has("panel")).toBe(false);
  });

  it("adds panel=safety for /h2-zones", () => {
    const qs = buildRedirectQuery({ projectId: "proj-1" }, undefined, "safety");
    const params = new URLSearchParams(qs.replace(/^\?/, ""));
    expect(params.get("projectId")).toBe("proj-1");
    expect(params.get("panel")).toBe("safety");
    expect(params.has("view")).toBe(false);
  });

  it("drops undefined and takes the first of array values", () => {
    const qs = buildRedirectQuery(
      { projectId: "proj-1", preset: ["plan", "front"], gone: undefined },
      "plan",
      undefined,
    );
    const params = new URLSearchParams(qs.replace(/^\?/, ""));
    expect(params.get("preset")).toBe("plan"); // first of the array
    expect(params.has("gone")).toBe(false); // undefined dropped
  });

  it("mapped view/panel override a same-named incoming param", () => {
    const qs = buildRedirectQuery({ view: "front" }, "plan", undefined);
    const params = new URLSearchParams(qs.replace(/^\?/, ""));
    expect(params.get("view")).toBe("plan");
  });

  it("returns a bare empty string when there are no params at all", () => {
    expect(buildRedirectQuery({}, undefined, undefined)).toBe("");
  });
});
