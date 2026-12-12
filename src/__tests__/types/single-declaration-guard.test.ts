/**
 * #646 guard: no type may be declared in more than one of the repo's type modules.
 *
 * `DutyCyclePeriod`, `LoadStep` and `IEEE485Result` were declared — identically —
 * in BOTH `generated/types.ts` and `src/lib/calculations/shared/types.ts`, with
 * no generator keeping them in sync. `CLAUDE.md` calls the first auto-generated
 * and its own header says "regenerate with npm run generate:types", but no such
 * script exists; it is maintained by hand like any other file.
 *
 * Identical copies are not harmless. TypeScript compares them structurally only
 * where a value actually crosses between them, so the two can diverge silently
 * and then fail somewhere unrelated. During #638 adding one field to the shared
 * copy produced:
 *
 *   src/components/tools/CosmicIEEE485SizingCalculator.tsx(396,63): error TS2769
 *     Property 'agingFactorSource' is missing in type generated/types.IEEE485Result
 *     but required in type shared/types.IEEE485Result
 *
 * — an error in a component neither the change nor the type appears in. #638
 * dropped the field rather than carry that churn, which is the cost this guard
 * exists to prevent recurring. With the duplication removed, the same edit now
 * reports only at the three places that genuinely construct the result.
 *
 * Static-source only: `readFileSync` + regex, no compiler API — the same
 * convention as the guards in `src/__tests__/scripts/`.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

/**
 * Every module that declares shared domain types. `src/generated/types.ts` is
 * included deliberately: its name invites the same confusion, and it is a
 * CONSUMER (it imports `IEEE485Result` from the shared module) — a fact worth
 * pinning, because a future edit that made it a declarer would reopen exactly
 * this hole under a name that looks authoritative.
 */
const TYPE_MODULES = [
  "generated/types.ts",
  "src/generated/types.ts",
  "src/lib/calculations/shared/types.ts",
];

function readOrFail(rel: string): string {
  const path = join(ROOT, rel);
  expect(existsSync(path), `${rel} is missing`).toBe(true);
  return readFileSync(path, "utf-8");
}

/** Names DECLARED by a module — `export interface X` / `export type X =`.
 *  A re-export (`export type { X }`) is deliberately NOT a declaration. */
function declaredNames(source: string): string[] {
  return [...source.matchAll(/^export (?:interface|type) (\w+)/gm)].map((m) => m[1]);
}

const declarations = new Map<string, string[]>(
  TYPE_MODULES.map((rel) => [rel, declaredNames(readOrFail(rel))]),
);

describe("#646 — every shared type has exactly one declaration", () => {
  it("reads every module non-vacuously", () => {
    // A regex that silently stopped matching would make the sweep below pass
    // while proving nothing.
    for (const [rel, names] of declarations) {
      expect(names.length, `${rel} declared no exported types — regex broke?`)
        .toBeGreaterThan(0);
    }
    // The big one is the reason this guard exists; pin its rough scale.
    expect(declarations.get("generated/types.ts")!.length).toBeGreaterThan(500);
  });

  it("declares no type name in two different modules", () => {
    const seen = new Map<string, string[]>();
    for (const [rel, names] of declarations) {
      for (const name of names) {
        seen.set(name, [...(seen.get(name) ?? []), rel]);
      }
    }
    const duplicated = [...seen.entries()]
      .filter(([, files]) => files.length > 1)
      .map(([name, files]) => `${name} (${files.join(" + ")})`);

    expect(
      duplicated,
      `these types are declared more than once: ${duplicated.join("; ")}. ` +
        "Two hand-maintained copies drift silently and then fail somewhere " +
        "unrelated — declare it in one module and re-export from the other (#646).",
    ).toEqual([]);
  });

  it("keeps generated/types.ts re-exporting the IEEE 485 types it no longer owns", () => {
    // The counterpart to the sweep above: dedupe must not have been achieved by
    // simply deleting the names, which would break the 2 files importing them
    // from `@ebatt/types`.
    const generated = readOrFail("generated/types.ts");
    for (const name of ["DutyCyclePeriod", "LoadStep", "IEEE485Result"]) {
      expect(
        generated,
        `generated/types.ts no longer exports ${name} — importers of @ebatt/types break`,
      ).toMatch(new RegExp(`export type \\{[^}]*\\b${name}\\b[^}]*\\}`, "s"));
    }
    expect(
      generated,
      "the re-export must also IMPORT the names — `export type { X } from` alone " +
        "does not put X in this file's scope, and declarations below reference it",
    ).toMatch(/import type \{[\s\S]*?\} from ["']@\/lib\/calculations\/shared\/types["']/);
  });

  it("keeps the shared module as the owner", () => {
    // Direction matters: the shared module is real source, is what the
    // calculation engine uses, and had 10 importers against 2 for @ebatt/types.
    const shared = readOrFail("src/lib/calculations/shared/types.ts");
    for (const name of ["DutyCyclePeriod", "LoadStep", "IEEE485Result"]) {
      expect(
        declaredNames(shared),
        `${name} must be DECLARED in the shared module, not re-exported into it`,
      ).toContain(name);
    }
  });
});
