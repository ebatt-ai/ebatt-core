/**
 * EBATT-687 Sprint 2 (A3, S-7): every SQL read of the product registry lives in one module.
 *
 * A production file outside `src/lib/products/` that writes `FROM products`, `JOIN brands` or
 * `FROM product_documents` bypasses `visibleProductClause` and so the one visibility rule
 * (ADR-046 decision 2; SPEC S-7). This scan is static-source only — readdir + regex, no compiler
 * API — and fails with the offending `file:line` list, not a bare boolean.
 *
 * Test files and `src/lib/products/**` are exempt: the migration-parity test selects the registry
 * tables directly on real SQLite, which is not a production read.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";

const CONFINED = /\b(from|join)\s+(products|product_documents|brands)\b/i;
/** Guards against a cwd/path bug that makes the scan empty and pass. */
const MIN_PRODUCTION_SOURCES = 100;
const REL = (path: string): string => path.split(sep).join("/");

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(entry.name) ? [path] : [];
  });
}

function isExempt(file: string): boolean {
  return (
    file.startsWith("src/lib/products/") ||
    file.includes("/__tests__/") ||
    /\.test\.tsx?$/.test(file)
  );
}

const scanned = sourceFiles("src").map(REL).filter((file) => !isExempt(file));

describe("EBATT-687 SQL confinement (A3)", () => {
  it("no production file outside src/lib/products/ reads the registry tables", () => {
    const hits = scanned.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return [...text.matchAll(new RegExp(CONFINED.source, "gi"))].map(
        (match) => `${file}:${text.slice(0, match.index).split("\n").length} ${match[0]}`,
      );
    });
    expect(
      hits,
      "Route every registry read through src/lib/products/queries.ts (visibleProductClause); do not add an exemption.",
    ).toEqual([]);
  });

  it("the scan is non-vacuous and would catch the confined module", () => {
    expect(scanned.length).toBeGreaterThan(MIN_PRODUCTION_SOURCES);
    expect(scanned).toContain("src/lib/api/auth-middleware.ts");
    expect(CONFINED.test(readFileSync("src/lib/products/queries.ts", "utf8"))).toBe(true);
  });
});
