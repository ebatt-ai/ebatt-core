/**
 * EBATT-422 Sprint 2 guard: no shipped surface may attribute a design-margin
 * range to IEEE 485 that `docs/references/IEEE485-SOURCES.md` does not record.
 *
 * Three user-facing surfaces, plus the paid PDF, told the operator that
 * "IEEE 485 recommends 10-25% margin for end-of-life capacity". The repository's
 * only admissible authority for the standard, `IEEE485-SOURCES.md` §6.3.3,
 * records the provision as "add 10% to 15% to the cell size determined by
 * calculations" — and records NO purpose statement for it, which is why Sprint 1
 * deleted the end-of-life clause rather than rewriting it (spec §2.2). The upper
 * bound the product stated was 10 points above the standard's. This guard makes
 * a third drift of a standards-attribution string fail the build instead of
 * requiring a third human to notice it.
 *
 * Static-source only: `readFileSync` + regex, no JSX evaluation, no component
 * import, no network — the family convention
 * (`ieee485-methodology-claims-guard.test.ts:29-33`,
 * `ieee485-ui-body-contract-guard.test.ts:23-27`). Importing the calculators
 * would make this a render test and drag the whole calculator tree into a
 * `scripts/` guard. Every assertion matches on CONTENT, never on line number
 * (spec §2.4) — the line numbers in this header are navigational aids that have
 * already drifted once between authoring and implementation.
 *
 * THIS GUARD DOES NOT OVERLAP EBATT-412's.
 * `ieee485-methodology-claims-guard.test.ts` covers fabricated CLAUSE CITATIONS
 * in `method-content.tsx` and Cosmic's `MethodHint` region. This one covers a
 * NUMERIC RANGE ATTRIBUTED TO THE STANDARD on the input form and in the paid
 * deliverable. Do not merge them; do not weaken either to make the other pass.
 *
 * WHEN REMOVING THIS FILE IS CORRECT: never, while any surface states an
 * IEEE 485 design-margin range. If §6.3.3's recorded text in
 * `IEEE485-SOURCES.md` is ever revised, update `CORRECT_RANGE` and the shipped
 * copy together — do not delete the guard.
 *
 * G6 (EBATT-457 Sprint 4) extends this file's census beyond `ATTRIBUTION_SITES`
 * for exactly one additional file: `src/lib/batteries/taxonomy.ts`. That is a
 * DIFFERENT defect class — misattributed §5.2/§5.3 clause citations on two
 * `electrical_params` terms (ADR-017 §3.11), not a design-margin range — so it
 * is its own dedicated case rather than a fifth `ATTRIBUTION_SITES` entry:
 * G1-G4's assertions are tuned to the WRONG_RANGE/CORRECT_RANGE pair, which has
 * no bearing on taxonomy.ts. `src/lib` stays excluded from G5's `walkSourceFiles`
 * bound (see the comment above it) — G6 covers the one `src/lib` file this spec
 * touches by a direct, named read, not by widening G5's walk.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";

const ROOT = process.cwd();

/** The four surfaces that attribute a design-margin range to IEEE 485. */
const ATTRIBUTION_SITES = [
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
  "src/hooks/useIEEE485CalculatorState.ts",
  "src/components/tools/IEEE485PDFReport.tsx",
] as const;

/**
 * Three spellings, deliberately, and the third is the one that matters.
 *
 * Cosmic ships U+2013 EN DASH and Legacy ships U+002D HYPHEN-MINUS for the same
 * sentence, so a single-dash alternation guards only one of them. The paid PDF
 * spells the SAME claim as prose — `10% to 25%`, no dash at all — so a dash-only
 * class cannot see it, and that is exactly how the fourth site survived a manual
 * sweep AND an earlier draft of this guard (spec §4.5). A regex derived from the
 * sites already found can only ever find sites spelled like them; the separator
 * must be a union of the dashes AND the word `to`, with the first `%` optional.
 *
 * The `%?` is load-bearing, not defensive. The PDF differs from the other three
 * in TWO ways, not one: the word `to` instead of a dash, AND a `%` sign before
 * the separator. A union that adds only `to` still misses it.
 *
 * Widening to `to` is safe, and that was MEASURED rather than assumed: the only
 * other `10..15%`/`10..25%` strings in the repo are `sds-content.ts` (sulfuric
 * acid concentration, lithium electrolyte / current-collector mass fractions),
 * which sit in `src/lib` — outside G5's `src/components`+`src/hooks` bound — AND
 * carry no same-line `IEEE 485`. Two independent exclusions, either sufficient.
 *
 * BOTH patterns are widened here, and they are not the same kind of change.
 * WRONG_RANGE is used as an ABSENCE assertion (G1, G5), so widening it is
 * strictly STRONGER — more strings count as the defect. CORRECT_RANGE is used as
 * a PRESENCE assertion (G2), so widening it is strictly WEAKER, and that needs
 * its own justification rather than riding along:
 *
 *   1. It admits exactly one new form, `10% to 15%`, which is the correct claim
 *      spelled the way the PDF spells it. Widening a positive assertion is only
 *      a weakening when it admits strings you do NOT want to accept.
 *   2. What else it now lets through was measured, not assumed: `sds-content.ts`
 *      matches the widened CORRECT_RANGE. That is inert because CORRECT_RANGE is
 *      only ever applied to the four explicitly named ATTRIBUTION_SITES — it is
 *      NEVER used in G5's directory walk. If a later change puts CORRECT_RANGE
 *      into a walk, this exclusion evaporates and the same-line `IEEE 485`
 *      conjunct must be added to it too.
 *
 * The §5.3 runtime CORRECT_RANGE (`e2e/ebatt-422-design-margin-claim.runtime.spec.ts`)
 * is deliberately NOT widened; see the comment there. Different section,
 * different reason — do not "make them consistent".
 *
 * IF YOU WIDEN OR NARROW `SEP`, re-run the compiled pattern against the real
 * strings read from the four files, the way this one was. Do not read the
 * pattern and reason that it ought to match.
 */
const SEP = String.raw`\s*%?\s*(?:[-–—]|to)\s*`;
const WRONG_RANGE = new RegExp(String.raw`10${SEP}25\s*%`);
const CORRECT_RANGE = new RegExp(String.raw`10${SEP}15\s*%`);

/** Attribution, not description: copy that speaks FOR the standard. */
const ATTRIBUTES_TO_STANDARD = /IEEE\s*485/i;

/** The 15% default is CORRECT — it is the top of §6.3.3's real range. */
const SHIPPED_DEFAULT = 'useState("1.15")';

/** EBATT-486 (#922) — the FACTOR spelling of the design-margin range.
 *  `1.10–1.25` carries no `%`, so WRONG_RANGE above cannot see it; that is how
 *  input-templates.ts:94 survived EBATT-422's sweep. Separate constant, not a
 *  widened SEP: WRONG_RANGE/CORRECT_RANGE are consumed by G1/G2/G3/G5 over four
 *  registered sites and a 100+-file walk (guard header: re-run any SEP change
 *  against the real strings).
 *
 *  A RANGE, never a bare factor. The `1\.[12]\d` lower bound and the mandatory
 *  separator are both load-bearing: input-templates.ts:151 legitimately ships
 *  `'Capacity degradation over battery life (IEEE 485: 1.25)'` — the AGING
 *  factor, §6.3.4, correctly attributed and NOT a range. A pattern matching a
 *  bare `1.25` near `IEEE 485` is RED ON ARRIVAL against a correct string.
 *  MEASURED at 8eb82213, not assumed: `grep -rn "1\.10.\?1\.25\|1\.10.\?1\.15"
 *  src scripts e2e` returns exactly two hits — input-templates.ts:94 (the
 *  defect) and src/lib/substation/types.ts:70 (a doc comment carrying the
 *  CORRECT 1.10–1.15, and outside this walk's bound regardless). */
const FACTOR_DASH = String.raw`\s*(?:[-‐–—―−]|to)\s*`;
const WRONG_FACTOR_RANGE = new RegExp(String.raw`1\.1[05]${FACTOR_DASH}1\.2\d`);

/** Bounded to src/lib/ai/tools/ — NOT all of src/lib. G5's header records why a
 *  repo-wide sweep is forbidden (src/lib/deliverables/sds-content.ts carries
 *  `10-25% by weight` for sulfuric acid). This walk is narrower still. */
const AI_TOOLS_DIR = "src/lib/ai/tools";

function readFileOrFail(path: string, what: string): string {
  // Fail loudly rather than passing silently on a renamed or deleted file.
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

/** Strip block comments and whole-line `//` comments. Donor: `stripComments` in
 *  `ieee485-reference-only-parameters-guard.test.ts:104-110`, applied to the A-1/A-6
 *  anchor reads of `dcsc-design-aid-disclosure-guard.test.ts` by `e8d5e2c2` / `194f93a9`.
 *
 *  APPLIED TO G2, G3 AND G4's ANCHOR/PRESENCE READS. G6's presence reads are a
 *  MEASURED EXCEPTION and stay raw — every one of them is enumerated below.
 *  Absence reads stay RAW — G1, G5, G7's recombination check and G7's §6.3.4
 *  tripwire — because a banned string pasted into prose is still drift. Stripping a
 *  presence check strengthens it; stripping an absence check weakens it. Do not
 *  "make them consistent".
 *
 *  THE EXCEPTION — G6 READS RAW THROUGHOUT. All FIVE of its presence/anchor
 *  assertions run on the single raw `src` bound at `:321`: the non-vacuity anchor
 *  (`:327`), the two non-corruption citations (`:345`, `:351`), and the two
 *  Temperature-Coefficient term reads (`:363`, the slice start, and `:372`, the
 *  term-scoped §6.3.2 citation). Measured 2026-09-04 on 0c7cc518 — all FOUR anchors
 *  EBATT-468 §10 names are code-borne and occur once each (`taxonomy.ts:62`
 *  "IEEE 485-2020 §4.2", `:518` "End-of-Discharge Voltage", `:548` "Temperature
 *  Coefficient", `:671` "IEEE 450-2010 §6"), and all four survive stripping, so G6
 *  carries no live vacuity and §10 scopes it out. This paragraph enumerates every
 *  excepted read rather than omitting them because an unqualified "EVERY" that is
 *  false at a read site is the very defect `194f93a9` was authored to fix.
 *
 *  IF YOU TOUCH G6, DO NOT REPOINT `:321` WHOLESALE. That one binding also feeds
 *  G6's ABSENCE reads — `:334` (the §5.2/§5.3 misattribution check) and `:387` (the
 *  §6.3.3 / IEEE485_DESIGN_MARGIN_CLAUSE tripwire) — so a one-line flip to
 *  `readCode` would strip both and create exactly the weakening forbidden above.
 *  Add a SECOND binding the way G7 does: raw `src` for the absence reads (`:397`),
 *  `stripComments(src)` for the presence reads (`:419`).
 *
 *  KNOWN GAP, stated rather than implied: a TRAILING `// …` on a code line survives
 *  this, because the line does not start with `//`. Both donors share the gap. It is
 *  not closed here — closing it needs a tokenizer, and every anchor this file reads was
 *  measured against it (EBATT-468 §2). */
function stripComments(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .filter((line) => !line.trim().startsWith("//"))
    .join("\n");
}

/**
 * Read a registered ATTRIBUTION_SITES entry and strip its comments, for
 * anchor/presence reads only. Takes the REPO-RELATIVE site string and joins
 * `ROOT` itself, so a call site converted from `readFileOrFail(join(ROOT, site),
 * site)` must drop its own `join` — do not leave a double-join.
 */
function readCode(rel: string): string {
  return stripComments(readFileOrFail(join(ROOT, rel), rel));
}

/**
 * G5's scan set. Bounded to `src/components` and `src/hooks` ON PURPOSE:
 * `src/lib/deliverables/sds-content.ts` legitimately carries `10-25% by weight`
 * for sulfuric acid concentration. It is in `src/lib`, so this bound already
 * excludes it — and G5's same-line `IEEE 485` conjunct would exclude it
 * regardless. DO NOT WIDEN G5 TO ALL OF `src/` without keeping both
 * protections; a repo-wide sweep would corrupt a safety-data-sheet fact.
 */
function walkSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walkSourceFiles(full, found);
    else if (/\.tsx?$/.test(full)) found.push(full);
  }
  return found;
}

describe("IEEE 485 design-margin range attribution tracks IEEE485-SOURCES.md §6.3.3 (EBATT-422)", () => {
  it("G1 — no attribution site states the false 10-25% range", () => {
    // ABSENCE — reads RAW `readFileOrFail` ON PURPOSE. A false 10-25% range
    // pasted into a comment on a file that ships to customers is still a
    // claim-parity defect. Stripping would WEAKEN this. Do not "make them
    // consistent" with G2-G4 below.
    for (const site of ATTRIBUTION_SITES) {
      const src = readFileOrFail(join(ROOT, site), site);
      expect(
        WRONG_RANGE.test(src),
        `${site} states a 10-25% IEEE 485 design margin. ` +
          "docs/references/IEEE485-SOURCES.md §6.3.3 records the provision as " +
          '"add 10% to 15% to the cell size determined by calculations" — the ' +
          "standard's range is 10-15%, and 25% is 10 points above it. This is a " +
          "claim-parity defect on a tool sold on IEEE Std 485-2020 conformance. " +
          "Correct the copy; do not widen this guard",
      ).toBe(false);
    }
  });

  it("G2 — every attribution site states the correct 10-15% range", () => {
    // Positive pin. Without G2, deleting the helper text entirely satisfies G1.
    // COMMENT-STRIPPED: useIEEE485CalculatorState.ts:238 is a whole-line `//`
    // comment carrying `10-15%` sitting above the real string at :242, so a raw
    // read is satisfied by prose on that site. Measured 2026-09-04 on 0c7cc518:
    // that hook is the ONLY one of the four sites whose match count changes
    // under stripping (2 -> 1); the other three are 1 -> 1 and are hardened,
    // not fixed.
    for (const site of ATTRIBUTION_SITES) {
      const src = readCode(site);
      expect(
        CORRECT_RANGE.test(src),
        `${site} no longer states the 10-15% design-margin range recorded in ` +
          "docs/references/IEEE485-SOURCES.md §6.3.3. Either the copy was " +
          "deleted (G1 alone would not notice) or it was respelled into a form " +
          "the separator union does not cover — re-run the compiled pattern " +
          "against the literal string before touching this assertion",
      ).toBe(true);
    }
  });

  it("G3 — the correct range is still ATTRIBUTED to the standard, on its own line", () => {
    // Pins that the copy still names the standard, so G1+G2 cannot be satisfied
    // by an unattributed sentence. The same-line conjunct is what makes this
    // real: a file-level `IEEE 485` check would pass on all four sites even if
    // the words were stripped from the range sentence itself, since every one of
    // these files names the standard elsewhere. Verified: each site has exactly
    // one CORRECT_RANGE line carrying `IEEE 485`.
    // COMMENT-STRIPPED, prophylactically: hook `:238` lacks `IEEE 485`, so G3
    // was never satisfied by it (measured 2026-09-04 on 0c7cc518 — 1 attributed
    // line raw AND stripped on all four sites, and on the hook it is `:242`).
    // Hardened against a future attributed comment, not currently vacuous.
    for (const site of ATTRIBUTION_SITES) {
      const src = readCode(site);
      const attributed = src
        .split("\n")
        .filter((line) => CORRECT_RANGE.test(line) && ATTRIBUTES_TO_STANDARD.test(line));
      expect(
        attributed.length,
        `${site} states a 10-15% range but no single line both states it and ` +
          "names IEEE 485. An unattributed range satisfies G1 and G2 while " +
          "silently dropping the provenance that makes the claim checkable " +
          "against IEEE485-SOURCES.md §6.3.3",
      ).toBeGreaterThan(0);
    }
  });

  it("G4 — the shipped 1.15 design-margin default is unchanged", () => {
    // 1.15 = 15%, the TOP of §6.3.3's real range, and therefore correct. This
    // spec narrows the STATED range from 10-25% to 10-15%; it must not tempt a
    // later author into "aligning" the default downward. Nothing in EBATT-422
    // changes a computed result (spec §7).
    // COMMENT-STRIPPED, prophylactically: the `useState("1.15")` anchor at hook
    // `:165` is code-borne and survives stripping despite its TRAILING
    // `// 15% margin default per IEEE 485` (the known trailing-comment gap works
    // in our favour here). Measured 2026-09-04 on 0c7cc518 — hardened against a
    // future commented-out copy of the anchor, not currently vacuous.
    const site = "src/hooks/useIEEE485CalculatorState.ts";
    expect(
      readCode(site),
      `${site} no longer initialises designMargin with ${SHIPPED_DEFAULT}. The ` +
        "1.15 default is CORRECT — 15% is the top of IEEE485-SOURCES.md §6.3.3's " +
        "recommended range, not a value EBATT-422 narrowed. Changing it moves a " +
        "computed capacity, which this spec forbids",
    ).toContain(SHIPPED_DEFAULT);
  });

  it("G5 — CLASS NET: no line in src/components or src/hooks pairs 10-25% with IEEE 485", () => {
    // Catches a FIFTH site appearing later — the failure this guard exists to
    // prevent. The fourth already existed and a dash-only pattern could not see
    // it (spec §4.5), which is why SEP is a union of dashes AND `to`.
    const files = [
      ...walkSourceFiles(join(ROOT, "src/components")),
      ...walkSourceFiles(join(ROOT, "src/hooks")),
    ];
    // NON-VACUITY FIRST. This is an absence check over a walked set: a renamed
    // directory or a broken walk would report green while scanning nothing.
    expect(
      files.length,
      "the src/components + src/hooks walk found no .ts/.tsx files — this " +
        "class net is scanning nothing and its absence check proves nothing",
    ).toBeGreaterThan(100);

    // ABSENCE — reads RAW `readFileSync` ON PURPOSE, like G1. A false 10-25%
    // range pasted into a comment on a shipped file is still a claim-parity
    // defect; stripping would WEAKEN this. `readCode` would not apply here even
    // mechanically: it takes a repo-relative path and this walk yields absolute
    // ones. Do not "make them consistent" with G2-G4 above.
    const offenders: string[] = [];
    for (const file of files) {
      readFileSync(file, "utf-8")
        .split("\n")
        .forEach((line, index) => {
          if (WRONG_RANGE.test(line) && ATTRIBUTES_TO_STANDARD.test(line)) {
            offenders.push(`${file.slice(ROOT.length + 1)}:${index + 1}: ${line.trim()}`);
          }
        });
    }
    expect(
      offenders,
      "a NEW surface attributes a 10-25% design margin to IEEE 485:\n" +
        offenders.join("\n") +
        "\nIEEE485-SOURCES.md §6.3.3 records 10-15%. Correct the copy. If this " +
        "is a legitimate non-IEEE-485 use of the numbers 10 and 25 that happens " +
        "to share a line with the standard's name, split the line — do not " +
        "narrow SEP or unbound this walk (src/lib/deliverables/sds-content.ts " +
        "carries `10-25% by weight` for sulfuric acid and must stay untouched)",
    ).toEqual([]);
  });

  it("G6 — taxonomy.ts no longer misattributes End-of-Discharge Voltage / Temperature Coefficient to §5.2/§5.3 (EBATT-457 Sprint 4, ADR-017 §3.11)", () => {
    const site = "src/lib/batteries/taxonomy.ts";
    const src = readFileOrFail(join(ROOT, site), site);

    // NON-VACUITY FIRST — the family idiom (G5 above;
    // ieee485-reference-only-parameters-guard.test.ts:108-118). An absence
    // check over a file that no longer holds these terms proves nothing.
    expect(
      src.includes("End-of-Discharge Voltage") && src.includes("Temperature Coefficient"),
      `${site} no longer defines "End-of-Discharge Voltage" and/or ` +
        '"Temperature Coefficient" — the absence check below would be vacuous',
    ).toBe(true);

    // ABSENCE: neither term (nor anything else in the file) may cite §5.2/§5.3.
    expect(
      /(?:Section|§)\s*5\.[23]/.test(src),
      `${site} still attributes a term to "Section 5.2/5.3" / "§5.2/§5.3" — ` +
        "ADR-017 §3.11 rules both a misattribution; EBATT-457 Sprint 4 must " +
        "remove them. Do not weaken this guard",
    ).toBe(false);

    // NON-CORRUPTION: at least one verified-correct neighbour citation on each
    // side of the two edited lines still survives, so a future blanket
    // "Section"/"§" replace across this file trips this guard instead of
    // silently corrupting citations ADR-017 §3.11.3 already verified correct.
    expect(
      src.includes("IEEE 485-2020 §4.2"),
      `${site} no longer carries the verified-correct "IEEE 485-2020 §4.2" ` +
        "citation (ADR-017 §3.11.3) — a blanket edit may have corrupted an " +
        "unrelated, already-correct citation. Investigate before proceeding",
    ).toBe(true);
    expect(
      src.includes("IEEE 450-2010 §6"),
      `${site} no longer carries the verified-correct "IEEE 450-2010 §6" ` +
        "citation (ADR-017 §3.11.3, a different standard from IEEE 485) — a " +
        "blanket edit may have corrupted an unrelated citation",
    ).toBe(true);

    // The §6.3.2 correction is present ON THE TEMPERATURE COEFFICIENT TERM
    // ITSELF — sliced out of `src` so a bare import at the top of the file
    // (`:6`) cannot hold this assertion up on its own. A file-level `src.includes`
    // check is satisfied by the import alone even if the term's own `ieeeRef`
    // is later respelled to a different clause (review finding 1, EBATT-457
    // Sprint 4 re-dispatch).
    const tempCoeffStart = src.indexOf('canonical: "Temperature Coefficient"');
    expect(
      tempCoeffStart,
      `${site} does not define a "Temperature Coefficient" entry — the ` +
        "term-scoped slice below cannot be computed",
    ).toBeGreaterThan(-1);
    const tempCoeffEnd = src.indexOf("\n  },", tempCoeffStart);
    const tempCoeffTerm = src.slice(tempCoeffStart, tempCoeffEnd);
    expect(
      tempCoeffTerm.includes("IEEE 485-2020 §6.3.2") ||
        /IEEE485_TEMPERATURE_CLAUSE/.test(tempCoeffTerm),
      `${site}'s Temperature Coefficient entry does not carry the corrected ` +
        '"IEEE 485-2020 §6.3.2" citation (or a reference to ' +
        "IEEE485_TEMPERATURE_CLAUSE) — ADR-017 §3.11.1 / IEEE485-SOURCES.md:60",
    ).toBe(true);

    // NEGATIVE TRIPWIRE: §6.3.3 (the design-margin clause, EBATT-422) must never
    // appear in this file — it governs a different provision than Temperature
    // Coefficient's §6.3.2. This is the exact R1 regression this guard exists to
    // catch: taxonomy.ts:555 respelled to "§6.3.3" while the
    // IEEE485_TEMPERATURE_CLAUSE import at :6 sits unused. Neither tsc
    // (no noUnusedLocals) nor eslint (no-unused-vars is "warn") would flag that
    // orphaned import, so this assertion is the only thing that would.
    expect(
      /§\s*6\.3\.3/.test(src) || /IEEE485_DESIGN_MARGIN_CLAUSE/.test(src),
      `${site} references §6.3.3 or IEEE485_DESIGN_MARGIN_CLAUSE — that clause ` +
        "governs the design-margin range (EBATT-422), not Temperature " +
        "Coefficient (§6.3.2). This is the R1 misattribution-on-the-wrong-clause " +
        "defect this guard exists to catch",
    ).toBe(false);
  });

  it("G7 — the paid PDF states the aging factor's own clause and never pairs it with the design-margin clause (ADR-017 §3.11, EBATT-425 §4.2, EBATT-464 Sprint 2)", () => {
    const site = "src/components/tools/IEEE485PDFReport.tsx";
    const src = readFileOrFail(join(ROOT, site), site);

    // Normalise BOTH kinds of JSX line-break padding, so the assertions below
    // are decided by the CITATION and not by where a formatter chose to break
    // the line. Two steps, because collapsing whitespace alone is not enough:
    // a JSX bullet split across lines gains a literal `{" "}` token (the
    // design-margin bullet at :961-962 carries one today, because joined it
    // exceeds 80 chars), which survives a `\s+` collapse and defeats the
    // match. The aging bullet is currently whole at 76 chars, but nothing
    // enforces that — no .prettierrc, no format script, no max-len rule — so a
    // reword crossing 80 would split it and a naive guard would go red for a
    // FORMATTING reason while the clause stayed perfectly correct. A guard that
    // cries wolf gets deleted. (EBATT-464 Sprint 1 plan, D1.)
    const flatten = (text: string): string =>
      text.replace(/\{\s*["']\s*["']\s*\}/g, " ").replace(/\s+/g, " ");

    // RAW, comments included — for the ABSENCE checks only.
    const flat = flatten(src);

    // COMMENT-STRIPPED, and stripped BEFORE flattening, never after: the `\s+` collapse
    // joins the whole file onto one line, after which the whole-line `//` filter can
    // never match anything and `stripComments` silently degrades to block-comments-only.
    const code = flatten(stripComments(src));

    // NON-VACUITY FIRST — the family idiom (G5, G6 above). COMMENT-STRIPPED:
    // IEEE485PDFReport.tsx:948 is the JSX comment `{/* Engineering Notes */}`,
    // sitting directly above the heading it names at :950. Read raw, this anchor
    // is satisfied by the comment alone and cannot fail for its own reason —
    // the A-1/A-6 defect closed by e8d5e2c2 (EBATT-466 Sprint 5), third instance.
    expect(
      code.includes("Engineering Notes"),
      `${site} no longer renders the Engineering Notes block — the checks below would be vacuous`,
    ).toBe(true);

    // The two factors must not share one sentence, whatever clause it cites.
    // ABSENCE — reads RAW `flat` ON PURPOSE. A recombined bullet pasted into a
    // comment is still the drift EBATT-425 §4.2 ruled against. Do not strip here.
    expect(
      /Design margin and aging factor/i.test(flat),
      `${site} gives ONE clause for design margin AND the aging factor. They are ` +
        "§6.3.3 and §6.3.4 (IEEE485-SOURCES.md:148-158). EBATT-425 SPEC §4.2 ruled " +
        "this line SPLIT INTO TWO BULLETS and predicted that renumbering it instead " +
        "would hide the misattribution. Do not recombine these bullets",
    ).toBe(false);

    // POSITIVE: the aging bullet renders from the constant, not a hand-typed literal.
    expect(
      code.includes("• Aging factor per IEEE Std 485-2020 {IEEE485_AGING_CLAUSE}"),
      `${site} does not render the aging bullet from IEEE485_AGING_CLAUSE`,
    ).toBe(true);

    // POSITIVE: the design-margin bullet still renders from ITS constant, so a
    // future edit cannot satisfy the check above by deleting the sibling.
    expect(
      code.includes("• Design margin per IEEE Std 485-2020 {IEEE485_DESIGN_MARGIN_CLAUSE}"),
      `${site} does not render the design-margin bullet from IEEE485_DESIGN_MARGIN_CLAUSE`,
    ).toBe(true);

    // NEGATIVE TRIPWIRE: no hand-typed §6.3.4 may reappear in this file — that is
    // the drift surface EBATT-464 Sprint 2 exists to remove (ADR-017 §3.11.4).
    // PASTE-DETECTION — reads RAW `src` ON PURPOSE. A hand-typed §6.3.4 parked in
    // a comment is exactly the drift this tripwire exists to catch. Do not strip.
    expect(
      /§\s*6\.3\.4/.test(src),
      `${site} hand-types "§6.3.4" instead of importing IEEE485_AGING_CLAUSE — ` +
        "ADR-017 §3.11.4 rules hand-typed replacements a new drift surface",
    ).toBe(false);
  });

  it("G8 — no file under src/lib/ai/tools states a factor-form design-margin range above §6.3.3's 1.15 (EBATT-486, #922)", () => {
    const files = walkSourceFiles(join(ROOT, AI_TOOLS_DIR));
    // NON-VACUITY FIRST — the family idiom (G5, G6). An absence check over a
    // walked set reports green while scanning nothing if the directory moves.
    expect(
      files.length,
      `the ${AI_TOOLS_DIR} walk found no .ts/.tsx files — this case scans nothing`,
    ).toBeGreaterThan(0);

    // ANCHOR: the corrected string must still be there, attributed. Without this,
    // deleting the hint entirely satisfies the absence check below (G2's lesson).
    const templates = readFileOrFail(
      join(ROOT, "src/lib/ai/tools/input-templates.ts"),
      "input-templates.ts",
    );
    const attributed = templates
      .split("\n")
      .filter((line) => /1\.10[-‐–—―−]1\.15/.test(line) && ATTRIBUTES_TO_STANDARD.test(line));
    expect(
      attributed.length,
      "input-templates.ts no longer states an IEEE 485 design-margin range of " +
        "1.10-1.15 on one attributed line — either the hint was deleted (the " +
        "absence check below would not notice) or it was respelled into a form " +
        "this pattern does not cover. Re-run the compiled regex against the " +
        "literal before touching this assertion",
    ).toBe(1);

    // ABSENCE — reads RAW, like G1 and G5. A false range pasted into a comment on
    // a file that feeds the assistant's input form is still a claim-parity defect.
    const offenders: string[] = [];
    for (const file of files) {
      readFileSync(file, "utf-8")
        .split("\n")
        .forEach((line, index) => {
          if (WRONG_FACTOR_RANGE.test(line) && ATTRIBUTES_TO_STANDARD.test(line)) {
            offenders.push(`${file.slice(ROOT.length + 1)}:${index + 1}: ${line.trim()}`);
          }
        });
    }
    expect(
      offenders,
      "a surface under src/lib/ai/tools attributes a design-margin range topping " +
        `out above 1.15 to IEEE 485:\n${offenders.join("\n")}\n` +
        "IEEE485-SOURCES.md §6.3.3 records 10%-15%, i.e. 1.10-1.15. Correct the " +
        "copy; do not narrow WRONG_FACTOR_RANGE. NOTE: the AGING factor 1.25 " +
        "(§6.3.4, input-templates.ts:151) is a SINGLE VALUE, correctly " +
        "attributed, and is not a range — if you are here because of that line, " +
        "the pattern has been broken, not the copy",
    ).toEqual([]);
  });
});
