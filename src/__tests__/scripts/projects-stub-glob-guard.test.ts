/**
 * EBATT-368 Sprint 7 guard: every `page.route` stub for the projects
 * COLLECTION path must end in `*`, or it silently misses the URL the app
 * actually requests.
 *
 * What broke (registry row 18): the attach-project modal loads its list via
 * `listProjects({ limit: 50 })` (`AttachToProjectModal.tsx:59` ->
 * `ProjectContextProvider.tsx:281`), which issues
 * `GET /api/v1/projects?limit=50`. The stub was registered as
 * `**\/api/v1/projects`, and Playwright anchors a glob against the WHOLE url —
 * so a pattern ending at `projects` cannot absorb `?limit=50`. Verified against
 * `playwright-core@1.59.1`'s own `urlMatches`: that pair is `false`, and
 * `**\/api/v1/projects*` is `true`. The unmatched request fell through to the
 * real route, which 401s an unforged session; `listProjects` swallows any
 * non-2xx and returns `[]` (`ProjectContextProvider.tsx:287`), so the modal
 * rendered its empty state "No projects yet — create one." The modal has no
 * loading state, so an empty list and a pending fetch look identical — which is
 * why this cost the full 60 s `attach-project-row` timeout instead of an error.
 *
 * Single `*`, never `**`: a single `*` does not cross `/`, so
 * `**\/api/v1/projects*` leaves `/api/v1/projects/{id}` to the sibling
 * `**\/api/v1/projects/*` stub (case 4). A trailing `**` WOULD swallow `/{id}`
 * and, because Playwright gives precedence to the last-registered matching
 * route, would make the two stubs' relative registration order load-bearing.
 *
 * Case 5 guards the REASON rather than only the remedy: if the app ever stops
 * sending a query string on the collection fetch, this guard should be revisited
 * rather than kept forever on a rationale that no longer holds.
 *
 * Static-source only: `readFileSync` + regex, no TS parser, no browser and no
 * network — the sibling convention (`playwright-sw-block-guard.test.ts:31-33`,
 * `failure-context-visibility-guard.test.ts:24-26`). Every assertion matches on
 * CONTENT and reports `file:line`, never a line number as input: a guard that
 * only says "false" costs a dispatch to re-find the offender.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const E2E_DIR = join(ROOT, "e2e");

/** The three files that stub the projects collection today (content-checked). */
const KNOWN_SITES = [
  "e2e/ebatt-330-dcsc-persistence.runtime.spec.ts",
  "e2e/ebatt-328-save-chip.runtime.spec.ts",
  "e2e/fixtures/ebatt-354-probe-stubs.ts",
];

const COLLECTION_GLOB = '"**/api/v1/projects*"';
const SIBLING_ID_GLOB = '"**/api/v1/projects/*"';

function readFileOrFail(path: string, what: string): string {
  // Fail loudly rather than silently passing on a renamed/removed file.
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

/** Every `.ts` file under `e2e/`, recursively. */
function e2eSourceFiles(dir: string = E2E_DIR): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) return e2eSourceFiles(full);
    return entry.isFile() && entry.name.endsWith(".ts") ? [full] : [];
  });
}

/**
 * Lines matching `pattern`, as `file:line  text` locations.
 *
 * Comment lines are stripped before matching. That is load-bearing, not
 * cosmetic: the fix site carries a long explanatory comment quoting the very
 * bare glob these cases forbid, so an unstripped scan would report the
 * explanation as the offender.
 */
function locate(pattern: RegExp): string[] {
  return e2eSourceFiles().flatMap((file) =>
    readFileSync(file, "utf-8")
      .split("\n")
      .map((text, i) => ({ text, line: i + 1 }))
      .filter(({ text }) => {
        const t = text.trim();
        return !t.startsWith("//") && !t.startsWith("*") && pattern.test(text);
      })
      .map(({ text, line }) => `${relative(ROOT, file)}:${line}  ${text.trim()}`),
  );
}

/** A route glob string literal — double-quote, single-quote or template. */
const ROUTE_GLOB = /(?:page|context)\.route\(\s*(["'`])([^"'`]+)\1/g;

describe("e2e projects-collection stubs must match a query string (EBATT-368)", () => {
  it("has no bare `**/api/v1/projects` route glob left anywhere under e2e/", () => {
    // The closing quote immediately after `projects` is the defect: no `*`.
    const offenders = locate(
      /(?:page|context)\.route\(\s*["'`]\*\*\/api\/v1\/projects["'`]/,
    );
    expect(
      offenders,
      `bare projects-collection glob (misses \`?limit=50\`) at:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });

  it("uses the trailing-* glob at all three known stub sites", () => {
    for (const site of KNOWN_SITES) {
      const text = readFileOrFail(join(ROOT, site), site);
      expect(
        text,
        `${site} no longer registers ${COLLECTION_GLOB} — row 18's fix is gone`,
      ).toContain(`route(${COLLECTION_GLOB}`);
    }
  });

  it("ends every projects-collection route glob in e2e/ with a single *", () => {
    // General contract, not a whitelist: a NEW spec that stubs the collection
    // path inherits the requirement without editing this guard.
    const violations: string[] = [];
    for (const file of e2eSourceFiles()) {
      const lines = readFileSync(file, "utf-8").split("\n");
      lines.forEach((text, i) => {
        const t = text.trim();
        if (t.startsWith("//") || t.startsWith("*")) return;
        for (const [, , glob] of text.matchAll(ROUTE_GLOB)) {
          // Collection path only: `/api/v1/projects` with no further segment.
          if (!glob.includes("/api/v1/projects")) continue;
          if (glob.includes("/api/v1/projects/")) continue;
          if (glob.endsWith("*") && !glob.endsWith("**")) continue;
          violations.push(
            `${relative(ROOT, file)}:${i + 1}  ${glob} (must end in a single \`*\`)`,
          );
        }
      });
    }
    expect(violations, `projects-collection globs:\n${violations.join("\n")}`).toEqual(
      [],
    );
  });

  it("leaves the sibling /{id} globs untouched", () => {
    // The GET(activate)/PATCH(persist) split rides on `**/api/v1/projects/*`.
    // Phase 1 must not absorb it: that is why the fix is `*` and not `**`.
    for (const site of KNOWN_SITES) {
      const text = readFileOrFail(join(ROOT, site), site);
      expect(
        text,
        `${site} lost its ${SIBLING_ID_GLOB} stub — the /{id} split is broken`,
      ).toContain(`route(${SIBLING_ID_GLOB}`);
    }
  });

  it("confirms the reason for the trailing * still holds", () => {
    // If either half stops being true, the app no longer sends a query string
    // on the collection fetch and this guard should be REVISITED, not kept.
    const provider = readFileOrFail(
      join(ROOT, "src/contexts/ProjectContextProvider.tsx"),
      "src/contexts/ProjectContextProvider.tsx",
    );
    expect(
      provider,
      "listProjects no longer builds `/api/v1/projects?${qs}` — revisit this guard",
    ).toContain("`/api/v1/projects?${qs}`");
    expect(
      provider,
      "listProjects no longer sets a `limit` param — revisit this guard",
    ).toMatch(/params\.set\("limit",/);

    const modal = readFileOrFail(
      join(ROOT, "src/components/projects/AttachToProjectModal.tsx"),
      "src/components/projects/AttachToProjectModal.tsx",
    );
    expect(
      modal,
      "the attach modal no longer requests a limited page — revisit this guard",
    ).toMatch(/listProjects\(\{\s*limit:/);
  });
});
