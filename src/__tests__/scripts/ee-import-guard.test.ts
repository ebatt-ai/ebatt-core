/**
 * EBATT-915: the `src/` -> `ee/` import guard.
 *
 * Fixture roots prove the AST resolver flags relative, `@/`-aliased, dynamic and `require()`
 * specifiers that resolve under `ee/`, ignores prose and string mentions, and — per amendment
 * A1 — still flags a target that does not exist. One real-tree call proves the shipped tree is
 * clean and that the two bridge entry points are skipped.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  ALLOWED_BRIDGE_FILES,
  findEeImports,
  runGuard,
} from "../../../scripts/ee-import-guard";

const roots: string[] = [];

/** Create a temp root, write each `path -> contents` entry, and register it for cleanup. */
function fixtureRoot(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), "ee-import-guard-"));
  roots.push(root);
  for (const [relative, contents] of Object.entries(files)) {
    const full = join(root, relative);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, contents, "utf-8");
  }
  return root;
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

describe("scripts/ee-import-guard", () => {
  it("should flag relative, aliased, dynamic and require specifiers that resolve into ee/", () => {
    const root = fixtureRoot({
      "ee/x.ts": "export const x = 1;\n",
      "src/sibling.ts": "export const sibling = 1;\n",
      "src/ok.ts": 'import { sibling } from "./sibling";\n',
      "src/bad.ts": 'import { x } from "../ee/x";\n',
      "src/alias.ts": 'import { x } from "@/../ee/x";\n',
      "src/dyn.ts": 'const load = () => import("../ee/x");\n',
      "src/require.ts": 'const x = require("../ee/x");\n',
      "src/copy.tsx":
        'export const text = "ee/x is commercial";\nexport const Element = () => <p>ee/x</p>;\n',
    });

    expect([...findEeImports(root)].sort()).toEqual([
      "src/alias.ts:1: @/../ee/x",
      "src/bad.ts:1: ../ee/x",
      "src/dyn.ts:1: ../ee/x",
      "src/require.ts:1: ../ee/x",
    ]);
    expect(runGuard(root)).toBe(1);
  });

  it("should flag an ee/ import even when the ee/ target does not exist (A1)", () => {
    const root = fixtureRoot({ "src/bad.ts": 'import { x } from "../ee/x";\n' });

    expect(findEeImports(root)).toEqual(["src/bad.ts:1: ../ee/x"]);
    expect(runGuard(root)).toBe(1);
  });

  it("should return 2 when the scan itself fails", () => {
    const missing = join(tmpdir(), `ee-import-guard-missing-${process.pid}`);
    expect(runGuard(missing)).toBe(2);
  });

  // The real-tree walk parses ~4,000 files; under a loaded parallel CI shard it can exceed
  // vitest's 5,000 ms default (EBATT-915 Sprint 2, unit-tests shard 3), so give it headroom.
  it(
    "should leave the real tree clean and skip exactly the two bridge entry points",
    () => {
      const real = findEeImports(process.cwd());
      expect(real).toEqual([]);
      expect([...ALLOWED_BRIDGE_FILES]).toEqual([
        "src/lib/ee-bridge/quotes.ts",
        "src/lib/ee-bridge/accepted-quote-pdf.ts",
      ]);
    },
    30_000,
  );
});
