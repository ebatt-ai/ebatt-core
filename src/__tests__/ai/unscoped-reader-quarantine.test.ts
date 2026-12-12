/**
 * EBATT-530 Sprint 1 — quarantine of three unscoped readers.
 *
 * getProjectKnowledge, listProjectKnowledge and getProjectEvents take a project
 * id but bind no user. EBATT-503 §4, EBATT-512 §4 and EBATT-513 §9 removed their
 * last production callers and handed the remaining definitions to this sweep.
 * They are KEPT only because tests use them: deleting them would delete tests,
 * which the programme forbids.
 *
 * A Q1 failure means a production module started calling one again. Call
 * getProjectKnowledgeForUser / listProjectKnowledgeForUser
 * (package-queries.ts:441, :466) or scope a new sibling. Never add the caller
 * to an allowlist.
 */
import { describe, it, expect } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const QUARANTINED: Readonly<Record<string, string>> = {
  getProjectKnowledge: "src/lib/design-package/package-queries.ts",
  listProjectKnowledge: "src/lib/design-package/package-queries.ts",
  getProjectEvents: "src/lib/doc-register/queries.ts",
};

/** Guards against a cwd/path bug that makes the scan return nothing and pass. */
const MIN_PRODUCTION_SOURCES = 100;

function productionSources(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = join(dir, e.name);
    if (e.isDirectory()) return e.name === "__tests__" ? [] : productionSources(p);
    return /\.tsx?$/.test(e.name) && !/\.test\.tsx?$/.test(e.name) ? [p] : [];
  });
}

describe("EBATT-530 unscoped reader quarantine", () => {
  it("Q1 no production module calls an unscoped reader that EBATT-503/512/513 left for this sweep", () => {
    const hits = productionSources("src").flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return Object.entries(QUARANTINED).flatMap(([fn, home]) =>
        [...text.matchAll(new RegExp(`\\b${fn}\\s*\\(`, "g"))]
          .filter((m) => !(file === home && /export async function\s*$/.test(text.slice(0, m.index))))
          .map((m) => `${file}:${text.slice(0, m.index).split("\n").length} calls ${fn}`),
      );
    });
    expect(hits, "These readers bind no user. Call the *ForUser sibling (package-queries.ts:441, :466) or scope a new one.").toEqual([]);
  });

  it("Q2 each quarantined reader is still defined at its recorded home", () => {
    for (const [fn, home] of Object.entries(QUARANTINED)) {
      expect(readFileSync(home, "utf8"), `${fn} moved or was renamed; update QUARANTINED`).toMatch(
        new RegExp(`export async function ${fn}\\s*\\(`),
      );
    }
  });

  it("Q3 the scan is non-vacuous", () => {
    const sources = productionSources("src");
    expect(sources.length).toBeGreaterThan(MIN_PRODUCTION_SOURCES);
    expect(sources).toContain("src/lib/design-package/package-queries.ts");
  });
});
