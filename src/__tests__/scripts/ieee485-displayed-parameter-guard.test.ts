/**
 * EBATT-458 (P10) — the generalised displayed-parameter guard.
 *
 * WHAT THIS CATCHES. Issue #638: the AI IEEE 485 form collected an Aging
 * Factor from the user, `calculateIEEE485` had no parameter for it, and the
 * result card echoed the engine's chemistry default back as if it were the
 * user's number — a design parameter presented as if it governed the result
 * while the sizing arithmetic never read it. Sprints 1-4 of this spec fixed
 * the six known instances (`battery-specs.maxDOD`, `battery-specs.peukertN`,
 * `industry-factors.additionalMargin`) against a shared registry,
 * `src/lib/calculations/shared/reference-only-parameters.ts`. This guard is
 * the generalised assertion the plan item exists for: it makes the *next*
 * instance — any new `BATTERY_SPECS` / `INDUSTRY_FACTORS` field rendered
 * without a classification decision, or an existing reference-only field
 * gaining a new rendering surface — a build failure rather than a review
 * catch (`.claude/rules/quality-gates.md` "Claim <-> Effect Parity").
 *
 * CONTENT, NEVER LINE NUMBER. Every assertion matches on file content, per
 * this guard family's established convention
 * (`ieee485-standard-attribution-guard.test.ts`,
 * `ieee485-reference-only-parameters-guard.test.ts`). Line numbers in this
 * header are navigational aids that have already drifted once elsewhere in
 * this family — do not add any here either.
 *
 * STATIC-SOURCE ONLY. `readFileSync` / `readdirSync` / `statSync` against the
 * registry and the tree. No component import, no engine invocation, no
 * network, no `vi.mock`.
 *
 * NON-VACUITY FIRST (case 1). An absence check over a walk that scanned
 * nothing, or a registry that classified nothing, proves nothing — the same
 * discipline every sibling guard in this family opens with.
 *
 * CORRECT RESPONSE TO EACH RED CASE (never to weaken the case itself):
 *   - case 1 red: the walk or the registry broke, not the tree. Fix the path.
 *   - case 2 red: a table field has no classification. Classify it in
 *     DISPLAYED_PARAMETERS or add a reasoned UNCLASSIFIED_FIELDS row — never
 *     delete the offending field from this check.
 *   - case 3 red: a surface dropped its disclosure symbol. Restore it.
 *   - case 4 red: a NEW file renders a reference-only parameter. Classify and
 *     disclose that surface properly — do not append it to `surfaces`
 *     unreviewed, and do not weaken the parameter's tier to make it pass.
 *   - case 5 red: either a `read` row's accessor changed (re-verify the read
 *     and update the pin) or a non-`read` row leaked into the arithmetic
 *     (re-tier it back out, never disclose it away). A pass-through row whose
 *     source expression occurs above its pinned count is an arithmetic read,
 *     and a missing exact assignment string means the display pass-through moved.
 *   - case 6 red: see the case's own message — this is a deliberate
 *     cross-item tripwire on EBATT-457's carve-out, never to be deleted.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import {
  DISPLAYED_PARAMETERS,
  UNCLASSIFIED_FIELDS,
  DISCLOSURE_NOTE,
  REFERENCE_ONLY_NOTE,
  REFERENCE_ONLY_TAG,
  CHECKED_NOT_SIZED_NOTE,
} from "@/lib/calculations/shared/reference-only-parameters";

const ROOT = process.cwd();

const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const ENGINE_MODULE = "src/lib/calculations/server/engine-ieee485.ts";
const DEPTH_OF_DISCHARGE_MODULE =
  "src/lib/calculations/server/depth-of-discharge.ts";

const TABLES = [
  {
    path: "src/lib/calculations/server/tables/battery-specs.ts",
    constName: "BATTERY_SPECS",
    prefix: "battery-specs",
  },
  {
    path: "src/lib/calculations/server/tables/industry-factors.ts",
    constName: "INDUSTRY_FACTORS",
    prefix: "industry-factors",
  },
];

// The symbol a surface must reference for each non-"read" tier, keyed the
// same way DISCLOSURE_NOTE is — content-matched below, never pasted-sentence
// matched, so a surface that retypes the literal still fails this case. A
// "not-read" row may use either the sentence constant or the compact tag.
const DISCLOSURE_SYMBOL: Record<"not-read" | "checked-not-sized", readonly string[]> = {
  "not-read": ["REFERENCE_ONLY_NOTE", "REFERENCE_ONLY_TAG"],
  "checked-not-sized": ["CHECKED_NOT_SIZED_NOTE"],
};

/**
 * Rows whose displayed value the engine legitimately computes and returns for
 * display, never reads into the sizing arithmetic. Each must carry its exact
 * assignment string, and its source expression must occur exactly `occurrences`
 * times outside comments — assignment, out-of-scope early-return property, and
 * the return-object shorthand. A fourth occurrence is an arithmetic read.
 */
const DISPLAY_PASS_THROUGH: Readonly<
  Record<string, { assignment: string; occurrences: number }>
> = {
  "battery-specs.efficiency": {
    assignment: "const effectiveEfficiency = batterySpec.efficiency;",
    occurrences: 3, // assignment, out-of-scope early-return property, return shorthand
  },
  "engine.temperatureMargin": {
    assignment: "const tempMarginAdjustment = 1 + 0.05 * tempDeviation;",
    occurrences: 3, // same three sites
  },
};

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
 * Strip block comments and whole-line `//` comments, so a negative content
 * assertion cannot be defeated — or a positive one satisfied — by prose that
 * merely mentions the searched syntax rather than containing it as real code
 * (`method-content.tsx`'s "load-bearing: ... additionalMargin ..." comment is
 * exactly this trap for case 4 below).
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

/**
 * Strip the `import { ... } from ".../reference-only-parameters"` statement
 * (single- or multi-line) before a case 3 symbol search. Without this, the
 * import list alone satisfies `src.includes(symbol)` forever, even after the
 * symbol's one rendered usage is deleted — verified by the §7 red
 * demonstration, which is why this helper exists rather than a bare
 * `includes`.
 */
function stripDisclosureImport(src: string): string {
  return src.replace(
    /import\s*\{[^}]*\}\s*from\s*["'][^"']*reference-only-parameters["'];?/g,
    "",
  );
}

/**
 * Extract the top-level field names from a table module's inline
 * `Record<K, { ... }>` type literal: slice from the `export const <name>:
 * Record<` line to the matching `> = {` line, then match `/^\s*(\w+)\??:/`
 * per line. Sufficient for both tables today: one field per line, and
 * `industry-factors.ts`'s nested `tempRange: { min...; max...; optimal... }`
 * is entirely on one line, so `min`/`max`/`optimal` can never start a line.
 */
function declaredFields(rel: string, constName: string): string[] {
  const src = read(rel);
  const startMarker = `export const ${constName}: Record<`;
  const startIdx = src.indexOf(startMarker);
  if (startIdx === -1) {
    throw new Error(`declaredFields: "${startMarker}" not found in ${rel}`);
  }
  const bodyStart = src.indexOf("> = {", startIdx);
  if (bodyStart === -1) {
    throw new Error(
      `declaredFields: "> = {" not found after ${constName} in ${rel}`,
    );
  }
  const typeLiteral = src.slice(startIdx, bodyStart);
  const fields: string[] = [];
  for (const line of typeLiteral.split("\n")) {
    const m = /^\s*(\w+)\??:/.exec(line);
    if (m) fields.push(m[1]);
  }
  return fields;
}

describe("EBATT-458 (P10) — every displayed design parameter is engine-read, checked-not-sized, or ledgered", () => {
  it("case 1 — non-vacuity: the walk and the registry both actually contain data", () => {
    const files = walkSourceFiles("src/components");
    expect(
      files.length,
      "the src/components walk found no .ts/.tsx files — this guard is scanning nothing",
    ).toBeGreaterThan(100);
    expect(
      DISPLAYED_PARAMETERS.length,
      "DISPLAYED_PARAMETERS is empty — this guard has nothing to check",
    ).toBeGreaterThan(0);
    expect(
      DISPLAYED_PARAMETERS.some((p) => p.status === "not-read"),
      "DISPLAYED_PARAMETERS has no not-read row — the class this guard exists for is unrepresented",
    ).toBe(true);
    expect(
      DISPLAYED_PARAMETERS.some((p) => p.status === "checked-not-sized"),
      "DISPLAYED_PARAMETERS has no checked-not-sized row — EBATT-457's tier is unrepresented",
    ).toBe(true);
    expect(
      UNCLASSIFIED_FIELDS.length,
      "UNCLASSIFIED_FIELDS is empty — case 2's ledger path is unrepresented",
    ).toBeGreaterThan(0);
  });

  it("case 2 — registry completeness: every declared table field is classified or ledgered, in both directions", () => {
    for (const { path, constName, prefix } of TABLES) {
      const fields = declaredFields(path, constName);
      expect(
        fields.length,
        `declaredFields found no fields in ${path} for ${constName} — the parser or the file moved`,
      ).toBeGreaterThan(0);

      const registryKeys = DISPLAYED_PARAMETERS.filter((p) =>
        p.key.startsWith(`${prefix}.`),
      ).map((p) => p.key);
      const ledgerKeys = UNCLASSIFIED_FIELDS.filter((f) =>
        f.key.startsWith(`${prefix}.`),
      ).map((f) => f.key);

      for (const field of fields) {
        const key = `${prefix}.${field}`;
        expect(
          registryKeys.includes(key) || ledgerKeys.includes(key),
          `${path} declares "${field}" but it is neither a DISPLAYED_PARAMETERS row ` +
            `(${key}) nor an UNCLASSIFIED_FIELDS ledger entry. Classify it or add a ` +
            "reasoned ledger row — a new chemistry field cannot ship rendered without a decision.",
        ).toBe(true);
      }

      for (const key of [...registryKeys, ...ledgerKeys]) {
        const field = key.slice(prefix.length + 1);
        expect(
          fields.includes(field),
          `"${key}" is classified but ${path} no longer declares a field named ` +
            `"${field}" — the table was renamed or the field removed. Update or delete the stale row.`,
        ).toBe(true);
      }
    }
  });

  it("case 3 — disclosure reach: every non-read row's surfaces reference its tier's constant by symbol", () => {
    // Positive control first: DISCLOSURE_SYMBOL's mapping must actually agree
    // with the registry's own DISCLOSURE_NOTE map, or the negative check
    // below would be validating the wrong symbol against every surface.
    expect(DISCLOSURE_NOTE["not-read"]).toBe(REFERENCE_ONLY_NOTE);
    expect(DISCLOSURE_NOTE["checked-not-sized"]).toBe(CHECKED_NOT_SIZED_NOTE);
    // Non-vacuity: the compact tag exists and is non-empty, so a surface can
    // satisfy the "not-read" tier by symbol with it.
    expect(REFERENCE_ONLY_TAG.length).toBeGreaterThan(0);

    for (const row of DISPLAYED_PARAMETERS) {
      if (row.status === "read") continue;
      const symbols = DISCLOSURE_SYMBOL[row.status];
      for (const file of row.surfaces) {
        // Import-stripped: a mere import of the symbol must not satisfy this
        // case on its own — the symbol must actually be USED somewhere in
        // the file, not just brought into scope.
        const usageOnly = stripDisclosureImport(read(file));
        expect(
          symbols.some((symbol) => usageOnly.includes(symbol)),
          `${file} is listed in "${row.key}"'s surfaces but does not USE ${symbols.join(" or ")} ` +
            "by symbol anywhere outside its import statement — has the rendered disclosure " +
            "been deleted, or retyped as a literal instead of referencing the constant?",
        ).toBe(true);
      }
    }
  });

  it("case 4 — class net / forward fence: no file under src/components outside a row's surfaces renders its sourceExpression", () => {
    // Test fixtures are not rendering surfaces: `add-charger.test.tsx` holds
    // both source expressions, and neither it nor any other `__tests__` file
    // ships to a user.
    const files = walkSourceFiles("src/components").filter(
      (f) => !f.includes("/__tests__/"),
    );
    // Non-vacuity on the PRODUCTION walk: the filter must not have narrowed
    // the fence to nothing, and a known production surface must remain in it.
    expect(
      files.length,
      "the production src/components walk found too few files — the fence is scanning nothing",
    ).toBeGreaterThan(100);
    expect(
      files,
      "the production walk no longer includes src/components/tools/method-content.tsx",
    ).toContain("src/components/tools/method-content.tsx");
    const offenders: string[] = [];
    for (const row of DISPLAYED_PARAMETERS) {
      if (row.status === "read") continue;
      for (const file of files) {
        if (row.surfaces.includes(file)) continue;
        const codeOnly = stripComments(read(file));
        codeOnly.split("\n").forEach((line, i) => {
          if (line.includes(row.sourceExpression)) {
            offenders.push(`[${row.key}] ${file}:${i + 1}: ${line.trim()}`);
          }
        });
      }
    }
    expect(
      offenders,
      "a file under src/components outside the governing row's surfaces renders a " +
        `reference-only parameter's sourceExpression:\n${offenders.join("\n")}\n` +
        "Classify and disclose the new surface against the registry row named above — " +
        "do not append the file to `surfaces` unreviewed, and do not weaken the row's tier.",
    ).toEqual([]);
  });

  it("case 5 — read-side pin: every read row is actually read in the engine, and no non-read row's sourceExpression appears there at all", () => {
    const codeOnly = stripComments(read(ENGINE_MODULE));

    for (const row of DISPLAYED_PARAMETERS) {
      if (row.status !== "read") continue;
      const pin = new RegExp(`\\bbatterySpecs?\\.${row.sourceExpression}\\b`);
      expect(
        pin.test(codeOnly),
        `${ENGINE_MODULE} no longer reads "${row.key}" via batterySpec.${row.sourceExpression} — ` +
          "the correct response is to re-verify the read and update the accessor pattern, never to delete this case.",
      ).toBe(true);
    }

    for (const row of DISPLAYED_PARAMETERS) {
      if (row.status === "read") continue;
      const passThrough = DISPLAY_PASS_THROUGH[row.key];
      if (passThrough) {
        expect(
          codeOnly.includes(passThrough.assignment),
          `${ENGINE_MODULE} no longer carries the pass-through assignment ` +
            `"${passThrough.assignment}" for "${row.key}"`,
        ).toBe(true);
        const occurrences = codeOnly.split(row.sourceExpression).length - 1;
        expect(
          occurrences,
          `${ENGINE_MODULE} carries "${row.sourceExpression}" ${occurrences} times ` +
            `("${row.key}"); expected exactly ${passThrough.occurrences}. A fourth ` +
            "occurrence is an arithmetic read — re-tier or remove the read.",
        ).toBe(passThrough.occurrences);
        continue;
      }
      const note =
        row.key === "battery-specs.maxDOD"
          ? " maxDOD's absence here is correct and is precisely what checked-not-sized " +
            "means; its single read lives in depth-of-discharge.ts, covered by case 6."
          : "";
      expect(
        codeOnly.includes(row.sourceExpression),
        `${ENGINE_MODULE} contains "${row.sourceExpression}" ("${row.key}", tiered ` +
          `"${row.status}") outside comments.${note} Without this half, case 2 could be ` +
          "satisfied by classifying everything not-read and disclosing it away. A " +
          "reference-only row must never be read into the sizing arithmetic — re-tier or " +
          "remove the read, do not disclose it away.",
      ).toBe(false);
    }
  });

  it("case 6 — cross-item tripwire (EBATT-457): the depth-of-discharge carve-out is still wired, and maxDOD is still checked-not-sized", () => {
    expect(
      existsSync(join(ROOT, DEPTH_OF_DISCHARGE_MODULE)),
      `${DEPTH_OF_DISCHARGE_MODULE} is missing — EBATT-457's ADR-018 (b.11) carve-out was ` +
        "removed. maxDOD's checked-not-sized tier and the copy on all four surfaces are now false.",
    ).toBe(true);
    expect(
      read(DEPTH_OF_DISCHARGE_MODULE).includes("evaluateDepthOfDischarge"),
      `${DEPTH_OF_DISCHARGE_MODULE} no longer exports evaluateDepthOfDischarge`,
    ).toBe(true);

    const engineCodeOnly = stripComments(read(ENGINE_MODULE));
    expect(
      engineCodeOnly.includes("evaluateDepthOfDischarge"),
      `${ENGINE_MODULE} no longer names evaluateDepthOfDischarge outside comments — ` +
        "the ADR-018 (b.11) carve-out is unwired.",
    ).toBe(true);

    const maxDodRow = DISPLAYED_PARAMETERS.find(
      (p) => p.key === "battery-specs.maxDOD",
    );
    expect(
      maxDodRow,
      "battery-specs.maxDOD is missing from DISPLAYED_PARAMETERS entirely",
    ).toBeDefined();
    expect(
      maxDodRow!.status,
      "battery-specs.maxDOD is no longer tiered checked-not-sized. If EBATT-457's (P09) " +
        "carve-out was reverted, the correct response is to re-tier maxDOD to not-read " +
        "and rewrite the copy on all four surfaces — never to delete this assertion.",
    ).toBe("checked-not-sized");
  });
});
