/**
 * EBATT-477 guard: `src/` declares no Anthropic model id except in `provider.ts`.
 *
 * Before EBATT-477 the tree carried seven copies of the model id. Moving the
 * chat model therefore required finding all seven, and the one that was missed
 * was the worst kind: `extract-datasheet/route.ts` wrote a hardcoded
 * `"claude-sonnet-4-6"` into `datasheet_extractions.extraction_model` while
 * `datasheet-tools.ts` actually called a different model. The provenance column
 * — whose entire purpose is to record which model produced an extraction — was
 * silently false, and nothing in the type system or the test suite could notice,
 * because both sides were independent string literals that happened to agree
 * until one of them moved.
 *
 * This guard makes that class of drift a build failure: `src/lib/ai/provider.ts`
 * is the single place a model id may be spelled out, and every other module must
 * import a named constant (`DEFAULT_MODEL`, `FAST_MODEL`, `UTILITY_MODEL`) from it.
 *
 * Comments are deliberately NOT exempt. A comment naming a version outlives the
 * code it describes, which is how `datasheet-tools.ts` came to advertise a model
 * it no longer used. Name the constant in prose, not the version.
 *
 * Static-source only: `readFileSync` + regex, no compiler API — the same
 * convention as `src/__tests__/types/single-declaration-guard.test.ts` and the
 * guards in `src/__tests__/scripts/`.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

/**
 * A quoted/backticked Anthropic model id. The delimiter is required on purpose:
 * it is what distinguishes a value the code depends on (or prose pinning a
 * version) from an incidental mention of the word "claude".
 */
const MODEL_LITERAL = /["'`]claude-(?:sonnet|opus|haiku|fable|3)[a-z0-9.-]*["'`]/;

/** The declared source of truth — the one file allowed to spell an id out. */
const PROVIDER = "src/lib/ai/provider.ts";

/** Tests supply their own fixtures and are not shipped; they are out of scope. */
const SKIP_DIRS = new Set(["__tests__"]);

function collectSourceFiles(dir: string, acc: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectSourceFiles(join(dir, entry.name), acc);
    } else if (/\.tsx?$/.test(entry.name)) {
      const rel = relative(ROOT, join(dir, entry.name));
      if (rel !== PROVIDER) acc.push(rel);
    }
  }
  return acc;
}

const SOURCE_FILES = collectSourceFiles(SRC);

/** `file:line: <trimmed line>` for every offending line — actionable on failure. */
function census(): string[] {
  const hits: string[] = [];
  for (const rel of SOURCE_FILES) {
    const lines = readFileSync(join(ROOT, rel), "utf-8").split("\n");
    lines.forEach((line, i) => {
      if (MODEL_LITERAL.test(line)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
    });
  }
  return hits;
}

describe("EBATT-477 — model ids live only in src/lib/ai/provider.ts", () => {
  it("matches a real model literal and ignores an undelimited mention", () => {
    // Falsifiability (EBATT-468): a guard that cannot go RED proves nothing.
    // If the census below is ever made to pass by weakening MODEL_LITERAL,
    // this assertion fails first.
    expect(MODEL_LITERAL.test('"claude-sonnet-4-6"')).toBe(true);
    expect(MODEL_LITERAL.test("'claude-sonnet-5'")).toBe(true);
    expect(MODEL_LITERAL.test("`claude-haiku-4-5`")).toBe(true);
    expect(MODEL_LITERAL.test('"claude-opus-4-1"')).toBe(true);
    // Undelimited prose is intentionally not a hit — documented, not accidental.
    expect(MODEL_LITERAL.test("claude-sonnet-4-6")).toBe(false);
  });

  it("sweeps a non-trivial number of source files", () => {
    // A walk that silently stopped descending would make the census vacuous.
    expect(SOURCE_FILES.length).toBeGreaterThan(200);
    expect(SOURCE_FILES).not.toContain(PROVIDER);
  });

  it("finds no model-id literal outside the provider module", () => {
    const hits = census();
    expect(
      hits,
      "these lines spell out a model id outside src/lib/ai/provider.ts:\n" +
        hits.join("\n") +
        "\nImport DEFAULT_MODEL / FAST_MODEL / UTILITY_MODEL from " +
        "@/lib/ai/provider instead. Duplicated ids drift apart silently — that " +
        "is how datasheet_extractions.extraction_model came to record a model " +
        "that never ran (EBATT-477 §2.3).",
    ).toEqual([]);
  });

  it("keeps provider.ts as the actual declarer", () => {
    // The counterpart to the sweep: zero hits must not have been achieved by
    // deleting the ids altogether.
    const provider = readFileSync(join(ROOT, PROVIDER), "utf-8");
    for (const name of ["DEFAULT_MODEL", "FAST_MODEL", "UTILITY_MODEL", "INTERVIEWER_MODEL"]) {
      expect(provider, `${PROVIDER} no longer exports ${name}`).toMatch(
        new RegExp(`export const ${name} = ["'\`]claude-`),
      );
    }
  });

  it("records extraction provenance from UTILITY_MODEL, not a literal", () => {
    // The specific regression this guard was written for: the value written to
    // datasheet_extractions.extraction_model must be the same constant the
    // extraction actually resolves its model from.
    const rel = "src/lib/import-export/extraction-run.ts";
    const path = join(ROOT, rel);
    expect(existsSync(path), `${rel} is missing`).toBe(true);
    const route = readFileSync(path, "utf-8");
    expect(route, `${rel} must import UTILITY_MODEL from @/lib/ai/provider`).toMatch(
      /import \{[^}]*\bUTILITY_MODEL\b[^}]*\} from ["']@\/lib\/ai\/provider["']/,
    );
    expect(route, `${rel} must pass UTILITY_MODEL as extraction_model`).toMatch(
      /extraction_model:\s*UTILITY_MODEL\b/,
    );

    const uploadRel = "src/app/api/v1/admin/extract-datasheet/route.ts";
    const upload = readFileSync(join(ROOT, uploadRel), "utf-8");
    expect(upload, `${uploadRel} must import runDatasheetExtraction from @/lib/import-export/extraction-run`).toMatch(
      /import \{[^}]*\brunDatasheetExtraction\b[^}]*\} from ["']@\/lib\/import-export\/extraction-run["']/,
    );
    expect(upload, `${uploadRel} must not record extraction_model itself`).not.toMatch(/extraction_model:/);
  });
});
