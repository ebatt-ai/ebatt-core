/**
 * EBATT-368 Sprint 6 guard: the runtime-acceptance config must block Service
 * Workers, or every `page.route` stub in the suite is silently bypassable.
 *
 * What broke: the app registers `/sw.js` from its only root layout
 * (`src/app/layout.tsx:108` -> `ServiceWorkerRegistration.tsx:9`). That SW
 * `skipWaiting()`s on install and `clients.claim()`s on activate
 * (`public/sw.js:27,41`), taking control of the ALREADY-OPEN page with no
 * reload, then answers every same-origin GET under `/api/` from its own scope
 * (`public/sw.js:56-57,101-103`). Playwright's `page.route()` does not intercept
 * Service-Worker-issued requests, so a stub that races the SW's activation is
 * bypassed and the test silently hits the real route.
 *
 * That is a RACE, which is why the header and DCSC disagreed on one page:
 * `useAdminAuth` probes at initial hydration (pre-claim, gets the stub — hence
 * `e2e@example.com` in the ARIA snapshot) while `CosmicDcSystemConfigurator` is
 * `dynamic(…, { ssr: false })` and mounts post-claim, so its probe reaches the
 * real `/api/auth/check`, which answers an anonymous caller `200
 * {authenticated:false}` and pins the gate closed (registry rows 11/18).
 *
 * Case 6 guards the REASON rather than only the remedy: if the app ever stops
 * registering a SW or stops intercepting `/api/`, this guard should be revisited
 * rather than the block kept forever on a rationale that no longer holds.
 *
 * EBATT-538 (D7) narrowed the worker: it no longer answers `/api/` or RSC requests,
 * so they now reach `page.route` directly and the `/api/` half of the account above
 * is history. It still claims open pages and answers NAVIGATIONS from its own scope,
 * which `page.route` cannot see, so case 6 now pins that branch and the block stays.
 *
 * Static-source only: `readFileSync` + regex, no TS parser and no network — the
 * sibling convention (`failure-context-visibility-guard.test.ts:24-26`,
 * `runtime-results-visibility-guard.test.ts:15-17`). Every assertion matches on
 * CONTENT, never line number: `P10`/`P11`/`P19` all edit this same config.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const CONFIG = join(process.cwd(), "playwright.preview.config.ts");
const LAYOUT = join(process.cwd(), "src/app/layout.tsx");
const SERVICE_WORKER = join(process.cwd(), "public/sw.js");

function readFileOrFail(path: string, what: string): string {
  // Fail loudly rather than silently passing on a renamed/removed file.
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

const lines = readFileOrFail(
  CONFIG,
  "playwright.preview.config.ts",
).split("\n");
const text = lines.join("\n");

/**
 * The TOP-LEVEL `use:` block's text, comment lines removed.
 *
 * Anchored on two-space indentation with the brace opening the line, which is
 * what separates it from the per-project `use:` inside `projects:` (six spaces,
 * single line: `use: { ...devices["Desktop Chrome"] },`). The count is asserted
 * exactly 1 so a future refactor that introduces a second top-level-shaped block
 * fails here instead of resolving to whichever came first.
 *
 * Comment stripping is load-bearing, not cosmetic: the block carries a long
 * explanatory comment naming the very files and symbols these cases assert, so
 * an unstripped block could satisfy case 1 with prose while the OPTION was gone.
 */
function topLevelUseBlock(): string {
  const OPEN = /^ {2}use: \{$/;
  const CLOSE = /^ {2}\},$/;
  const opens = lines.filter((line) => OPEN.test(line));
  expect(
    opens,
    "expected exactly one top-level `use: {` block in playwright.preview.config.ts",
  ).toHaveLength(1);
  const start = lines.findIndex((line) => OPEN.test(line));
  let end = start + 1;
  while (end < lines.length && !CLOSE.test(lines[end])) end += 1;
  expect(end, "the top-level `use:` block is never closed").toBeLessThan(
    lines.length,
  );
  return lines
    .slice(start, end)
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

describe("playwright.preview.config: Service Workers must be blocked (EBATT-368)", () => {
  it("sets serviceWorkers: block inside the top-level use: block", () => {
    const block = topLevelUseBlock();
    // The option, not a mention of it — comments are already stripped above.
    expect(
      block,
      'serviceWorkers: "block" is not set in the top-level use: block',
    ).toMatch(/^\s+serviceWorkers:\s*"block",?$/m);
    expect(block).not.toMatch(/serviceWorkers:\s*"allow"/);
  });

  it("leaves P19's and Sprint 1's use: guarantees in place", () => {
    // Phase 1 must ADD an option, not displace the ones the suite already
    // depends on: `baseURL` resolves every relative goto, and the trace and
    // screenshot settings are what put failure evidence in the artifact tree
    // that `failure-context-visibility-guard.test.ts` keeps uploadable.
    const block = topLevelUseBlock();
    expect(block).toMatch(/^\s+baseURL,?$/m);
    expect(block).toMatch(/^\s+trace:\s*"on-first-retry",?$/m);
    expect(block).toMatch(/^\s+screenshot:\s*"only-on-failure",?$/m);
  });

  it("keeps the determinism settings spec 2.6 reasons from", () => {
    // Spec §2.6 reads the board on the assumption that a row's verdict is a
    // single un-retried serial execution. Any of these three changing silently
    // invalidates that reading, so they are pinned alongside the SW block.
    expect(text).toMatch(/^ {2}retries:\s*0,$/m);
    expect(text).toMatch(/^ {2}fullyParallel:\s*false,$/m);
    expect(text).toMatch(/^ {2}workers:\s*1,$/m);
  });

  it("still writes the JSON report the EBATT-347 classifier reads", () => {
    // `e2e-results/runtime-results.json` is the classifier's input path; a
    // rename here voids the whole 26-row registry rather than one row.
    expect(text).toMatch(
      /\["json",\s*\{\s*outputFile:\s*"e2e-results\/runtime-results\.json"\s*\}\]/,
    );
  });

  it("keeps webServer conditional so a dispatch cannot start a preview", () => {
    // Spec §7 / #333: standing a preview up inside an agent dispatch is the
    // false-halt this config's external mode exists to avoid. `webServer` must
    // appear ONLY inside the `EXTERNAL_BASE_URL ? {} : { … }` spread, so setting
    // E2E_PREVIEW_BASE_URL provably starts no server.
    expect(text).toMatch(
      /\.\.\.\(EXTERNAL_BASE_URL\s*\n\s*\?\s*\{\}\s*\n\s*:\s*\{/,
    );
    const webServerLines = lines.filter(
      (line) => !line.trim().startsWith("//") && /^\s*webServer:/.test(line),
    );
    expect(
      webServerLines,
      "webServer must be declared exactly once, inside the conditional spread",
    ).toHaveLength(1);
    expect(text).toMatch(
      /const EXTERNAL_BASE_URL = process\.env\.E2E_PREVIEW_BASE_URL;/,
    );
  });

  it("confirms the reason for the block still holds", () => {
    // If either half of this stops being true, the block is no longer justified
    // by this rationale and this guard should be REVISITED — not silently kept.
    const layout = readFileOrFail(LAYOUT, "src/app/layout.tsx");
    expect(
      layout,
      "the root layout no longer registers a Service Worker — revisit this guard",
    ).toMatch(/<ServiceWorkerRegistration\s*\/>/);

    // EBATT-538: navigations, not /api/, are what the worker still answers itself.
    const sw = readFileOrFail(SERVICE_WORKER, "public/sw.js");
    expect(
      sw,
      "public/sw.js no longer answers navigations — revisit this guard",
    ).toMatch(/request\.mode === 'navigate'/);
    expect(sw).toMatch(/respondWith\(navigationHandler\(request\)\)/);
    // The claim+clean pair is what makes the bypass a RACE rather than a
    // reload-scoped effect: the SW takes over a page that is already open.
    expect(sw).toMatch(/self\.skipWaiting\(\)/);
    expect(sw).toMatch(/self\.clients\.claim\(\)/);
  });
});
