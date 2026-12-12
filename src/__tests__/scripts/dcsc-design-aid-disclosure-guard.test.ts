/**
 * EBATT-466 Sprint 5 guard (plan item A06): every live surface that renders the
 * DC System Configurator's capacity carries the ADR-017 (e) design-aid
 * disclosure, by symbol, and a new surface cannot appear without one.
 *
 * ADR-017 ruling (e), owner 2026-09-02: the IEEE 485 engine's capacity is the
 * figure a customer procures against and the DCSC's `optimumBatteryCapacityAh`
 * is a design aid. They disagree by +46.4 % and both reach a vendor quote
 * request. This guard fences the REACH of the disclosure, not its wording.
 *
 * Static-source only (`readFileSync` + regex, no component import, no network) —
 * the family convention at `dcsc-standard-attribution-guard.test.ts:6-13`. And
 * CONTENT-matched, never line-matched: two of this spec's own six anchors had
 * drifted before it was written (SPEC §1.5).
 *
 * SCOPING — read before adding an assertion.
 *
 * 1. DELIBERATELY SEPARATE FROM `DCSC_ATTRIBUTION_SURFACES` (A03 SCOPING 4):
 *    that registry asks "does this file attribute the capacity rating factor to
 *    IEEE 485?", this one asks "does it disclose that the capacity is a design
 *    aid?". `useRequestQuote.ts` is registered HERE precisely because it cannot
 *    be registered there — one irreducible D-2 conformance frame about a schema
 *    branch identifier (SPEC §5.4).
 *
 * 2. THE BARE-SUBSTRING TRAP — DO NOT BAN `design aid` AS A SUBSTRING (A-3).
 *    `dc-system-tools.ts` legitimately carries "…the optimum battery capacity
 *    this tool returns is a design aid, " inside the tool description Sprint 3
 *    case 14 REQUIRES, and three surfaces carry `data-testid=
 *    "dc-capacity-design-aid*"`. A substring ban is RED ON ARRIVAL at five
 *    measured sites, against strings earlier reviewed sprints deliberately
 *    shipped. A-3 instead bans the full NOTE TEXT on all six surfaces plus an
 *    exactly-quoted TAG literal on the one `DESIGN_AID_TAG` surface (both 0).
 *
 * 3. `__tests__`/`e2e` ARE EXCLUDED FROM THE A-4 WALK — a fixture is not a
 *    customer-facing surface. Load-bearing here where it was not for the donor
 *    walk (`ieee485-reference-only-parameters-guard.test.ts` case 5):
 *    `optimumBatteryCapacityAh` occurs in SEVEN test files under
 *    `src/components`, so an unfiltered walk reports seven false offenders.
 *
 * 4. A-6 IS A PERMANENT TRIPWIRE, NEVER TO BE DELETED. Red by design if a later
 *    edit collapses EBATT-462 (A02)'s CONDITIONAL `warnings` channel into this
 *    spec's STATIC label — the failure plan D8(a) prevents. Sibling of A03 D-6.
 */
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";
import {
  DESIGN_AID_NOTE,
  DESIGN_AID_TAG,
} from "@/lib/calculations/shared/reference-only-parameters";

const ROOT = process.cwd();

/** Every live surface rendering the DCSC capacity to a person or a model, with
 *  the symbol it must reference. Exhaustive as of 2026-09-03; re-verify before
 *  adding a row. See SCOPING 1 and 3. */
const DESIGN_AID_SURFACES: readonly [string, string][] = [
  ["src/components/tools/DcRecommendationCards.tsx", "DESIGN_AID_NOTE"],
  ["src/components/tools/DcSystemConfigReportPDF.tsx", "DESIGN_AID_NOTE"],
  ["src/components/ai/cards/dc-system-cards.tsx", "DESIGN_AID_NOTE"],
  // EBATT-679 Sprint 4: the DCSC branch of QuoteSourceCard moved here verbatim.
  ["src/components/quotes/DcscSourceDetails.tsx", "DESIGN_AID_NOTE"],
  ["src/hooks/useRequestQuote.ts", "DESIGN_AID_TAG"],
  // EBATT-729 Sprint 4: the serialiser that writes `capacityBasisNote` moved here.
  ["src/lib/quotes/dcsc-source-data.ts", "DESIGN_AID_NOTE"],
  ["src/lib/ai/tools/dc-system-tools.ts", "DESIGN_AID_NOTE"],
  // EBATT-486 Sprint 3: the Add Charger drawer now reads the DCSC capacity to
  // decide the PRD §9.2 sub-floor warning, so A-4's forward fence requires it
  // here. It renders DESIGN_AID_NOTE by symbol beside the recommendation cards.
  ["src/components/tools/AddChargerPanel.tsx", "DESIGN_AID_NOTE"],
];

/** The field the disclosure qualifies — A-1's anchor and A-4's needle. */
const CAPACITY_FIELD = "optimumBatteryCapacityAh";
/** `dc-system-tools.ts` declares the tool rather than rendering the field. */
const SURFACE_ANCHORS: Readonly<Record<string, string>> = {
  "src/lib/ai/tools/dc-system-tools.ts": "configureDcSystem",
};

const COMPONENTS_DIR = "src/components";
/** NOT a disclosure surface: it passes `optimumBatteryCapacityAh` to
 *  `buildDcscQuoteTitle` rather than rendering it, and the tag is applied inside
 *  that helper (`useRequestQuote.ts`, registered above). SPEC §1.5 / §5 A-4.
 *  Allowlisted BY NAME WITH THIS REASON — never widen the case instead. */
const A4_ALLOWLIST = ["src/components/tools/CosmicDcSystemConfigurator.tsx"];

/** A-6's anchors: A02's render surface and the type declaring its channel. */
const WARNINGS_SURFACE = "src/components/tools/DcRecommendationCards.tsx";
const DC_SYSTEM_TYPES = "src/lib/calculations/shared/dc-system-types.ts";

function readFileOrFail(path: string, what: string): string {
  // Fail loudly rather than passing silently on a renamed or deleted file.
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

const read = (rel: string): string => readFileOrFail(join(ROOT, rel), rel);

/** Strip the `import { ... } from ".../reference-only-parameters"` statement
 *  (single- or multi-line) so an import alone cannot satisfy A-2 forever after
 *  the rendered usage is deleted. Donor: `stripDisclosureImport` in
 *  `ieee485-displayed-parameter-guard.test.ts`. */
function stripDisclosureImport(src: string): string {
  return src.replace(
    /import\s*\{[^}]*\}\s*from\s*["'][^"']*reference-only-parameters["'];?/g,
    "",
  );
}

/** Strip block comments and whole-line `//` comments (donor: `stripComments` in
 *  `ieee485-reference-only-parameters-guard.test.ts`). APPLIED TO EVERY ANCHOR READ:
 *  a prose mention satisfies nothing. A-3 scans RAW — a paste in prose is still drift. */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

/** Recursively collect `.ts`/`.tsx` paths (repo-relative) under `dir`, SKIPPING
 *  `__tests__`/`e2e` — the donor walk's one required divergence (SCOPING 3). */
function walkSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(ROOT, dir))) {
    const relPath = `${dir}/${entry}`;
    const full = join(ROOT, relPath);
    if (statSync(full).isDirectory()) {
      if (entry === "__tests__" || entry === "e2e") continue;
      walkSourceFiles(relPath, found);
    } else if (extname(full) === ".ts" || extname(full) === ".tsx") {
      found.push(relPath);
    }
  }
  return found;
}

/** A03 D-2's attribution FRAMES, re-declared locally (module-local and
 *  unexported there; exporting them would edit an A04-contested file). Used by
 *  A-5 only. The `\b` on the symbol alternatives is Sprint 4's correction. */
const ATTRIBUTION_PATTERNS: readonly [RegExp, string][] = [
  [/(capacity\s+rating|\bK_?t\b|\bR_?t\b)[^.\n]{0,120}?(IEEE|485|§\s*6\.4)/gi, "capacity-rating → standard"],
  [/(IEEE|485|§\s*6\.4)[^.\n]{0,120}?(capacity\s+rating|\bK_?t\b|\bR_?t\b)/gi, "standard → capacity-rating"],
  [/(conforms?\s+to|compliant\s+with|per\s+IEEE|in\s+accordance\s+with)[^.\n]{0,60}?485/gi, "conformance frame"],
];

/** Applied to the MATCHED WINDOW only, never the line — A03 SCOPING 3. */
const NEGATION = /\b(no|not|never|neither|nor|cannot|can't|isn't|non-)\b/i;

/** Every un-negated attribution match in `text`. Regexes are cloned because
 *  `lastIndex` is mutated; the scan restarts one character after each match
 *  STARTS so a negated match cannot swallow a later un-negated one. */
function unNegatedHits(text: string): string[] {
  const hits: string[] = [];
  for (const line of text.split("\n")) {
    for (const [pattern, label] of ATTRIBUTION_PATTERNS) {
      const scanner = new RegExp(pattern.source, pattern.flags);
      let m: RegExpExecArray | null;
      while ((m = scanner.exec(line)) !== null) {
        if (!NEGATION.test(m[0])) hits.push(`[${label}] matched "${m[0]}"`);
        scanner.lastIndex = m.index + 1;
      }
    }
  }
  return hits;
}

describe("EBATT-466 A — the DCSC capacity is disclosed as a design aid, not the procurement figure", () => {
  it("A-1 — non-vacuity: every registered surface exists and still carries its anchor", () => {
    // NON-VACUITY FIRST. A-2/A-3 would pass on a renamed file whose anchor is prose.
    expect(
      DESIGN_AID_SURFACES.length,
      "the A06 disclosure surface set changed. A NEW surface rendering the DCSC " +
        "capacity must be added here AND the count updated; a silently deleted row " +
        "would green the whole suite. Do NOT merge into DCSC_ATTRIBUTION_SURFACES. " +
        "EBATT-729 Sprint 4: 7 → 8, the serialiser moved to src/lib/quotes/dcsc-source-data.ts",
    ).toBe(8);
    for (const [rel] of DESIGN_AID_SURFACES) {
      const anchor = SURFACE_ANCHORS[rel] ?? CAPACITY_FIELD;
      expect(
        stripComments(read(rel)),
        `${rel} no longer contains "${anchor}" — this guard is scanning the wrong ` +
          "file and its disclosure checks prove nothing",
      ).toContain(anchor);
    }
  });

  it("A-2 — disclosure reach: every surface uses its symbol outside its import and comments", () => {
    // Import- AND comment-stripped: neither bringing the symbol into scope nor
    // naming it in prose is a rendered disclosure. (Donor strips the import only.)
    for (const [rel, symbol] of DESIGN_AID_SURFACES) {
      expect(
        stripComments(stripDisclosureImport(read(rel))).includes(symbol),
        `${rel} is a registered A06 surface but does not USE ${symbol} in code ` +
          "outside its import — has the rendered disclosure been deleted, or retyped " +
          "as a literal instead of referencing the constant? ADR-017 (e) requires it.",
      ).toBe(true);
    }
  });

  it("A-3 — the disclosure is referenced by symbol, never retyped as a literal", () => {
    // Meaningful only WITH A-2, which proves the symbol IS referenced; a
    // standalone absence scan is vacuously green. SCOPING 2 says why this is
    // narrow rather than a bare `design aid` substring ban.
    const pasted = DESIGN_AID_SURFACES.filter(([rel]) =>
      read(rel).includes(DESIGN_AID_NOTE),
    ).map(([rel]) => rel);
    expect(
      pasted,
      `a surface carries the disclosure SENTENCE as text:\n${pasted.join("\n")}\n` +
        "A retyped sentence drifts from DESIGN_AID_NOTE while every test stays " +
        "green. Render the constant by symbol instead.",
    ).toEqual([]);

    // Built FROM the constant, never retyped: an exactly-quoted tag literal on
    // the one DESIGN_AID_TAG surface. Measured 0 on 2026-09-03.
    const tagLiteral = new RegExp(`["'\`]${DESIGN_AID_TAG}["'\`]`, "i");
    for (const [rel, symbol] of DESIGN_AID_SURFACES) {
      if (symbol !== "DESIGN_AID_TAG") continue;
      expect(
        tagLiteral.exec(read(rel))?.[0] ?? null,
        `${rel} carries the design-aid tag as a quoted literal. The RFQ title is ` +
          "supplier-facing; the tag must come from DESIGN_AID_TAG so a reword reaches it.",
      ).toBeNull();
    }
  });

  it("A-4 — forward fence: no unregistered src/components file renders the DCSC capacity", () => {
    const files = walkSourceFiles(COMPONENTS_DIR);
    expect(
      files.length,
      `the ${COMPONENTS_DIR} walk found no .ts/.tsx files — this guard scans nothing`,
    ).toBeGreaterThan(0);
    // The walk must reach the allowlisted file, or the allowlist is silently
    // doing nothing and this case proves less than it claims.
    expect(
      files,
      `the ${COMPONENTS_DIR} walk did not reach ${A4_ALLOWLIST[0]} — the walk or the ` +
        "allowlist has gone stale",
    ).toContain(A4_ALLOWLIST[0]);

    const registered = new Set(DESIGN_AID_SURFACES.map(([rel]) => rel));
    // Comment-stripped, so a comment naming the field is not an offender.
    const offenders = files.filter(
      (file) =>
        !registered.has(file) &&
        !A4_ALLOWLIST.includes(file) &&
        stripComments(read(file)).includes(CAPACITY_FIELD),
    );
    expect(
      offenders,
      `a file under ${COMPONENTS_DIR} outside the A06 registry renders ` +
        `"${CAPACITY_FIELD}":\n${offenders.join("\n")}\n` +
        "ADR-017 (e) requires every surface showing the DCSC capacity to disclose that " +
        "it is a design aid. Register it and render DESIGN_AID_NOTE — do NOT widen " +
        "A4_ALLOWLIST to green this.",
    ).toEqual([]);
  });

  it("A-5 — the constants state both halves of the ruling and claim no standard basis", () => {
    // Content-matched case-insensitively, so a reworded-but-complete sentence
    // passes and a truncated one fails. The unit-side sibling of §8.A RA-4.
    expect(
      /design aid/i.test(DESIGN_AID_NOTE),
      "DESIGN_AID_NOTE no longer says the capacity is a design aid — half of ADR-017 " +
        "ruling (e), and the reason this constant exists",
    ).toBe(true);
    expect(
      /not the procurement figure/i.test(DESIGN_AID_NOTE),
      "DESIGN_AID_NOTE no longer says the capacity is NOT the procurement figure. " +
        "Without that half a customer still cannot tell which of two numbers to buy " +
        "against — the gap ruling (e) was made to close.",
    ).toBe(true);
    for (const [name, value] of [
      ["DESIGN_AID_NOTE", DESIGN_AID_NOTE],
      ["DESIGN_AID_TAG", DESIGN_AID_TAG],
    ] as const) {
      const hits = unNegatedHits(value);
      expect(
        hits,
        `${name} carries an un-negated IEEE 485 attribution frame:\n${hits.join("\n")}\n` +
          "A03's D-2 scans it on six surfaces, so a bad string here goes red across " +
          "all of them. Reword the constant, do not relax D-2.",
      ).toEqual([]);
    }
  });

  it("A-6 — tripwire: A02's conditional warnings channel survives alongside this static label", () => {
    // RED BY DESIGN if a later edit collapses A02's conditional channel into A06's
    // static label (plan D8(a)): an always-true `warnings` entry would destroy A02's
    // contract that an absent safety disclosure and an empty one must not look
    // alike. NEVER DELETE THIS CASE — SCOPING 4. Stripped: the JSDoc quotes the decl.
    const cards = stripComments(read(WARNINGS_SURFACE));
    for (const anchor of ["requirement.warnings", "dc-requirement-warnings"]) {
      expect(
        cards,
        `${WARNINGS_SURFACE} no longer carries "${anchor}". EBATT-462 (A02)'s ` +
          "conditional sub-4.4 °C warnings block must render ALONGSIDE EBATT-466's " +
          "static design-aid note, never be replaced by it (plan D8(a)).",
      ).toContain(anchor);
    }
    expect(
      /warnings:\s*string\[\]/.test(stripComments(read(DC_SYSTEM_TYPES))),
      `${DC_SYSTEM_TYPES} no longer declares "warnings: string[]" on ` +
        "DcSystemDemandResult. A06's capacityBasisNote is a SECOND, static channel; " +
        "it does not subsume A02's conditional one.",
    ).toBe(true);
  });
});
