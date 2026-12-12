/**
 * EBATT-450 (P23a) — datasheet-derived `Kt` inertness guard.
 *
 * WHAT THIS CATCHES. EBATT-450 shipped two cell-specific datasheet `Kt`
 * modules (`kt-datasheet-derive.ts`, `kt-datasheet-resolve.ts`) as inert
 * library code — nothing imported them, no engine file was edited, and no
 * customer-visible number moved. EBATT-455 (P23c) Sprint 1 is the item that
 * wires `engine-ieee485.ts` to `kt-datasheet-resolve` — cases 1 and 2 below
 * are now INVERTED into a FORWARD FENCE: the engine is the sole authorised
 * consumer under `src/lib/` besides the two datasheet modules themselves,
 * and it MUST reference the resolver. This guard now makes it a build
 * failure, not a silent drift, for a future edit to wire a THIRD `src/lib/`
 * file into either datasheet module without an authorizing item, or to
 * re-declare a shared classification symbol a second time.
 *
 * CONTENT, NEVER LINE NUMBER. Every assertion matches on file content, per
 * this guard family's established convention
 * (`ieee485-class-envelope-inertness-guard.test.ts`,
 * `ieee485-standard-attribution-guard.test.ts`).
 *
 * STATIC-SOURCE ONLY. No `vi.mock`, no engine invocation, no component
 * import — only `readFileSync` / `readdirSync` / `statSync`.
 *
 * THE ESCAPING RULE (do not "tidy" this). Cases below that check for a
 * re-declaration of `inferConstructionClass` / `classifyDischargeSeries`
 * write those needles ONLY as escaped regex literals
 * (`/\bfunction inferConstructionClass\(/`), never as a plain string
 * anywhere in this file, including failure messages. The sibling envelope
 * guard's own case 5 walks all of `src/` and `scripts/` — including this
 * file's directory — for that exact declaration byte sequence, unescaped,
 * and asserts there is exactly one declaration site. Writing the needle
 * unescaped here would make THIS file a second declaration site and turn
 * that guard red.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.cwd();

const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const ENGINE_MODULE = "src/lib/calculations/server/engine-ieee485.ts";
const DATASHEET_MODULES = [
  "src/lib/calculations/server/tables/kt-datasheet-curve.ts",
  "src/lib/calculations/server/tables/kt-nicad-derive.ts",
  "src/lib/calculations/server/tables/kt-datasheet-derive.ts",
  "src/lib/calculations/server/tables/kt-datasheet-resolve.ts",
];

/** Recursively collect `.ts`/`.tsx` file paths (repo-relative) under `dir`. */
function walkSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const relPath = `${dir}/${entry}`;
    const full = join(ROOT, relPath);
    if (statSync(full).isDirectory()) {
      walkSourceFiles(relPath, found);
    } else if (extname(full) === ".ts" || extname(full) === ".tsx") {
      found.push(relPath);
    }
  }
  return found;
}

/**
 * Strip block comments and whole-line `//` comments, so a positive content
 * assertion cannot be satisfied by prose that merely mentions the searched
 * syntax rather than containing it as real code.
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

describe("EBATT-450 (P23a) — datasheet Kt derivation/resolution (static inertness guard)", () => {
  it("case 1 — only the datasheet modules and the engine name kt-datasheet under src/lib/ (forward fence)", () => {
    const files = walkSourceFiles("src/lib");
    // Non-vacuity first: an absence check over a walk that scanned nothing proves nothing.
    expect(
      files.length,
      "the src/lib walk found no .ts/.tsx files — this guard is scanning nothing",
    ).toBeGreaterThan(50);

    const AUTHORISED_CONSUMERS = [...DATASHEET_MODULES, ENGINE_MODULE];
    const offenders: string[] = [];
    for (const file of files) {
      if (AUTHORISED_CONSUMERS.includes(file)) continue;
      if (read(file).includes("kt-datasheet")) offenders.push(file);
    }
    expect(
      offenders,
      "a file under src/lib/ other than the datasheet modules and the " +
        `engine references "kt-datasheet":\n${offenders.join("\n")}\n` +
        "EBATT-455 (P23c) authorised the engine as a consumer — a further " +
        "widening of this allowlist needs its own authorizing item.",
    ).toEqual([]);
  });

  it("case 2 — engine-ieee485.ts references the datasheet resolver (P23c forward fence)", () => {
    const src = read(ENGINE_MODULE);
    for (const needle of ["kt-datasheet-resolve", "resolveDatasheetKt"]) {
      expect(
        src.includes(needle),
        `${ENGINE_MODULE} does not contain "${needle}" — EBATT-455 (P23c) ` +
          "wires the engine to the datasheet resolver so it can consult a " +
          "caller-supplied curve; this inverts the pre-P23c guard that " +
          "forbade any reference at all.",
      ).toBe(true);
    }
  });

  it("case 3 — no datasheet module names the per-class envelope module", () => {
    for (const file of DATASHEET_MODULES) {
      const raw = read(file);
      expect(
        raw.includes("kt-class-envelope"),
        `${file} contains "kt-class-envelope" on raw source. The sibling ` +
          "envelope guard's own case 1 reads raw (uncommented) source for " +
          "this exact literal, so even a docblock sentence naming that " +
          "module would turn that guard red. Refer to the per-class " +
          "envelope only by its exported symbol (resolveClassEnvelopeKt) " +
          "or in prose — never by module name.",
      ).toBe(false);
    }
  });

  it("case 4 — every datasheet module carries an actual server-only import", () => {
    for (const file of DATASHEET_MODULES) {
      const codeOnly = stripComments(read(file));
      expect(
        /import\s+["']server-only["']/.test(codeOnly),
        `${file} does not contain an actual "import \"server-only\"" ` +
          "statement outside of comments — this module is proprietary " +
          "server-side library code and must not be importable from " +
          "client code.",
      ).toBe(true);
    }
  });

  it("case 5 — no datasheet module reads nominal_capacity_ah", () => {
    for (const file of DATASHEET_MODULES) {
      expect(
        read(file).includes("nominal_capacity_ah"),
        `${file} references "nominal_capacity_ah" — no datasheet module may ` +
          "read a catalogue nameplate column. The lead-acid curve normalises " +
          "to its own 480-minute row (dividing by nameplate would import the " +
          "~2x systematic amps offset EBATT-408 measured), and the NiCd curve " +
          "receives its rated capacity as an explicit Annex C C.1 parameter.",
      ).toBe(false);
    }
  });

  it("case 6 — no datasheet module re-declares a shared classification symbol", () => {
    for (const file of DATASHEET_MODULES) {
      const src = read(file);
      expect(
        /\bfunction inferConstructionClass\(/.test(src),
        `${file} declares inferConstructionClass — this symbol must be ` +
          "declared exactly once, in construction-class.ts; a second " +
          "declaration here risks diverging from the offline audit script's " +
          "classification.",
      ).toBe(false);
      expect(
        /\bfunction classifyDischargeSeries\(/.test(src),
        `${file} declares classifyDischargeSeries — this symbol must be ` +
          "declared exactly once, in synthetic-discharge.ts; this module " +
          "consumes provenance verdicts via classifyRateSeries and must " +
          "not re-implement the underlying detector.",
      ).toBe(false);
    }
  });
});
