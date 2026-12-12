/**
 * EBATT-349 Sprint 1 — unit tests for the pure `classifyAuthRedirect` classifier.
 *
 * Runs under vitest (node): vitest has no `include` and does not exclude `e2e/`,
 * so this `.test.ts` is collected; neither Playwright config matches `.test.ts`,
 * so there is no double-run. Only the pure classifier is imported — the async
 * `expectAuthLoginRedirect` wrapper needs a real Playwright `APIResponse` and is
 * exercised by the runtime probes, not here.
 */
import { describe, it, expect } from "vitest";
import { classifyAuthRedirect } from "./auth-redirect";

describe("classifyAuthRedirect", () => {
  it("accepts a raw 307 whose Location targets /auth/login", () => {
    const result = classifyAuthRedirect(
      307,
      { location: "/auth/login?returnTo=%2Fprojects%2Fabc" },
      "",
    );
    expect(result.ok).toBe(true);
  });

  it("accepts a raw 302 whose Location targets /auth/login", () => {
    const result = classifyAuthRedirect(
      302,
      { location: "/auth/login?returnTo=%2Fcredits" },
      "",
    );
    expect(result.ok).toBe(true);
  });

  it("accepts a 200 whose body carries the RSC NEXT_REDIRECT digest to /auth/login", () => {
    const body =
      "…NEXT_REDIRECT;replace;/auth/login?returnTo=%2Fprojects%2Fx;307;…";
    const result = classifyAuthRedirect(200, {}, body);
    expect(result.ok).toBe(true);
  });

  it("accepts a 200 whose body carries a meta-refresh to /auth/login", () => {
    const body =
      '<meta http-equiv="refresh" content="1;url=/auth/login?returnTo=%2Fprojects%2Fx">';
    const result = classifyAuthRedirect(200, {}, body);
    expect(result.ok).toBe(true);
  });

  it("rejects a 500 and names the never-500/503 safety property in the reason", () => {
    const result = classifyAuthRedirect(500, {}, "");
    expect(result.ok).toBe(false);
    expect(result.reason).toContain("500/503");
  });

  it("rejects a 200 that carries no login redirect marker", () => {
    const result = classifyAuthRedirect(200, {}, "<html>ordinary page</html>");
    expect(result.ok).toBe(false);
  });

  it("rejects a 307 whose Location targets some other path", () => {
    const result = classifyAuthRedirect(
      307,
      { location: "/somewhere-else" },
      "",
    );
    expect(result.ok).toBe(false);
  });
});
