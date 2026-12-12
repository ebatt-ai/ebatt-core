/**
 * EBATT-457 (P09) — `maxDOD` / `peukertN` / industry-margin reference-only
 * guard.
 *
 * WHAT THIS CATCHES. ADR-018 ruling (b) puts the depth-of-discharge divisor
 * and the Peukert exponent outside the IEEE 485 method entirely; ruling
 * (b.11) authorises exactly one carve-out — a `maxDOD` validation WARNING,
 * computed from the engine's own sized output, never fed back into it. §2.1
 * of this spec additionally finds no ADR authorising the industry margin
 * (`INDUSTRY_FACTORS[...].additionalMargin`) and measures it as
 * IEEE 485 §6.3.3-incompatible for three of its own entries. This guard makes
 * all three stay unwired a build failure, not a silent drift: a future item
 * that reads the plan item's own title — "Wire maxDOD / industry margin /
 * Peukert into the calculation" — literally, instead of reading the ADRs it
 * cites, would move a customer-visible number with no existing test going
 * red. `ieee485-characterization.test.ts`'s frozen key list only catches a
 * NEW field; it does not catch an existing field's value moving because one
 * of these three now participates in its arithmetic.
 *
 * CONTENT, NEVER LINE NUMBER. Every assertion matches on file content, per
 * this guard family's established convention
 * (`ieee485-class-envelope-inertness-guard.test.ts`,
 * `ieee485-datasheet-inertness-guard.test.ts`).
 *
 * STATIC-SOURCE ONLY. No `vi.mock`, no engine invocation, no component
 * import — only `readFileSync` / `readdirSync` / `statSync`.
 *
 * NON-VACUITY FIRST (case 1). An absence check over a walk that scanned
 * nothing proves nothing — the same discipline the two sibling guards above
 * open with.
 *
 * SIBLING OF RA-4, NOT A DUPLICATE. This guard proves the three parameters
 * stay out of the sizing arithmetic statically, at build time; RA-4 in
 * `scripts/verify-ebatt-457-maxdod-warning-runtime.ts` (Sprint 5) proves the
 * same claim at runtime against a real Workers preview by comparing two
 * chemistries with different `maxDOD` that must size identically.
 */
import { describe, expect, it } from "vitest";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = process.cwd();

const read = (rel: string): string => readFileSync(join(ROOT, rel), "utf8");

const ENGINE_MODULE = "src/lib/calculations/server/engine-ieee485.ts";
const INDUSTRY_FACTORS_MODULE =
  "src/lib/calculations/server/tables/industry-factors.ts";
const SERVER_CALCULATIONS_DIR = "src/lib/calculations/server";

/**
 * The two components that carried the pre-existing `BATTERY_SPECS[...].
 * peukertN` DISPLAY readout that motivated this census, originally
 * unrelated to this spec and out of scope for it (owned by plan items
 * P09/P10, per `ieee485-methodology-claims-guard.test.ts`'s own header).
 * EBATT-458 (P10) Sprint 2 retired the specific `Adjusted Peukert N` /
 * `Effective Peukert` needle text this allowlist was built for; neither file
 * carries it any longer. This is now a PURE FORWARD FENCE, not a census of a
 * currently-true condition: case 5 below guards against a THIRD file (or
 * either of these two again) gaining one of these strings, and
 * EBATT-458 (P10) Sprint 5's `ieee485-displayed-parameter-guard.test.ts`
 * generalises the same defect class across the full `DISPLAYED_PARAMETERS`
 * registry, not just Peukert.
 */
const ALLOWED_PEUKERT_READOUT_FILES = [
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
];

/**
 * Re-derived, not imported, from `ieee485-methodology-claims-guard.test.ts`'s
 * `FORBIDDEN_CLAIMS` (spec §5 Sprint 3: "do not duplicate its list — import
 * or re-derive it in one place"). Only the two Peukert-readout entries are
 * relevant here; the rest of that list (`"0.0043"`, `"TRF"`, `"datasheet"`,
 * `"manufacturer"`) guards a different defect class (fabricated methodology
 * copy) over a different, narrower surface (`method-content.tsx` /
 * `MethodHint`). This file cannot import that constant without exporting it,
 * and Sprint 3 is authorised only a header-comment edit there.
 */
const FORBIDDEN_PEUKERT_READOUTS = ["Adjusted Peukert", "Effective Peukert"];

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
 * merely mentions the searched syntax rather than containing it as real code.
 * `engine-ieee485.ts` legitimately says "maxDOD ... are out of scope" in its
 * own header comment (P09) — a raw substring search would misreport that as
 * the arithmetic use case 3 below actually guards against.
 */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

describe("EBATT-457 (P09) — maxDOD / peukertN / industry margin stay reference-only (static guard)", () => {
  it("case 1 — non-vacuity: the src/lib walk found files and includes the engine", () => {
    const files = walkSourceFiles("src/lib");
    expect(
      files.length,
      "the src/lib walk found no .ts/.tsx files — this guard is scanning nothing",
    ).toBeGreaterThan(50);
    expect(
      files,
      "the src/lib walk did not find engine-ieee485.ts — this guard's target moved",
    ).toContain(ENGINE_MODULE);
  });

  it("case 2 — peukertN is absent from the sizing arithmetic", () => {
    const codeOnly = stripComments(read(ENGINE_MODULE));
    expect(
      codeOnly.includes("peukertN"),
      `${ENGINE_MODULE} contains "peukertN" — ADR-018 ruling (b) puts the ` +
        "Peukert exponent outside the IEEE 485 method entirely. It is a " +
        "reference value declared per chemistry in BATTERY_SPECS and must " +
        "never be read by the sizing arithmetic (spec §2.1).",
    ).toBe(false);
  });

  it("case 3 — maxDOD reaches the engine only via depth-of-discharge, never by direct arithmetic", () => {
    const rawSrc = read(ENGINE_MODULE);
    const codeOnly = stripComments(rawSrc);

    // Positive: the authorised carve-out (ADR-018 (b.11)) is wired.
    expect(
      codeOnly.includes("evaluateDepthOfDischarge"),
      `${ENGINE_MODULE} no longer imports evaluateDepthOfDischarge — the ` +
        "ADR-018 (b.11) depth-of-discharge validation warning is unwired.",
    ).toBe(true);

    // Negative: maxDOD does not appear in actual code at all — not just
    // "not adjacent to an operator". An operator-adjacency regex misses the
    // repo's own property-access idiom (`spec.maxDOD`, `BATTERY_SPECS[bt]
    // .maxDOD`) and every wiring form that reads maxDOD through a local
    // variable before using it. The engine's own comments legitimately say
    // "maxDOD ... out of scope" — stripComments removes those first so this
    // stays a code-only check.
    expect(
      codeOnly.includes("maxDOD"),
      `${ENGINE_MODULE} contains "maxDOD" outside of comments. ADR-018 ` +
        "ruling (b.11): maxDOD is a reference value that may be COMPARED " +
        "against an achieved depth (the depth-of-discharge module already " +
        "does this), never read into the sizing arithmetic.",
    ).toBe(false);
  });

  it("case 4 — industry-factors.ts has no importer under src/lib/calculations/server/", () => {
    const files = walkSourceFiles(SERVER_CALCULATIONS_DIR);
    expect(
      files.length,
      `the ${SERVER_CALCULATIONS_DIR} walk found no .ts/.tsx files — this ` +
        "guard is scanning nothing",
    ).toBeGreaterThan(0);

    const importPattern = /from\s+["'][^"']*industry-factors["']/;
    const offenders: string[] = [];
    for (const file of files) {
      if (file === INDUSTRY_FACTORS_MODULE) continue;
      if (importPattern.test(stripComments(read(file)))) offenders.push(file);
    }
    expect(
      offenders,
      "a file under src/lib/calculations/server/ imports industry-factors.ts:\n" +
        `${offenders.join("\n")}\n` +
        "No ADR authorises wiring INDUSTRY_FACTORS[...].additionalMargin into " +
        "the sizing arithmetic (spec §2.1). Its range (1.05-1.30) sits outside " +
        "IEEE 485 §6.3.3's recommended 10%-15% for switchgear (1.25), " +
        "rapsRemote (1.30) and hybridPower (1.25) — wiring it would breach " +
        "§6.3.3 under an IEEE 485 heading.",
    ).toEqual([]);
  });

  it("case 5 — no Peukert readout gains a third file under src/components/ (ADR-018 :393-396)", () => {
    const files = walkSourceFiles("src/components");
    expect(
      files.length,
      "the src/components walk found no .ts/.tsx files — this guard is scanning nothing",
    ).toBeGreaterThan(0);

    const offenders: string[] = [];
    for (const file of files) {
      const src = read(file);
      const hasReadout = FORBIDDEN_PEUKERT_READOUTS.some((needle) =>
        src.includes(needle),
      );
      if (hasReadout && !ALLOWED_PEUKERT_READOUT_FILES.includes(file)) {
        offenders.push(file);
      }
    }
    expect(
      offenders,
      "a file under src/components/ other than the two pre-existing " +
        `readout surfaces gained a Peukert readout:\n${offenders.join("\n")}\n` +
        '"No Peukert readout may be added to a user surface under this ' +
        'direction" — ADR-018 :393-396. This is a forward fence: the two ' +
        "allowlisted files are a pre-existing, out-of-scope readout (plan " +
        "items P09/P10), not new behaviour this spec authorises.",
    ).toEqual([]);
  });
});
