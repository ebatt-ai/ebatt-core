/**
 * EBATT-463 Sprint 2 guard: the DC System Configurator's capacity rating factor
 * may never be attributed to IEEE 485, and no invented manufacturer provenance
 * may be substituted for the ported table.
 *
 * Static-source only: `readFileSync` + regex, no JSX and no network — the family
 * convention (`ieee485-methodology-claims-guard.test.ts:50-56`). Importing
 * `DcSystemConfigReportPDF` would make this a component test and drag
 * `@react-pdf/renderer` into a `scripts/` guard. Every assertion matches on
 * CONTENT, never line number: these anchors drifted ~56 lines between spec
 * authoring and Sprint 1 (`capacityRatingFactorFor` moved `:98` → `:154`).
 *
 * SCOPING — read before adding an assertion.
 *
 * 1. WHAT THIS GUARD OWNS. ADR-017 (c.1), the RULING block at
 *    `adr/ADR-017-temperature-voltage-window-procurement.md:349-353`:
 *    `CAPACITY_RATING_BANDS` is a four-step function of minutes ported from the
 *    Django `models.py L250-259`, while §6.4.3's capacity rating factor takes
 *    three arguments published per cell by the battery maker and the standard
 *    prints no generic table (`docs/references/IEEE485-SOURCES.md:39-47`). The
 *    table therefore has NO standard basis: it may not be cited to IEEE 485 nor
 *    presented as `K_t`/`R_t` (D-2), and — the ruling's second half — an author
 *    reading "no IEEE 485 basis" must not answer by inventing a manufacturer
 *    provenance instead (D-4, D-5).
 *
 * 2. THE BARE-TOKEN TRAP — DO NOT WIDEN THESE PATTERNS TO TOKENS. The spec's
 *    §2.1 census of zero `IEEE`/`485` occurrences here is STALE: EBATT-462 and
 *    Sprint 1 added them, measured 2026-09-02 as `tables.ts` 15,
 *    `dc-system-types.ts` 3, `engine.ts` 1, `DcRecommendationCards.tsx` 1 —
 *    every one benign (a citation, or the prohibition itself). A whole-file
 *    `/IEEE|485/` ban is RED ON ARRIVAL at ~20 sites, so `ATTRIBUTION_PATTERNS`
 *    ban attribution FRAMES — a capacity-rating referent and a standard token
 *    in one sentence — never bare tokens. Sprint 3's rendered-DOM probe is the
 *    right home for a token ban; the DOM carries no source comments.
 *
 * 3. THE NEGATION EXEMPTION IS WINDOW-SCOPED, AND THREE THINGS KEEP IT SO. A
 *    frame match cannot tell an attribution from a disclaimer (same two tokens)
 *    and 3 of 3 plausible disclaimer forms fired red when measured, including
 *    the shape A06 exists to ship; a guard that goes red for doing the right
 *    thing gets weakened or deleted. So D-2 exempts a match whose OWN MATCHED
 *    WINDOW carries a negation — the window, never the line and never the file,
 *    or a negation elsewhere would launder a real attribution. That is not
 *    free: a non-global `exec` returns only the LEFTMOST match per line, so a
 *    negated first clause suppressed the only match ever tested and made the
 *    exemption line-scoped in effect — measured, it laundered ATTRIBUTION[2]
 *    below when composed after a negated clause. Hence all three are
 *    load-bearing: the patterns are GLOBAL; their windows are LAZY, so a window
 *    never sweeps in an unrelated negation; and `attributionHits` restarts at
 *    `m.index + 1` rather than past the match, so a negated match cannot
 *    swallow a later un-negated one starting inside it. D-7 fences all three,
 *    pinning that the six attribution forms — including the two composed
 *    single-line forms that are exactly what regressed — still match and the
 *    three disclaimers stay exempt. Do not delete D-7.
 *
 * 4. `DCSC_ATTRIBUTION_SURFACES` STAYS TEST-LOCAL. Do NOT merge it into A06's
 *    `src/lib/calculations/shared/reference-only-parameters.ts` (spec §9.2):
 *    the two registries answer different questions.
 *
 * 5. REMOVING THIS FILE IS NEVER CORRECT while the DCSC renders a capacity
 *    rating factor. D-6 is a deliberate A06 coordination tripwire and D-5
 *    interacts with A04 by design (spec §9.4); neither may be weakened to green
 *    a suite.
 *
 * 6. NO COMMENT STRIPPING. Every scan here is an ABSENCE scan, and the donor is
 *    explicit at `ieee485-methodology-claims-guard.test.ts:342-348` that those
 *    keep comments in scope — a false claim in a comment is still a false claim.
 *    `ieee485-displayed-parameter-guard.test.ts:109-115`'s `stripComments()` is
 *    for POSITIVE code-shape pins and is wrong here.
 *
 * 7. A SELF-READING ASSERTION IS COUNTED, NOT SEARCHED (D-6). A needle quoted in
 *    its own `toContain` argument matches itself, so a whole-file search can
 *    never fail; region-slicing does not rescue it either, because the start
 *    marker is itself a second occurrence and trips the uniqueness bound (both
 *    measured). Count occurrences and pin where the first one sits.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Every live surface that renders or describes the DCSC capacity rating
 *  factor. Exhaustive as of 2026-09-02; re-verify before adding a case.
 *  `__tests__` and `e2e/` are deliberately excluded — a fixture naming the
 *  field is not a customer-facing attribution.
 *
 *  EBATT-466 (A06) Sprint 4 added TWO disclosure surfaces here, not four, taking
 *  the set 6 → 8. `src/hooks/useRequestQuote.ts` is deliberately NOT registered:
 *  D-2's patterns score 3 un-negated hits on it (`:112`, `:151`, `:156`), all
 *  about the IEEE 485 calculator's own quote helpers and none about the DCSC
 *  capacity rating factor. The `\b` hardening below clears two of the three (a
 *  bare `export` was matching `R_?t`); the survivor at `:151` is a true
 *  conformance frame about a SCHEMA BRANCH identifier, and narrowing the pattern
 *  to exempt it would weaken a real fence for an unrelated file's benefit
 *  (EBATT-466 SPEC §5.4). The hook is still covered — by A06's own reach registry
 *  in `dcsc-design-aid-disclosure-guard.test.ts` (Sprint 5), whose cases are
 *  reach checks rather than attribution scans.
 *  `src/components/tools/CosmicDcSystemConfigurator.tsx` is not registered
 *  either: it passes the capacity to `buildDcscQuoteTitle` and renders no
 *  attribution of its own (SPEC §1.5). */
const DCSC_ATTRIBUTION_SURFACES: readonly [string, string][] = [
  ["src/lib/calculations/server/dc-system/tables.ts", "CAPACITY_RATING_KNOTS"],
  ["src/lib/calculations/server/dc-system/engine.ts", "capacityRatingFactorFor"],
  ["src/lib/calculations/shared/dc-system-types.ts", "capacityRatingFactor"],
  ["src/components/tools/DcSystemConfigReportPDF.tsx", "Capacity Rating Factor"],
  ["src/components/tools/DcRecommendationCards.tsx", "capacityRatingFactor"],
  ["src/lib/ai/tools/dc-system-tools.ts", "configureDcSystem"],
  ["src/components/ai/cards/dc-system-cards.tsx", "optimumBatteryCapacityAh"],
  // EBATT-679 Sprint 4: the DCSC branch of QuoteSourceCard moved here verbatim.
  ["src/components/quotes/DcscSourceDetails.tsx", "optimumBatteryCapacityAh"],
  // EBATT-597: equipment BOM panel renders derived rectifier sizing (PRD v2 §6 item 11 (c)).
  ["src/components/3d/BomPanel.tsx", "rectifierKwInstalled"],
  // EBATT-599: the E-01 equipment front elevation prints fitted module positions and RECTIFIER_DESIGN_AID_NOTE.
  ["src/lib/drawings/project-equipment-rack.ts", "modulesFitted"],
  // EBATT-668: the blank equipment Technical Schedule prints the derived rectifier module count and RECTIFIER_DESIGN_AID_NOTE.
  ["src/components/quotes/EquipmentSchedulePDF.tsx", "RECTIFIER_DESIGN_AID_NOTE"],
];

/** Attribution FRAMES, not bare tokens — see SCOPING point 2. Each pattern
 *  requires an IEEE/485/clause token within the same sentence as a
 *  capacity-rating referent. `g` and the LAZY windows are load-bearing, not
 *  style: see SCOPING point 3. */
const ATTRIBUTION_PATTERNS: readonly [RegExp, string][] = [
  // EBATT-466 §5.4: the LEADING `\b` on the two symbol alternatives is a
  // CORRECTION, not a relaxation. Without it `R_?t\b` matched the "rt" of
  // `export`, so any line declaring an `…IEEE…` helper was a false positive.
  // `Rt`/`Kt` are standalone symbols and a left boundary is what the pattern
  // always meant. D-7's SYMBOL_SUBSTRING_CONTROLS is the fence for it.
  [/(capacity\s+rating|\bK_?t\b|\bR_?t\b)[^.\n]{0,120}?(IEEE|485|§\s*6\.4)/gi, "capacity-rating → standard"],
  [/(IEEE|485|§\s*6\.4)[^.\n]{0,120}?(capacity\s+rating|\bK_?t\b|\bR_?t\b)/gi, "standard → capacity-rating"],
  [/(conforms?\s+to|compliant\s+with|per\s+IEEE|in\s+accordance\s+with)[^.\n]{0,60}?485/gi, "conformance frame"],
];

/** Applied to the MATCHED WINDOW only — see SCOPING point 3. */
const NEGATION = /\b(no|not|never|neither|nor|cannot|can't|isn't|non-)\b/i;

const TABLES_FILE = "src/lib/calculations/server/dc-system/tables.ts";
const SELF_FILE = "src/__tests__/scripts/dcsc-standard-attribution-guard.test.ts";
// Re-pointed by EBATT-465 Sprint 3 (A04): ADR-017 (c.3) replaced the step table
// with the knot curve, so both markers moved with it. The arrow is U+2192 and
// must match tables.ts byte-for-byte or sliceTables' uniqueness bound reports 0.
const REGION_START = "Duration→capacity-multiplier curve";
const REGION_END = "export const CAPACITY_RATING_KNOTS";
const BANDS_END = "] as const;";
/** ASCII hyphen, non-breaking hyphen, en/em dash, horizontal bar, minus sign.
 *  The `models.py L250-259` citation ships as U+002D (byte-checked), but the
 *  same comment block also carries U+2014, so a punctuation normalisation pass
 *  must not turn a CORRECT comment red. */
const DASH = "[-‐–—―−]";

function readFileOrFail(path: string, what: string): string {
  // Fail loudly rather than passing silently on a renamed or deleted file.
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

/** Slice `tables.ts` from a UNIQUE start marker to the first `end` after it,
 *  with a non-vacuity floor — the donor's rule at
 *  `ieee485-methodology-claims-guard.test.ts:334-341`; a collapsed bound would
 *  exempt everything and report green. Uniqueness is asserted on `start` ONLY:
 *  it anchors the region, whereas `end` merely terminates it and `] as const;`
 *  is genuinely shared with `DELIVERY_COST_BANDS` below, so requiring that
 *  unique made D-5 red for a reason that says nothing about the ruling. The
 *  length floor is what catches a collapsed bound. */
function sliceTables(src: string, start: string, end: string, minLength: number): string {
  expect(
    src.split(start).length - 1,
    `"${start}" no longer occurs exactly once in ${TABLES_FILE} — the ` +
      "region bound is ambiguous and must be re-derived",
  ).toBe(1);
  const from = src.indexOf(start);
  const to = src.indexOf(end, from);
  expect(to, `"${end}" does not follow "${start}" in ${TABLES_FILE}`).toBeGreaterThan(from);
  const region = src.slice(from, to);
  expect(
    region.length,
    `the ${TABLES_FILE} region between "${start}" and "${end}" came out ` +
      "implausibly short — the bound is wrong and the scans over it prove nothing",
  ).toBeGreaterThan(minLength);
  return region;
}

const readTables = (): string => readFileOrFail(join(process.cwd(), TABLES_FILE), TABLES_FILE);
/** The curve's doc-comment block (D-3, D-4); measured 2324 chars against 800. */
const commentRegion = (): string => sliceTables(readTables(), REGION_START, REGION_END, 800);
/** The knot literals (D-5). They sit AFTER the comment region's end marker, so
 *  they need their own region; measured 203 chars against 80. The declaration
 *  order in tables.ts is load-bearing for this slice: doc block, then the knots,
 *  then their `] as const;`, then CAPACITY_RATING_MAX_DURATION_MINUTES. */
const bandsRegion = (): string => sliceTables(readTables(), REGION_END, BANDS_END, 80);

/** All un-negated attribution matches in `src`, reported as `file:line`. EVERY
 *  match on a line is tested and the scan restarts one character after each
 *  match STARTS, not after it ends — SCOPING point 3 has the why, D-7 the fence.
 *  Regexes are cloned: `lastIndex` is mutated and the patterns are shared. */
function attributionHits(rel: string, src: string): string[] {
  const hits: string[] = [];
  src.split("\n").forEach((line, i) => {
    for (const [pattern, label] of ATTRIBUTION_PATTERNS) {
      const scanner = new RegExp(pattern.source, pattern.flags);
      let m: RegExpExecArray | null;
      while ((m = scanner.exec(line)) !== null) {
        // The window, not the line: a negation elsewhere must not launder a
        // real attribution (SCOPING point 3).
        if (!NEGATION.test(m[0])) {
          hits.push(`${rel}:${i + 1} [${label}] matched "${m[0]}" in: ${line.trim()}`);
        }
        scanner.lastIndex = m.index + 1; // overlapping restart — strictly increasing
      }
    }
  });
  return hits;
}

describe("EBATT-463 D — the DCSC capacity rating factor claims no IEEE 485 basis", () => {
  it("D-1 — every scanned surface exists and still carries its anchor", () => {
    // NON-VACUITY FIRST. Every case below is an ABSENCE check and would pass on
    // a renamed file, a moved symbol, or an empty read. Without this, the guard
    // reports green while scanning nothing.
    for (const [rel, anchor] of DCSC_ATTRIBUTION_SURFACES) {
      const src = readFileOrFail(join(process.cwd(), rel), rel);
      expect(
        src,
        `${rel} no longer contains "${anchor}" — this guard is scanning the ` +
          "wrong file and its absence checks prove nothing",
      ).toContain(anchor);
    }
  });

  it("D-2 — no DCSC surface attributes the capacity rating factor to IEEE 485", () => {
    const hits = DCSC_ATTRIBUTION_SURFACES.flatMap(([rel]) =>
      attributionHits(rel, readFileOrFail(join(process.cwd(), rel), rel)),
    );
    expect(
      hits,
      "a DCSC surface now attributes the capacity rating factor to IEEE 485. " +
        "ADR-017 (c.1) (adr/ADR-017-temperature-voltage-window-procurement.md:349-353) " +
        "forbids citing this table to the standard or presenting it as §6.4.3's " +
        "K_t/R_t. Fix the STRING, do not relax the pattern:\n" +
        hits.join("\n"),
    ).toEqual([]);
  });

  it("D-3 — the curve's comment still cites the port and the ruling", () => {
    const region = commentRegion();
    expect(
      new RegExp(`models\\.py\\s+L250${DASH}259`).test(region),
      "the CAPACITY_RATING_KNOTS comment no longer cites `models.py L250-259`. " +
        "That citation is the table's only provenance; a reword may not drop it, " +
        "and the (c.3) rework changed the interpolation, not the provenance.",
    ).toBe(true);
    expect(
      region,
      "the CAPACITY_RATING_KNOTS comment no longer cites `ADR-017 (c.1)`. The " +
        "no-standard-basis ruling must stay recorded at the definition site; " +
        "(c.1) is UNTOUCHED by (c.3) and a reader arriving at the curve must " +
        "meet the same prohibition a reader of the step table met.",
    ).toContain("ADR-017 (c.1)");
  });

  it("D-4 — the curve claims no manufacturer provenance", () => {
    const region = commentRegion();
    const m = /(obtained|sourced|supplied)\s+from[^.\n]{0,40}manufacturer|manufacturer[- ]supplied|datasheet/i.exec(
      region,
    );
    expect(
      m?.[0] ?? null,
      "the curve now claims a manufacturer provenance. ADR-017 (c.1) forbids " +
        "substituting an invented manufacturer factor; if a real one has been " +
        "sourced, that is a new ruling, not a comment edit.",
    ).toBeNull();
  });

  it("D-5 — the four ported factor anchors are unchanged and the top knot is the ruled one", () => {
    const region = bandsRegion();
    // Re-pointed by EBATT-465 Sprint 3: the literals are `durationMinutes:` on the
    // knots, not `maxDurationMinutes:` on bands. `[\d_]+`, not `\d+`, is kept — the
    // shipped table carried `99_999` with a TypeScript numeric separator and a naive
    // `\d+` extracted THREE pairs and reported green with the fourth unguarded. The
    // explicit count is what catches that class, so it stays whatever the syntax is.
    const pairs = [...region.matchAll(/durationMinutes:\s*([\d_]+)\s*,\s*factor:\s*([\d._]+)/g)].map(
      (m) => [m[1], m[2]] as const,
    );
    expect(
      pairs.length,
      `extracted ${pairs.length} knots, expected 4 — the extraction regex has ` +
        "gone stale against the shipped literal syntax and this pin is vacuous",
    ).toBe(4);
    expect(
      pairs.map(([d, f]) => `${d}/${f}`),
      "a CAPACITY_RATING_KNOTS value changed. The four FACTORS are the ported " +
        "models.py L250-259 anchors, carried through the (c.3) rework unchanged; " +
        "ADR-017 (c.1) settles only that they cannot be cited to IEEE 485, NOT " +
        "that they may be replaced. The top knot's DURATION is 480 by owner " +
        "ruling — plan rev 6 D12, reading (a), ruled 2026-09-03 — not by " +
        "measurement, and changing it reverses that ruling.",
    ).toEqual(["60/1.3", "120/1.25", "180/1.2", "480/1.1"]);
    // STRENGTHENING (spec GA-2(ii)3): the factors fenced independently of any
    // duration. The (c.3) rework was licensed to move the top knot's duration and
    // nothing else; this is the half that may not move under any reading of D12.
    expect(
      pairs.map(([, f]) => f),
      "a ported factor anchor changed. (c.3) licensed a change of INTERPOLATION, " +
        "not of the four values being interpolated between.",
    ).toEqual(["1.3", "1.25", "1.2", "1.1"]);
    // …and the record moves with the literal. GA-2(ii)3 asked for `D12` + `EXPIRY`;
    // GA-8 (later, authoritative) then removed the expiry, so `EXPIRY` now survives
    // only inside the phrase "NOT AN EXPIRY" and pinning it would fence a word
    // inside its own negation. `OWNER RULED` and `480` are pinned instead — three
    // tokens where two were asked for, which is GA-2's own "strictly more fencing".
    const comment = commentRegion();
    for (const token of ["D12", "OWNER RULED", "480"]) {
      expect(
        comment,
        `the curve's comment no longer records "${token}". The top knot's ` +
          "duration is an adjudicated engineering choice with no standard to " +
          "appeal to (ADR-017 (c.1)), so the definition site is where the ruling " +
          "lives; it may not be re-decided without the record moving with it.",
      ).toContain(token);
    }
  });

  it("D-6 — the surface registry is complete and stays test-local", () => {
    expect(
      DCSC_ATTRIBUTION_SURFACES.length,
      "the DCSC surface set changed. A06 (EBATT-466 Sprint 4) discharged this " +
        "tripwire: 6 → 8, adding the AI chat card and the quote source card, and " +
        "deliberately NOT adding src/hooks/useRequestQuote.ts (3 un-negated D-2 " +
        "hits, 1 irreducible after the \\b correction — see the registry comment " +
        "above and SPEC §5.4). If a NEW surface renders the factor, add it here " +
        "AND update this count — do NOT merge this registry into A06's " +
        "src/lib/calculations/shared/reference-only-parameters.ts (spec §9.2): " +
        "the two answer different questions and must stay separate. " +
        "EBATT-597 (Sprint 4): 8 → 9, adding src/components/3d/BomPanel.tsx — the " +
        "equipment BOM panel renders derived rectifier sizing (PRD v2 §6 item 11 (c)). " +
        "EBATT-599 (Sprint 2): 9 → 10, adding src/lib/drawings/project-equipment-rack.ts — the " +
        "E-01 equipment front elevation prints fitted module positions and RECTIFIER_DESIGN_AID_NOTE. " +
        "EBATT-668 (Sprint 2): 10 → 11, adding src/components/quotes/EquipmentSchedulePDF.tsx — the " +
        "blank equipment Technical Schedule prints the derived rectifier module count and RECTIFIER_DESIGN_AID_NOTE.",
    ).toBe(11);
    // SELF-READ, SO COUNTED AND POSITIONED, NOT SEARCHED (SCOPING point 7). A
    // plain `expect(self).toContain(NEEDLE)` matched its own argument literal
    // and passed with the registry comment deleted — measured.
    const self = readFileOrFail(join(process.cwd(), SELF_FILE), "this guard");
    const NEEDLE = "`__tests__` and `e2e/` are deliberately excluded";
    expect(
      self.split(NEEDLE).length - 1,
      "the `__tests__`/`e2e` exclusion rationale no longer appears exactly twice " +
        "here (registry comment + the assertion below). At 1 the comment was " +
        "dropped; it records WHY fixtures are out of scope. Restore it.",
    ).toBe(2);
    expect(
      self.indexOf(NEEDLE),
      "the exclusion rationale no longer sits ABOVE DCSC_ATTRIBUTION_SURFACES — " +
        "it must stay in the registry comment it explains, not float elsewhere",
    ).toBeLessThan(self.indexOf("const DCSC_ATTRIBUTION_SURFACES"));
  });

  it("D-7 — positive control: attributions match, disclaimers are exempt", () => {
    // The durable form of the spec's "demonstrated red" requirement. If a
    // future edit broadens NEGATION, weakens a pattern, or narrows the scan in
    // `attributionHits`, this goes red before the guard silently stops fencing.
    const ATTRIBUTIONS = [
      "Capacity rating factor per IEEE Std 485-2020 §6.4.3",
      "{ metric: 'Capacity Rating Factor (IEEE 485)', value: fmt(x) },",
      "The Kt value is taken from IEEE 485 Table 2.",
      "This calculation conforms to IEEE 485-2020.",
      // The two COMPOSED forms — a negated clause and a real attribution on ONE
      // line. Both scored 0 under the original leftmost-only `exec`, the second
      // still 0 under a merely-global scan. Isolated clauses cannot fence this.
      "* The capacity rating factor is not IEEE's. The Kt value is taken from IEEE 485 Table 2.",
      "{ metric: 'Capacity Rating Factor', note: 'not a standard value' }, // Kt from IEEE 485 Table 2",
    ];
    const DISCLAIMERS = [
      "Capacity rating factor - not IEEE 485 §6.4.3's quantity; no standard basis.",
      "This capacity rating factor is not an IEEE 485 conformant value.",
      "It shares the capacity rating name but cannot be cited to IEEE 485.",
    ];
    // EBATT-466 §5.4 — the \b correction's own fence. Without a LEADING \b,
    // `R_?t` matched the "rt" of `export`, so any line declaring an IEEE 485
    // helper was a false positive. These are real lines from
    // src/hooks/useRequestQuote.ts (:112, :156). Remove the \b and this goes red.
    const SYMBOL_SUBSTRING_CONTROLS = [
      "export function buildIEEE485QuoteTitle(",
      "export function serializeIEEE485SourceData(params: {",
    ];
    expect(
      ATTRIBUTIONS.filter((s) => attributionHits("synthetic", s).length === 0),
      "an attribution form is no longer caught. Either ATTRIBUTION_PATTERNS " +
        "was weakened or attributionHits stopped testing every match on a " +
        "line (SCOPING point 3); D-2 now fences less than it claims",
    ).toEqual([]);
    expect(
      DISCLAIMERS.filter((s) => attributionHits("synthetic", s).length > 0),
      "a NEGATED disclaimer now fires red. D-2 must not punish a surface for " +
        "correctly stating that the factor has no IEEE 485 basis — that is the " +
        "prose A06 exists to ship. Widen the negation exemption, not the ban.",
    ).toEqual([]);
    expect(
      SYMBOL_SUBSTRING_CONTROLS.filter((s) => attributionHits("synthetic", s).length > 0),
      "a bare `export`/`import` substring now scores as a capacity-rating " +
        "attribution. The leading \\b on K_t/R_t was dropped: Rt and Kt are " +
        "standalone symbols, and matching them inside another word is a false " +
        "positive, not a stricter fence (EBATT-466 §5.4).",
    ).toEqual([]);
  });
});
