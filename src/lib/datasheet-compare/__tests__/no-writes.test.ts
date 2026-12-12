/**
 * EBATT-718 Sprint 2, SPEC §5 Sprint 2 case 9 (A6): the static no-writes census over the comparison
 * module and the comparison route. Sprint 4 extends the coverage assertion with `prepare/route.ts`;
 * the directory walk already sees it when it appears.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();
const TARGET_DIRS = ["src/lib/datasheet-compare", "src/app/api/v1/admin/catalogue/battery-compare"];
const REQUIRED_FILES = [
  "src/lib/datasheet-compare/compare.ts",
  "src/lib/datasheet-compare/load.ts",
  "src/app/api/v1/admin/catalogue/battery-compare/route.ts",
  "src/app/api/v1/admin/catalogue/battery-compare/prepare/route.ts",
];
const FORBIDDEN = ["INSERT INTO", "UPDATE ", "DELETE FROM", "REPLACE INTO", "catalogue_reviews", "source_extraction_id"];

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** A6: tests are excluded — this census judges production sources only. */
function isTestPath(path: string): boolean {
  return path.split("/").includes("__tests__") || /\.test\.tsx?$/.test(path);
}

const covered = TARGET_DIRS.flatMap((dir) => walk(join(ROOT, dir)))
  .map((file) => relative(ROOT, file).split(sep).join("/"))
  .filter((file) => !isTestPath(file));

describe("datasheet comparison writes nothing (static census)", () => {
  it("should cover the assembly, the loader, the comparison route and the prepare route", () => {
    for (const file of REQUIRED_FILES) expect(covered).toContain(file);
  });

  it("should contain no write token or review-record token", () => {
    const hits: string[] = [];
    for (const file of covered) {
      readFileSync(join(ROOT, file), "utf-8")
        .split("\n")
        .forEach((line, index) => {
          for (const token of FORBIDDEN) {
            if (line.includes(token)) hits.push(`${file}:${index + 1} — ${token}`);
          }
        });
    }
    expect(hits, `Comparison source(s) contain a write token: ${hits.join(", ")}`).toEqual([]);
  });
});
