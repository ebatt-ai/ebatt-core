/**
 * EBATT-715 Sprint 4 (spec test 6, plan DC5): after this sprint the only non-test `src/` files that
 * write `discharge_rates` are the new discharge writer and the Atlas promotion writer. Scripts are
 * outside the census; test files are exempt.
 *
 * Why the allowlist is exactly two: the CSV import, the datasheet approval and the Atlas promotion
 * are the only three writers, and the first two now delegate to `replaceDischargeRates`. A third site
 * means a caller was missed (plan FB-S4-5) — never add it to a list to go green.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

/** `INSERT [OR <verb>] INTO discharge_rates`, `DELETE FROM discharge_rates`, `UPDATE discharge_rates`. */
const WRITE =
  /\b(?:INSERT(?:\s+OR\s+\w+)?\s+INTO|DELETE\s+FROM|UPDATE)\s+discharge_rates\b/i;

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const rel = (file: string): string => relative(ROOT, file);
const isTestPath = (path: string): boolean =>
  path.split("/").includes("__tests__") || /\.test\.tsx?$/.test(path);

/** `file:line` of every line in the non-test `src/` files that matches `WRITE`. */
function offending(files: string[]): string[] {
  const hits: string[] = [];
  for (const file of files) {
    readFileSync(file, "utf-8")
      .split("\n")
      .forEach((line, index) => {
        if (WRITE.test(line)) hits.push(`${rel(file)}:${index + 1}`);
      });
  }
  return hits;
}

const srcFiles = walk(join(ROOT, "src"));
const producerFiles = srcFiles.filter((file) => !isTestPath(rel(file)));
const writers = [...new Set(offending(producerFiles).map((hit) => hit.split(":")[0]))].sort();

describe("discharge_rates writers (static census)", () => {
  it("test 6: the non-test src writers are exactly the discharge writer and the Atlas promotion writer", () => {
    expect(writers).toEqual([
      "src/lib/atlas/promotion-writer.ts",
      "src/lib/batteries/discharge-writer.ts",
    ]);
  });

  it("control: the scan is non-vacuous (the regex matches a known string and the set is scanned)", () => {
    expect(producerFiles.length).toBeGreaterThan(100);
    expect(producerFiles.map(rel)).toContain("src/lib/batteries/discharge-writer.ts");
    expect(WRITE.test("prepare('INSERT INTO discharge_rates (battery_id) VALUES (?)')")).toBe(true);
    expect(WRITE.test("prepare('DELETE FROM discharge_rates WHERE battery_id = ?')")).toBe(true);
    // The user-library child table is a different table and must not be counted.
    expect(WRITE.test("prepare('INSERT INTO user_discharge_rates (battery_id) VALUES (?)')")).toBe(
      false,
    );
  });
});
