/**
 * EBATT-437 Sprint 5 guard: no IEEE 485 surface may label a section-scoped
 * quantity with the whole-cycle caption it replaced.
 *
 * WHAT THIS EXISTS TO CATCH. Sprint 3 re-keyed the duty-cycle table's columns to
 * §6.4.2's governing section: `t` became `end(S*) − start(P)` rather than time to
 * the end of discharge, the per-period term became the section's signed term, and
 * `worstCasePeriod` became `S*` — a COUNT of periods, not a period ordinal
 * (ADR-015 `:713`). Sprint 4 relabelled the four surfaces to match. Nothing fails
 * the build if that relabelling regresses: the captions are held only by render
 * tests over specific fixtures, so an edit restoring `t to End` or
 * `Worst-case period` on one surface would ship a caption that states a quantity
 * the engine no longer computes — the Claim ↔ Effect Parity defect ADR-015
 * `:728-753` adjudicates. This guard names it instead of requiring a human to.
 *
 * Static-source only: `readFileSync` + string/regex matching, no component
 * import, no JSX evaluation, no network — the family convention
 * (`ieee485-standard-attribution-guard.test.ts:15-16`,
 * `ieee485-methodology-claims-guard.test.ts:29-30`). Importing the calculators
 * would make this a render test and drag the whole calculator tree into a
 * `scripts/` guard.
 *
 * THIS GUARD DOES NOT REPLACE THE RENDER TESTS. Sprint 4 shipped
 * `src/__tests__/tools/ieee485-section-presentation.test.tsx` and
 * `src/__tests__/reports/ieee485-pdf-claim-content.test.ts`, which assert what a
 * user actually sees for a given result. This one asserts that the SOURCE still
 * carries the captions those tests exercise, on every surface, including the
 * paths a fixture happens not to reach. Do not merge them; do not weaken either
 * to make the other pass.
 *
 * THE PDF DELIBERATELY DIFFERS FROM COSMIC AND LEGACY. Sprint 4 (`ba9f058c`)
 * shipped `t to §-end` in the paid PDF and `t to section end` in the two
 * calculators, because the PDF's column is narrow. That divergence is INTENTIONAL
 * — a single global required-token list would be wrong, and "making them
 * consistent" would break the PDF's layout. Hence the per-site table below.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { IEEE485_OUT_OF_SECTION_CELL } from "@/lib/calculations/shared/constants-public";

const ROOT = process.cwd();

const PDF_REPORT = "src/components/tools/IEEE485PDFReport.tsx";
const COSMIC = "src/components/tools/CosmicIEEE485SizingCalculator.tsx";
const LEGACY = "src/components/tools/LegacyIEEE485SizingCalculator.tsx";
const CERT = "src/components/tools/IEEE485ComplianceCert.tsx";

/** The three surfaces that render the duty-cycle table itself. */
const TABLE_SURFACES = [PDF_REPORT, COSMIC, LEGACY] as const;

function readFileOrFail(rel: string, what: string): string {
  // Fail loudly rather than passing silently on a renamed or deleted file — the
  // `green board scanning nothing` failure this family calls out by name
  // (`ieee485-standard-attribution-guard.test.ts:205-209`).
  const path = join(ROOT, rel);
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

/**
 * The whole-cycle captions Sprint 4 retired, each with the reason it is wrong
 * now. Two of them are matched in a SCOPE-BOUNDED form rather than as a bare
 * substring, because the bare word is a legitimate identifier fragment elsewhere
 * (`maxCumulativeCellSize`, `uncorrectedCellSize`) — the exemplars'
 * false-positive discipline (`ieee485-methodology-claims-guard.test.ts:159-182`).
 * Narrowing a token further is preferable to dropping it.
 */
const PROHIBITED = [
  {
    // `t` is now measured to the end of the governing section, not to the end of
    // the discharge.
    label: "t to End",
    pattern: /t to End/,
  },
  {
    // The column holds the SECTION term, which is signed and section-scoped —
    // not a period's contribution to a running cumulative total.
    label: "Contrib (Ah)",
    pattern: /Contrib \(Ah\)/,
  },
  {
    // `worstCasePeriod` is `S*`, a COUNT of periods (ADR-015 :713). Labelling it
    // "worst-case period" asserts a period ordinal the field is not.
    label: "Worst-case period",
    pattern: /Worst-case period/i,
  },
  {
    label: "Worst Case",
    pattern: /Worst Case(?!\s*Kt)/,
  },
  {
    // The out-of-section cell is one exported glyph. An HTML entity would not
    // render in the PDF at all and would drift from the other two surfaces.
    label: "&mdash;",
    pattern: /&mdash;/,
  },
  {
    // Caption form only. `Cumulative` appears legitimately inside
    // `maxCumulativeCellSize` / `cumulativeCellSize`.
    label: "Cumulative (as a caption)",
    pattern: /(>\s*Cumulative\s*<|["'`]Cumulative[ "'`])/,
  },
  {
    // Caption form only. `Cell Size` appears legitimately in prose and in
    // `uncorrectedCellSize` labels.
    label: "Cell Size (as a column header)",
    pattern: /(>\s*Cell Size\s*<|["'`]Cell Size["'`])/,
  },
] as const;

/**
 * The matcher, factored out so the negative control can exercise it on a
 * synthetic string. Returns the labels of every retired caption present.
 */
export function findProhibited(source: string): string[] {
  return PROHIBITED.filter(({ pattern }) => pattern.test(source)).map(
    ({ label }) => label,
  );
}

/**
 * Per-site required captions. These are what make the prohibited list
 * non-vacuous: a guard that scans an emptied or renamed file and reports green is
 * worse than no guard.
 */
const REQUIRED: ReadonlyArray<{
  site: string;
  what: string;
  tokens: readonly string[];
}> = [
  {
    site: PDF_REPORT,
    what: "the paid PDF report",
    // `t to §-end` is the PDF's own spelling — see the header. Do not
    // "harmonise" it with the calculators' `t to section end`.
    tokens: [
      "t to §-end",
      "Section term (Ah)",
      "Cum. in section",
      "governing section",
      "IEEE485_OUT_OF_SECTION_CELL",
    ],
  },
  {
    site: COSMIC,
    what: "the Cosmic calculator",
    tokens: [
      "t to section end",
      "Section term (Ah)",
      "Cum. in section",
      "governing section",
      // The chart's `ReferenceArea` label over the governing span.
      "Governing section",
      "IEEE485_OUT_OF_SECTION_CELL",
    ],
  },
  {
    site: LEGACY,
    what: "the Legacy calculator",
    tokens: [
      "t to section end",
      "Section term (Ah)",
      "Cum. in section",
      "governing section",
      "Governing section",
      "IEEE485_OUT_OF_SECTION_CELL",
    ],
  },
  {
    site: CERT,
    what: "the compliance certificate",
    // D3: the certificate names the period `worstCaseKt` was read from, which is
    // reported separately from `S*`. It renders NO duty-cycle table, so it
    // carries no column captions and none may be required of it.
    tokens: ["worstCaseKtPeriod"],
  },
];

describe("EBATT-437 — no surface carries a retired whole-cycle caption", () => {
  it.each(REQUIRED.map((r) => r.site))("%s is free of retired captions", (site) => {
    const src = readFileOrFail(site, site);
    expect(findProhibited(src), `${site} carries retired caption(s)`).toEqual([]);
  });
});

describe("EBATT-437 — every surface still carries its section-scoped captions", () => {
  it.each(REQUIRED)("$what still labels the section quantities", ({ site, tokens }) => {
    const src = readFileOrFail(site, site);
    for (const token of tokens) {
      expect(
        src.includes(token),
        `${site} no longer contains the required caption ${JSON.stringify(token)}`,
      ).toBe(true);
    }
  });
});

describe("EBATT-437 — the out-of-section cell is one shared glyph (D2)", () => {
  it("is exactly the em dash U+2014", () => {
    expect(IEEE485_OUT_OF_SECTION_CELL).toBe("—");
    expect(IEEE485_OUT_OF_SECTION_CELL).toHaveLength(1);
  });

  it.each(TABLE_SURFACES)("%s imports the constant rather than inlining a dash", (site) => {
    const src = readFileOrFail(site, site);
    // The import block is multi-line, so match the symbol inside a `{ ... }`
    // clause that resolves to `constants-public` rather than a single line.
    expect(
      /import\s*\{[^}]*\bIEEE485_OUT_OF_SECTION_CELL\b[^}]*\}\s*from\s*"@\/lib\/calculations\/shared\/constants-public"/.test(
        src,
      ),
      `${site} must import IEEE485_OUT_OF_SECTION_CELL from constants-public`,
    ).toBe(true);
    // No hand-rolled stand-in for the same cell.
    expect(src).not.toMatch(/&mdash;/);
    expect(src).not.toMatch(/["'`]--["'`]/);
  });
});

describe("EBATT-437 — the guard discriminates (negative control)", () => {
  // Spec §5 Sprint 5 case 5 asks for a demonstration that the guard fails when a
  // retired caption returns. Shipped as a permanent self-test rather than a
  // transient manual edit — precedent `ci-workflow-mirror-guard.test.ts:113`,
  // "a silently-unmutated fixture yields a green test that proves nothing".
  it("flags a restored whole-cycle caption", () => {
    expect(findProhibited('<th>{"t to End"}</th>')).toContain("t to End");
    expect(findProhibited("<Text>Contrib (Ah)</Text>")).toContain("Contrib (Ah)");
    expect(findProhibited("<th>Worst-case period</th>")).toContain(
      "Worst-case period",
    );
    expect(findProhibited("<td>&mdash;</td>")).toContain("&mdash;");
    expect(findProhibited("<th>Cumulative</th>")).toContain(
      "Cumulative (as a caption)",
    );
    expect(findProhibited('<th>"Cell Size"</th>')).toContain(
      "Cell Size (as a column header)",
    );
  });

  it("does not flag the legitimate identifiers the scope-bounding protects", () => {
    // These are the exact fragments that would make a bare-substring match red on
    // shipped, correct code.
    expect(findProhibited("const { maxCumulativeCellSize } = result;")).toEqual([]);
    expect(findProhibited("period.cumulativeCellSize.toFixed(2)")).toEqual([]);
    expect(findProhibited("result.uncorrectedCellSize")).toEqual([]);
    // `Worst Case Kt` is a live certificate label and must not be caught.
    expect(findProhibited("<Text>Worst Case Kt</Text>")).toEqual([]);
  });
});
