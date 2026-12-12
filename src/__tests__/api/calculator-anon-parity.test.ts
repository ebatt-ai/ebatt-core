/**
 * Parity guard: every calculate route a calculator UI calls behind
 * `shouldGateCalculation()` MUST use `authenticateRequestAllowAnon`
 * (EBATT-478 Sprint 1, SPEC §5 / §9.1).
 *
 * A route that offers client-side free uses and server-side auth-only is the
 * EBATT-478 defect itself: the UI promises three free calculations and the
 * server 401s the first one.
 *
 * This is a node-environment vitest source-text guard, NOT Worker code. `fs` is
 * legal here — the worker constraint guard only scans
 * `src/app/**\/{route,middleware}.ts` and `server-only` modules
 * (scripts/worker-constraint-guard.ts). Keep this file out of any `server-only`
 * import chain.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

const CLIENT_GATED_ROUTES = [
  "src/app/api/v1/calculate/ieee485/route.ts",
  "src/app/api/v1/calculate/h2-venting/route.ts",
];

/**
 * FALSIFIABILITY (SPEC §9.1, EBATT-468 precedent): `authenticateRequestAllowAnon`
 * *contains* `authenticateRequest` as a prefix, so a naive
 * `source.includes("authenticateRequest")` matches the BROKEN state and the
 * guard can never go red. Match the full identifier on a word boundary instead.
 */
export function usesAnonAuth(source: string): boolean {
  return /\bauthenticateRequestAllowAnon\b/.test(source);
}

function readRoute(relPath: string): string {
  return readFileSync(resolve(process.cwd(), relPath), "utf8");
}

describe("calculator anonymous-auth parity guard (EBATT-478)", () => {
  it.each(CLIENT_GATED_ROUTES)(
    "%s exists on disk (a rename must turn this guard red, not vacuously green)",
    (relPath) => {
      expect(existsSync(resolve(process.cwd(), relPath))).toBe(true);
    },
  );

  it.each(CLIENT_GATED_ROUTES)("%s uses authenticateRequestAllowAnon", (relPath) => {
    expect(usesAnonAuth(readRoute(relPath))).toBe(true);
  });

  describe("the predicate is falsifiable", () => {
    it("reports a violation for a route that uses only authenticateRequest", () => {
      // This is the exact pre-EBATT-478 h2-venting source line. A guard that
      // passes this string is not a guard.
      expect(
        usesAnonAuth("const auth = await authenticateRequest(request, env);"),
      ).toBe(false);
    });

    it("reports a violation for the bare import form too", () => {
      expect(
        usesAnonAuth(
          'import { authenticateRequest } from "@/lib/api/auth-middleware";',
        ),
      ).toBe(false);
    });

    it("matches the real call form", () => {
      expect(
        usesAnonAuth("const auth = await authenticateRequestAllowAnon(request, env);"),
      ).toBe(true);
    });
  });
});
