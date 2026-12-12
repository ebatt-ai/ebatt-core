/**
 * EBATT-717 Sprint 5 (A1, DV-11): no writer removes a dc_systems row.
 *
 * This is a static source scan — readdir + regex, no compiler API. Since EBATT-717 the custodian
 * import is a diff keyed on `system_code`: an unchanged row is left alone, a changed row becomes a
 * new version and the old one is superseded, an absent row is withdrawn. An id is never freed, so
 * an id once issued always names the same system (ADR-054 rule 2 as amended).
 *
 * Production source only (A1): `/__tests__/` directories and `*.test.ts(x)` files are exempt,
 * because a test fixture may legitimately issue SQL-level deletes against an in-memory database.
 * No production file is exempt: an exemption would defeat the scan's purpose.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join, sep } from "node:path";

const DELETE = /\bdelete\s+from\s+dc_systems\b/i;
/** Guards against a cwd/path bug that makes the scan empty and pass (A1). */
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
  return file.includes("/__tests__/") || /\.test\.tsx?$/.test(file);
}

const scanned = sourceFiles("src").map(REL).filter((file) => !isExempt(file));

describe("EBATT-717 no dc_systems DELETE (A1)", () => {
  it("no production source deletes a dc_systems row", () => {
    const hits = scanned.flatMap((file) => {
      const text = readFileSync(file, "utf8");
      return [...text.matchAll(new RegExp(DELETE.source, "gi"))].map(
        (match) => `${file}:${text.slice(0, match.index).split("\n").length} ${match[0]}`,
      );
    });
    expect(
      hits,
      "No writer may DELETE a dc_systems row (EBATT-717; ADR-054 rule 2 as amended): a row is superseded or withdrawn, never removed.",
    ).toEqual([]);
  });

  it("the scan is non-vacuous and includes the dc_systems query module", () => {
    expect(scanned.length).toBeGreaterThan(MIN_PRODUCTION_SOURCES);
    expect(scanned).toContain("src/lib/dc-systems/queries.ts");
  });
});
