/**
 * EBATT-362 drift guard: row 19's owning runtime test must target a route that
 * can actually render the battery picker.
 *
 * `e2e/ebatt-331-battery-to-studio.runtime.spec.ts` `[S2-1]` navigated to
 * `/tools?tab=battery` and then clicked a `Select Battery Model` button that
 * cannot exist in that document: `src/app/tools/page.tsx` is a static link-card
 * landing page that reads no `searchParams` and imports no calculator, so the
 * affordance could never appear and the click auto-waited until the whole 120s
 * test budget was gone — on every suite run, for zero signal. That is registry
 * row 19 (`docs/test-plans/EBATT-347-runtime-acceptance-rebaseline.md:133`);
 * the static proof is EBATT-354 §3 H3
 * (`docs/test-plans/EBATT-354-a2-affordance-diagnosis.md:106`).
 *
 * This guard turns that root cause into a standing assertion so the dead route
 * cannot silently return.
 *
 * Static-source only: `readFileSync` + regex, no network, no D1, no Playwright —
 * the same convention as `src/__tests__/scripts/seed-doc-register-shape.test.ts`
 * and the sibling guard in this directory.
 *
 * SCOPE — ONE EXPLICIT FILE, never a glob over `e2e/**`. Two files legitimately
 * carry the dead route and a broadened scan would go permanently red on them:
 * `e2e/fixtures/ebatt-354-probe-rows.ts:187` and
 * `e2e/ebatt-354-a2-cluster-probe.runtime.spec.ts`. The A2 cluster probe
 * reproduces each owning test's journey VERBATIM so it measures the same system
 * the matrix measured; probing a fixed-up journey would prove nothing about the
 * cluster (EBATT-362 spec §2.6). Naming one file also fails loudly if that file
 * is renamed, which is the correct behaviour for a drift guard.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const REPO_ROOT = process.cwd();

/** The one file this guard owns. See the SCOPE note above before widening it. */
const SPEC_PATH = "e2e/ebatt-331-battery-to-studio.runtime.spec.ts";

/** The landing page that never renders a calculator — the defect being guarded. */
const DEAD_ROUTE = "/tools?tab=";

/** The route whose `page.tsx` renders `IEEE485SizingCalculator` (`:97`). */
const LIVE_ROUTE = "/tools/ieee-485-battery-sizing";

const CALC_PATH_DECL = /^const CALC_PATH = "([^"]+)";$/m;

const source = readFileSync(join(REPO_ROOT, SPEC_PATH), "utf8");

describe("EBATT-362: row 19's owning test targets a route that renders the picker", () => {
  it("declares CALC_PATH as the IEEE 485 calculator route", () => {
    const match = source.match(CALC_PATH_DECL);
    expect(
      match,
      `${SPEC_PATH} must declare a single string CALC_PATH`,
    ).not.toBeNull();
    expect(match![1]).toBe(LIVE_ROUTE);
  });

  it("never references the dead /tools?tab= route in executable code", () => {
    // Strip block comments FIRST, then assert. The route-correction header in
    // the spec file names the dead route in order to EXPLAIN it, so asserting
    // over raw source would fail on an honest comment — that is EBATT-361
    // correction C1, inverted and avoided here. Stripping `/* ... */` is
    // sufficient and safe; stripping `//` to end-of-line would corrupt any
    // `https://` literal, so it is deliberately not done.
    //
    // COUPLING: this is why that header must stay a BLOCK comment. Reformatting
    // it to `//` lines turns this test red on a truthful comment.
    const executableCode = source.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(
      executableCode,
      `no executable line of ${SPEC_PATH} may reference the dead route ${DEAD_ROUTE}`,
    ).not.toContain(DEAD_ROUTE);
  });

  it("points at a route directory that actually exists", () => {
    const route = source.match(CALC_PATH_DECL)![1];
    const routeDir = join(
      REPO_ROOT,
      "src/app",
      route.replace(/^\//, "").split("?")[0],
    );
    expect(
      existsSync(join(routeDir, "page.tsx")),
      `${route} has no page.tsx under src/app`,
    ).toBe(true);
  });
});
