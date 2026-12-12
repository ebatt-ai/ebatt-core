/**
 * EBATT-374 G5–G6 — spec-source contract for the candidate-card locator scope.
 *
 * Static-source only: readFileSync + regex, no parser and no network — the
 * sibling convention (runtime-results-visibility-guard.test.ts:23-27). Node
 * environment, so no jsdom pragma and no jest-dom import.
 *
 * Split out of candidate-card-locator-scope.test.tsx under the spec's
 * pre-authorised sizing relief valve (§5, Sprint 1): the local fixtures the
 * jsdom guard needs push the aggregate past the 200-line estimate, and these two
 * cases need no DOM.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const SPEC_PATH = join(process.cwd(), "e2e/design-studio/candidate-cards.runtime.spec.ts");

// Fail loudly rather than silently passing on a renamed/removed file.
expect(existsSync(SPEC_PATH), `the runtime spec is missing (${SPEC_PATH})`).toBe(true);
const SPEC = readFileSync(SPEC_PATH, "utf-8");

describe("candidate-cards runtime spec — locator scope contract (EBATT-374 G5–G6)", () => {
  it("G5: no unscoped aria-pressed locator survives in the runtime spec", () => {
    const unscoped = SPEC.match(/page\.locator\(\s*["'`]button\[aria-pressed/g) ?? [];
    expect(unscoped, `unscoped card locators: ${unscoped.join(", ")}`).toHaveLength(0);
    expect(SPEC).toContain('[data-testid="candidate-cards"]');
  });

  it("G6: the in-page findIndex is scoped too — Playwright scoping does not reach it", () => {
    const inPage = SPEC.match(/querySelectorAll\(\s*[`"']button\[aria-pressed/g) ?? [];
    expect(inPage, "querySelectorAll must be scoped to the cards root").toHaveLength(0);
  });
});
