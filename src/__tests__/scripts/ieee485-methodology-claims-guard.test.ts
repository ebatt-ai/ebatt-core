/**
 * EBATT-412 Sprint 3 guard: the four verified-false methodology claims must
 * never come back, and the two sentences that make the surviving copy honest
 * must not go silently stale.
 *
 * EBATT-412 Sprints 1-2 replaced the fabricated methodology panels with five
 * `MethodPopover` bodies authored from `engine-ieee485.ts`, and EBATT-459
 * Sprint 1 (`6a7fe813`) did the same for the Legacy accordion. Nothing about
 * that is self-enforcing: the bodies are prose that no type or engine test can
 * contradict, which is why every claim is pinned on CONTENT below.
 *
 * CORRECTED 2026-09-01 (EBATT-459 Sprint 2): this paragraph asserted that the
 * false formula `1 - 0.0043 × (25 - T)` "still ships in
 * `LegacyIEEE485SizingCalculator.tsx` (search the literal `0.0043`)", making a
 * copy-paste OUT OF Legacy the obvious regression path. EBATT-459 Sprint 1
 * removed it: `0.0043`, `TRF`, `Adjusted Peukert` and `Effective Peukert` now
 * return zero hits in that file. The risk is INVERTED, not eliminated — no
 * surface in `src/` still carries the claims, so the remaining regression path
 * is RE-INTRODUCTION, which is what G12 fences. (The literals in this header are
 * prose; nothing scans this file. G1 scans `method-content.tsx`, G7 the Cosmic
 * `MethodHint` region, G12 the Legacy methodology accordion region.)
 *
 * CORRECTED 2026-08-19: this header also named `IEEE485PDFReport.tsx:432` as
 * carrying the formula. It does not, and has not since EBATT-413 removed it —
 * `grep 0.0043 src/components/tools/IEEE485PDFReport.tsx` returns nothing, and
 * `:428-436` documents the replacement. The claim was true when written and
 * expired in the dangerous direction: it sends a reader to fix an already-fixed
 * site, and implies the two surfaces are tracked as a pair when only one is
 * still real. Line numbers in this header have decayed too (`:1781` → `:1782`),
 * hence the searchable-literal form above.
 *
 * CORRECTED 2026-09-01 (EBATT-459 Sprint 2): this paragraph said the Legacy
 * site was "NOT fixed and NOT pinned … Tracked separately; out of scope here".
 * That deferral is DISCHARGED. EBATT-459 Sprint 1 rewrote the copy and Sprint 2
 * pinned it: G12 (region-bounded absence of `FORBIDDEN_CLAIMS`) and G13
 * (positive pin on the shipped `1 - 0.01` coefficient) are its static pins, and
 * T-A/T-B/T-C in `src/__tests__/tools/ieee485-design-margin.test.tsx` are its
 * rendered-DOM oracle. Cosmic (`cosmic-ieee485-methodology.test.tsx`),
 * `method-content` (`method-content.test.ts`) and the PDF
 * (`ieee485-pdf-claim-parity.test.ts`) remain pinned as before.
 *
 * Legacy is still reachable only with an explicit `ui=legacy` cookie
 * (`ui-flag.ts` `DEFAULT_FLAG = "cosmic"`), so it is off the default path but
 * live. There is NO runtime probe over the rendered accordion today — one is
 * scheduled for EBATT-459 Sprint 3. Today's coverage is this source scan plus
 * the jsdom render named above, and nothing more.
 *
 * Static-source only: `readFileSync` + regex, no JSX evaluation and no network
 * — the family convention (`ieee485-ui-body-contract-guard.test.ts:23-27`,
 * `preview-origin-posture-contract.test.ts:22-25`). Importing `METHOD_CONTENT`
 * would make this a component test and drag `@floating-ui/react` into a
 * `scripts/` guard. Every assertion matches on CONTENT, never on line number.
 *
 * SCOPING — read before adding an assertion. The spec's §5 wording ("neither
 * file contains …") is broader than the files this spec owns, and three of its
 * five assertions are red on arrival if taken literally:
 *   - `Adjusted Peukert N` was a pre-existing Calculation Details readout,
 *     reserved for plan items P09/P10. EBATT-458 (P10) Sprint 2 discharged
 *     that reservation: the label was retired on both calculators in favor of
 *     `Peukert Number (n)` plus the shared `REFERENCE_ONLY_NOTE` disclosure,
 *     and EBATT-458 Sprint 5's `ieee485-displayed-parameter-guard.test.ts`
 *     fences the class going forward. This scoping note is kept for the two
 *     other still-live exclusions below;
 *   - `Manufacturer` is the battery-model card at `:1108`;
 *   - `§` occurs in the three `en50272-2-*` kickers, which belong to the
 *     hydrogen calculator and are explicitly out of scope.
 * So the forbidden-claim scans run over `method-content.tsx` SPLIT IN TWO — the
 * `ieee485-temperature-correction` entry with the full list minus
 * `manufacturer`, the rest of the file with the full list (see
 * `temperatureEntry()`, EBATT-461 Sprint 4b) — plus a CONTENT-BOUNDED slice of
 * Cosmic (the `MethodHint` function only), and kicker hygiene runs over the five
 * `ieee485-*` kicker literals only. Widening any of these to the whole Cosmic
 * file re-creates the red-on-arrival failure.
 *
 * CORRECTED 2026-09-02 (EBATT-461 Sprint 4b): the sentence above said the
 * `method-content.tsx` scan was "whole-file". That commit made it false in the
 * same breath as it introduced the split, and this heading's whole job is to
 * tell you which scan your new assertion joins and which list applies to it.
 *
 * G5 IS A DELIBERATE CROSS-ITEM TRIPWIRE, NOT A COPY PIN.
 *   - G5 holds the design-margin sentence "it does not change this calculation
 *     on its own". Plan item P09 wires `INDUSTRY_FACTORS[...].additionalMargin`
 *     into the calculation. On the day it does, that sentence becomes FALSE.
 * When P09 lands, this guard goes red BY DESIGN. The correct response is to
 * rewrite the popover copy and then update the assertion. Deleting or weakening
 * it to make a suite green re-opens exactly the "shipped copy quietly became
 * false" hole this spec exists to close (spec §5).
 *
 * G6 WAS THE SAME KIND OF TRIPWIRE until EBATT-788. It held the
 * `KNOWN-WRONG-PENDING` note naming `#697` / `P11`, the walk rewrite that made
 * the duty-cycle body false. EBATT-788 rewrote the body to describe the section
 * walk the engine performs, so G6 is now a copy pin tied to the two engine lines
 * the body and Kt (h) (`kt-hours.ts`) are derived from: if either line changes,
 * G6 goes red and both must be re-derived.
 *
 * EBATT-457 (P09) LANDED REFERENCE-ONLY — G5 CORRECTLY DID NOT FIRE. ADR-018
 * ruling (b.11) and the industry-margin finding in EBATT-457 §2.1 mean P09
 * shipped a `maxDOD` validation warning and left
 * `INDUSTRY_FACTORS[...].additionalMargin` unwired — it is not multiplied into
 * the calculation. The design-margin sentence this case pins is therefore
 * still TRUE, and G5 staying green is the correct, designed outcome, not a
 * missed tripwire. `ieee485-reference-only-parameters-guard.test.ts`
 * (EBATT-457 Sprint 3) is the new static forward fence proving the industry
 * margin, `maxDOD` and `peukertN` all stay out of the sizing arithmetic. A
 * future reader should not expect G5 to have fired because P09's title
 * mentions "wire ... industry margin" — read the ADR ruling, not the title.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const METHOD_CONTENT_FILE = join(
  process.cwd(),
  "src/components/tools/method-content.tsx",
);
const COSMIC_FILE = join(
  process.cwd(),
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
);
/** EBATT-424 A9 — the engine emits the notes the Calculation Record renders. */
const ENGINE_FILE = join(
  process.cwd(),
  "src/lib/calculations/server/engine-ieee485.ts",
);
/** EBATT-788 — the section walk G6 ties the duty-cycle body and Kt (h) to. */
const SECTION_WALK_FILE = join(
  process.cwd(),
  "src/lib/calculations/server/ieee485-section-walk.ts",
);
/**
 * EBATT-459 Sprint 2 — the Legacy methodology accordion, pinned by G12/G13.
 *
 * Reading this one at MODULE level (G10 reads the same file locally inside its
 * own `it()`) is deliberate and is not a violation of G10's "blast radius stays
 * contained" note. That note is about which files the WHOLE-FILE scans reach.
 * `legacySrc` is consumed only by `legacyMethodologyRegion()`, which is
 * region-bounded, so a Legacy edit outside the accordion cannot fire G12 or G13
 * — the same shape as `cosmicSrc` + `methodHintRegion()`. G10's local read is
 * left exactly as it was: G1-G11 are unchanged this sprint, so the file is read
 * twice on purpose.
 */
const LEGACY_FILE = join(
  process.cwd(),
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
);
/**
 * EBATT-461 Sprint 4b — the browser-free §8.A probe, read by G4b so the copy it
 * anchors on and the copy that ships cannot drift apart silently.
 */
const RUNTIME_PROBE_FILE = join(
  process.cwd(),
  "scripts/verify-ebatt-412-methodology-runtime.ts",
);

/**
 * The claims Legacy asserted that the engine does not support (spec §2.2/§2.3):
 * a fabricated temperature coefficient, two invented Peukert readouts, a
 * "temperature rating factor" abbreviation, and three provenance claims about
 * where Kt comes from. `manufacturer` and `datasheet` are here because the Kt
 * table is a built-in interpolation, not a datasheet lookup.
 */
const FORBIDDEN_CLAIMS = [
  "0.0043",
  "TRF",
  "Adjusted Peukert",
  "Effective Peukert",
  "datasheet",
  "manufacturer",
] as const;

/**
 * `Annex A` WAS in the list above. EBATT-424 §3.5 removed it under a reading of
 * §7 A4 that has since been **RETRACTED**, and the rationale is rewritten here so
 * the next author does not restore the claim from this comment (§9a).
 *
 * The retracted premise was CHEMISTRY-SCOPE: that the annex is a legitimate
 * LEAD-ACID data source and wrong only for NiCd and lithium. It is not. Per
 * `docs/references/IEEE485-SOURCES.md`, §6.4.3 says Kt values "are obtained from
 * battery manufacturers … there is no generic table in the standard", and Annex A
 * is INFORMATIVE "sizing examples" over a HYPOTHETICAL cell. So `Annex A
 * Table A.1` names a table that does not exist FOR ANY CHEMISTRY, and there was
 * never a chemistry for which citing it as a data source was right.
 *
 * The entry's removal still stands — a blanket `Annex A` ban would forbid naming
 * the annex as what it is, informative examples — but the reason is narrower than
 * it was: the annex may be NAMED, never credited with a shipped Kt value. Kt's
 * METHOD clause is §6.4.3; its DATA provenance is the in-repo catalogue /
 * manufacturer data. G10 below re-pins the authority-framing failure mode, and
 * its third assertion pins the table-existence one that authority framing misses.
 */

/** Fabricated clause citations in a popover kicker: `§ 6.5`, `TABLE 1`, `Annex`
 *  (spec §2.5). Scoped to the five `ieee485-*` kicker LABELS, which must stay
 *  descriptive. Narrower than, and independent of, G10 — which now forbids the
 *  annex-as-data-source cite outright (EBATT-424 §7 A4 operative; the earlier
 *  wording here said A4 "legitimises" it, which is the retracted premise). */
const CLAUSE_CITATION = /§\s*\d|TABLE\s+\d|Annex/i;

/** The five popover anchors this spec owns. The three `en50272-2-*` keys are
 *  the hydrogen calculator's and are deliberately absent. */
const IEEE485_KEYS = [
  "ieee485-k-factor",
  "ieee485-aging-factor",
  "ieee485-design-margin",
  "ieee485-temperature-correction",
  "ieee485-duty-cycle-method",
] as const;

function readFileOrFail(path: string, what: string): string {
  // Fail loudly rather than passing silently on a renamed or deleted file.
  expect(existsSync(path), `${what} is missing (${path})`).toBe(true);
  return readFileSync(path, "utf-8");
}

/** Collapse whitespace runs, so a prettier re-wrap of JSX prose compares equal. */
const normalise = (s: string): string => s.replace(/\s+/g, " ");

const methodContentSrc = readFileOrFail(
  METHOD_CONTENT_FILE,
  "method-content.tsx",
);
const cosmicSrc = readFileOrFail(
  COSMIC_FILE,
  "CosmicIEEE485SizingCalculator.tsx",
);
const legacySrc = readFileOrFail(
  LEGACY_FILE,
  "LegacyIEEE485SizingCalculator.tsx",
);

/**
 * The `ieee485-*` kicker string literals, by static regex — no module import.
 * Returns capture group 2 (the kicker text) for each `ieee485-` entry.
 */
function ieee485Kickers(): { key: string; kicker: string }[] {
  const pattern = /"(ieee485-[a-z0-9-]+)":\s*\{\s*kicker:\s*"([^"]*)"/g;
  const found: { key: string; kicker: string }[] = [];
  for (const match of methodContentSrc.matchAll(pattern)) {
    found.push({ key: match[1], kicker: match[2] });
  }
  return found;
}

/**
 * The body of `function MethodHint(...)` in Cosmic, bounded by CONTENT: from
 * the declaration to the first line that is exactly `}` at column 0.
 *
 * Bounding matters. The whole Cosmic file legitimately contains
 * `Manufacturer` (`:1108`) from another plan item; scanning it entire would
 * fail on correct, out-of-scope code. It previously also carried `Adjusted
 * Peukert N` (owned by plan items P09/P10) — EBATT-458 (P10) Sprint 2
 * retired that label, so the bounding below no longer needs to tolerate it,
 * but the region-only scope is kept for `Manufacturer`.
 */
function methodHintRegion(): string {
  const lines = cosmicSrc.split("\n");
  const start = lines.findIndex((line) => line.startsWith("function MethodHint"));
  expect(
    start,
    "`function MethodHint` is gone from CosmicIEEE485SizingCalculator.tsx — " +
      "the five popover anchors this spec restored are unwired",
  ).toBeGreaterThan(-1);
  let end = start + 1;
  while (end < lines.length && lines[end] !== "}") end += 1;
  expect(
    end,
    "no closing `}` at column 0 after `function MethodHint` — re-derive the region bound",
  ).toBeLessThan(lines.length);
  return lines.slice(start, end + 1).join("\n");
}

/**
 * The `IEEE 485 Methodology` Accordion body in Legacy, bounded by CONTENT: from
 * the `title="IEEE 485 Methodology"` prop to the first following line that is
 * exactly `      </Accordion>`.
 *
 * Bounding is MANDATORY. The whole Legacy file legitimately contains
 * `Manufacturer` (the battery-model card, `{selectedBattery.manufacturer}`)
 * from another plan item; scanning it entire fails on correct code. Same reason
 * `methodHintRegion()` bounds Cosmic.
 *
 * The exact-string comparison is load-bearing and must not be relaxed to
 * `.includes("</Accordion>")`: the file carries three other `</Accordion>`
 * closers, one of them at a different indentation, and a looser test would let a
 * future move of this accordion silently shrink the region. If a reformat ever
 * breaks the equality, re-derive the bound and keep G12-vacuity, which is what
 * catches a wrong match.
 */
function legacyMethodologyRegion(): string {
  const lines = legacySrc.split("\n");
  const start = lines.findIndex((l) =>
    l.includes('title="IEEE 485 Methodology"'),
  );
  expect(
    start,
    'the `title="IEEE 485 Methodology"` Accordion is gone from ' +
      "LegacyIEEE485SizingCalculator.tsx — this guard is scanning nothing",
  ).toBeGreaterThan(-1);
  let end = start + 1;
  while (end < lines.length && lines[end] !== "      </Accordion>") end += 1;
  expect(
    end,
    "no closing `      </Accordion>` after the methodology title — re-derive the bound",
  ).toBeLessThan(lines.length);
  return lines.slice(start, end + 1).join("\n");
}

/**
 * The `ieee485-temperature-correction` entry of `METHOD_CONTENT`, bounded by
 * CONTENT: from its key line to the first following line that is exactly `  },`
 * — the entry-level closer at map indentation. Returns the region and the rest
 * of the file, so a scan can be run over either.
 *
 * Bounding exists for the same reason it does for Cosmic and Legacy above: one
 * entry legitimately carries a term the others must never carry. EBATT-461
 * Sprint 4b gave the temperature body IEEE 485-2020 §6.3.2's own deferral to
 * the battery manufacturer for temperatures below Table 1's coldest row — a
 * disclosure ADR-018 (k) requires and the paid PDF already ships
 * (`IEEE485PDFReport.tsx:650-658`). `manufacturer` is in FORBIDDEN_CLAIMS
 * because Legacy INVENTED provenance for fabricated arithmetic; reporting the
 * standard's own refusal to supply a value is the opposite claim.
 *
 * G1/G2 therefore scans the rest of the file with the full list and this region
 * with the list minus `manufacturer`, and G4 pays for the exemption with a
 * positive pin. Do NOT discharge this by deleting the entry from
 * FORBIDDEN_CLAIMS: that would unban the term for all five bodies.
 */
function temperatureEntry(): { region: string; bodyOnly: string; rest: string } {
  const { region, bodyOnly, start, end } = entryRegion("ieee485-temperature-correction");
  const lines = methodContentSrc.split("\n");
  return {
    region,
    bodyOnly,
    rest: [...lines.slice(0, start), ...lines.slice(end + 1)].join("\n"),
  };
}

/**
 * One `METHOD_CONTENT` entry, bounded by CONTENT: from its `"<key>": {` line to
 * the first following line that is exactly `  },`. Generalised from
 * `temperatureEntry()` (EBATT-788) so G6 can bound the duty-cycle entry the same
 * way. `start`/`end` are the bounding line indexes, inclusive.
 */
function entryRegion(key: string): {
  region: string;
  bodyOnly: string;
  start: number;
  end: number;
} {
  const lines = methodContentSrc.split("\n");
  const start = lines.findIndex((l) => l.includes(`"${key}": {`));
  expect(
    start,
    `the \`"${key}"\` entry is gone from method-content.tsx — this guard is ` +
      "scanning nothing",
  ).toBeGreaterThan(-1);
  let end = start + 1;
  while (end < lines.length && lines[end] !== "  },") end += 1;
  expect(
    end,
    `no closing \`  },\` at map indentation after the \`${key}\` key — ` +
      "re-derive the region bound",
  ).toBeLessThan(lines.length);
  const entryLines = lines.slice(start, end + 1);
  const region = entryLines.join("\n");
  // Non-vacuity: a bound that collapsed to a couple of lines would exempt
  // nothing and, worse, would let the rest-of-file scan pass while the real
  // body sat outside both scans.
  expect(
    region.length,
    `the ${key} region came out implausibly short — the bound is wrong and ` +
      "every scan over it is now unreliable",
  ).toBeGreaterThan(200);
  // POSITIVE pins must read the shipped prose only. The entry's own `//`
  // comments necessarily quote the tokens those pins look for ("Table 1",
  // "Below the 25", the engine anchors), so pinning against `region` would let
  // a deleted body stay green on the strength of the comment describing it —
  // a vacuous guard, which is the one outcome worse than no guard. NEGATIVE
  // scans keep using `region`: a false claim in a comment is still a false
  // claim.
  const bodyOnly = entryLines.filter((l) => !/^\s*\/\//.test(l)).join("\n");
  expect(
    bodyOnly.length,
    `stripping comments left almost nothing in the ${key} entry — the ` +
      "positive pins would be asserting against an empty string",
  ).toBeGreaterThan(200);
  return { region, bodyOnly, start, end };
}

describe("IEEE 485 methodology copy asserts nothing the engine does not do (EBATT-412)", () => {
  it("G1/G2 — method-content.tsx repeats none of Legacy's false claims", () => {
    const { region, rest } = temperatureEntry();
    for (const claim of FORBIDDEN_CLAIMS) {
      expect(
        rest.toLowerCase().includes(claim.toLowerCase()),
        `method-content.tsx contains "${claim}" — Legacy's verified-false ` +
          "methodology claim came back (EBATT-412 §2.2/§2.3). The engine reads " +
          "IEEE 485-2020 Table 1 for the temperature factor, uses a built-in " +
          "interpolated Kt table, and does no Peukert correction at all; every " +
          "sentence in this file must trace to a line in engine-ieee485.ts",
      ).toBe(false);
    }
    // The temperature entry is scanned with the SAME list minus the single
    // token EBATT-461 Sprint 4b exempts (see `temperatureEntry`). `datasheet`
    // is deliberately NOT exempt.
    for (const claim of FORBIDDEN_CLAIMS.filter((c) => c !== "manufacturer")) {
      expect(
        region.toLowerCase().includes(claim.toLowerCase()),
        `the ieee485-temperature-correction entry contains "${claim}". Only ` +
          "`manufacturer` is exempt there, and only because IEEE 485-2020 " +
          "§6.3.2 itself defers below-range temperatures to the battery " +
          "manufacturer (ADR-018 (k))",
      ).toBe(false);
    }
  });

  it("G3 — the five ieee485-* kickers are descriptive labels, not clause citations", () => {
    const kickers = ieee485Kickers();
    // Scope check first: a changed entry shape would silently reduce this to
    // zero assertions and report green while guarding nothing.
    expect(
      kickers.map((k) => k.key).sort(),
      "the five ieee485-* METHOD_CONTENT entries could not be extracted — " +
        "the entry shape changed, so this guard is scanning nothing",
    ).toEqual([...IEEE485_KEYS].sort());

    for (const { key, kicker } of kickers) {
      expect(
        CLAUSE_CITATION.test(kicker),
        `the kicker for "${key}" is "${kicker}", which reads as a standards ` +
          "clause citation. EBATT-412 §2.5: the previous `IEEE 485-2020 · §6.5` " +
          "kickers were fabricated — these labels must stay descriptive. (The " +
          "three en50272-2-* kickers legitimately carry § and ANNEX C and are " +
          "out of scope; this case reads the ieee485-* five only)",
      ).toBe(false);
    }
  });

  it("G4 — the CORRECT temperature behaviour is the one that shipped", () => {
    // Positive pin. G1's absence of "0.0043" is only half the claim; without
    // this, deleting the whole body would satisfy G1.
    //
    // RETARGETED, EBATT-461 Sprint 4b. This case used to pin the literal
    // `1 - 0.01`. EBATT-461 Sprint 3 replaced that closed form with the
    // IEEE 485-2020 §6.3.2 Table 1 lookup, so the old pin was asserting copy
    // the engine had stopped honouring: getTemperatureFactor
    // (engine-ieee485.ts:262) delegates to evaluateTemperatureCorrection
    // (src/lib/calculations/server/temperature-correction.ts), which
    // interpolates between adjacent tabulated rows and returns a clamped 1.300
    // below the coldest row (4.4 °C) with `outsideStandard: true`. The pin is
    // repointed, never deleted — the previous anchors read
    // `engine-ieee485.ts:30-36` and `battery-specs.ts:66-71`, both stale, and
    // TEMPERATURE_CONSTANTS at battery-specs.ts:68 is now unread by the engine.
    const { region, bodyOnly } = temperatureEntry();
    for (const token of ["Table 1", "4.4", "1.300"]) {
      expect(
        bodyOnly,
        `"${token}" is gone from the ieee485-temperature-correction body — the ` +
          "popover no longer describes the Table 1 lookup the engine performs " +
          "(engine-ieee485.ts:262 -> evaluateTemperatureCorrection)",
      ).toContain(token);
    }
    for (const retired of ["1 - 0.01", "1 / (1 -"]) {
      expect(
        region,
        `the temperature body has gone back to the retired closed-form ` +
          `correction ("${retired}"). EBATT-461 Sprint 3 made that arithmetic ` +
          "false; it is not what the engine computes",
      ).not.toContain(retired);
    }
    // Pays for the `manufacturer` exemption G1/G2 grants this entry: the
    // narrowed ban must not be satisfiable by the disclosure simply being gone.
    expect(
      bodyOnly.toLowerCase(),
      "the temperature body no longer defers to the manufacturer. §6.3.2 " +
        "tabulates nothing below Table 1's coldest row and the clamped 1.300 " +
        "is not an IEEE 485 value — ADR-018 (k) requires that disclosure",
    ).toContain("manufacturer");
  });

  it("G4b — CROSS-FILE TRIPWIRE: the runtime probe's anchors are really in the shipped body", () => {
    // EBATT-461 Sprint 4b. The browser-free §8.A probe locates this copy in a
    // minified webpack chunk by two string literals, and until now those
    // literals were tied to the card by COMMENTS ONLY. That is exactly how the
    // probe got missed from Sprint 4b's first file census: nothing mechanical
    // said the two files move together. This case says it.
    //
    // The probe is a blocking step in e2e-runtime-acceptance.yml, which is
    // UNFILTERED — so drift here reddens every PR in the repo, after a preview
    // build, minutes into CI. This check reproduces the same finding in
    // milliseconds with no build, which is what makes it worth its lines.
    //
    // Whitespace is normalised on both sides before comparing: the body is JSX
    // that prettier may re-wrap at any column, and the probe reads the RENDERED
    // text where those wraps have already collapsed to single spaces. Comparing
    // raw source would fail on a reflow that changed nothing a user can see.
    const probeSrc = readFileOrFail(
      RUNTIME_PROBE_FILE,
      "verify-ebatt-412-methodology-runtime.ts",
    );
    // `bodyOnly`, not `region`: this entry's own comments name
    // TEMPERATURE_BODY_PREFIX and quote "Below the 25", so scanning the comments
    // would let a deleted body satisfy the anchor check.
    const body = normalise(temperatureEntry().bodyOnly);

    // TEMPERATURE_BODY_PREFIX locates the body; TABLE_LOOKUP_CLAIM is the claim
    // asserted inside the window after it (leg T3b).
    for (const name of ["TEMPERATURE_BODY_PREFIX", "TABLE_LOOKUP_CLAIM"]) {
      const match = probeSrc.match(
        new RegExp(`\\bconst ${name}\\s*=\\s*"([^"]*)"`),
      );
      // Non-vacuity FIRST. A regex that matched nothing must fail loudly; a
      // silent empty string is a substring of everything and would turn this
      // tripwire into a no-op that reports green forever.
      expect(
        match,
        `could not extract \`const ${name} = "…"\` from ` +
          "scripts/verify-ebatt-412-methodology-runtime.ts. Either the constant " +
          "was renamed or the declaration was reformatted — re-derive this " +
          "extraction rather than deleting the case, or the copy/probe coupling " +
          "goes unchecked again",
      ).not.toBeNull();
      const literal = match![1];
      expect(literal.length, `${name} is an empty string literal`).toBeGreaterThan(0);
      expect(
        body,
        `the runtime probe anchors on ${JSON.stringify(literal)} (${name}), ` +
          "which is NOT in the ieee485-temperature-correction body. The probe " +
          "will fail against a correct preview, or worse pass vacuously. Change " +
          "the copy and the probe in the SAME commit",
      ).toContain(normalise(literal));
    }
  });

  it("G5 — CROSS-ITEM TRIPWIRE (P09): the design-margin sentence is still true", () => {
    // Deliberate. When P09 wires INDUSTRY_FACTORS[...].additionalMargin into
    // the calculation, this sentence becomes false and this case goes red.
    // Rewrite the copy; do not delete the assertion. See the header.
    expect(
      methodContentSrc,
      "the design-margin body no longer says the industry margin `does not " +
        "change this calculation on its own`. If plan item P09 just wired " +
        "INDUSTRY_FACTORS[...].additionalMargin into the engine, this tripwire " +
        "fired as designed: rewrite the popover body to describe the new " +
        "behaviour, then update this assertion. Do NOT delete it",
    ).toContain("does not change this calculation on its own");
  });

  it("G6 — the duty-cycle body describes the section walk the engine performs (EBATT-788)", () => {
    // Until EBATT-788 this was the #697 / P11 tripwire (see the header). The body
    // now describes the walk as shipped; the two engine lines below are the ones
    // it, and Kt (h), are derived from.
    const { region, bodyOnly } = entryRegion("ieee485-duty-cycle-method");
    const body = normalise(bodyOnly);
    for (const token of ["Section S", "ΔI × Kt (h)", "signed", "subtracts", "largest section total"]) {
      expect(body, `the duty-cycle body lost "${token}"`).toContain(token);
    }
    for (const retired of ["time remaining in the cycle", "contribute nothing", "running total"]) {
      expect(normalise(region), `the duty-cycle body says "${retired}" again`).not.toContain(retired);
    }
    expect(methodContentSrc).not.toContain("KNOWN-WRONG-PENDING");

    const rederive =
      "if this engine line changes, Kt (h) (kt-hours.ts) and the duty-cycle " +
      "popover must be re-derived (EBATT-788)";
    expect(
      readFileOrFail(SECTION_WALK_FILE, "ieee485-section-walk.ts"),
      rederive,
    ).toContain("const termAh = (period.loadChange * (tMinutes / 60)) / kt;");
    expect(
      readFileOrFail(ENGINE_FILE, "engine-ieee485.ts"),
      rederive,
    ).toContain("period.timeToEnd = term.tMinutes;");
  });

  it("G7 — the MethodHint region of Cosmic repeats none of the false claims", () => {
    const region = methodHintRegion();
    for (const claim of FORBIDDEN_CLAIMS) {
      expect(
        region.toLowerCase().includes(claim.toLowerCase()),
        `the MethodHint region contains "${claim}". Scope note: this case reads ` +
          "ONLY `function MethodHint`, because the wider file legitimately " +
          "carries `Manufacturer` (:1108, the battery-model card). It previously " +
          "also carried `Adjusted Peukert N` (P09/P10), retired by EBATT-458 " +
          "(P10) Sprint 2. Do not widen this case to the whole file",
      ).toBe(false);
    }
  });

  it("G8 — all five popover anchors are still wired into Cosmic", () => {
    for (const key of IEEE485_KEYS) {
      expect(
        cosmicSrc,
        `\`methodKey="${key}"\` is gone from CosmicIEEE485SizingCalculator.tsx ` +
          "— one of the five restored `?` affordances was dropped (spec §4.2)",
      ).toContain(`methodKey="${key}"`);
    }
  });

  it("G10 — the informative Annex A is never named as Kt's normative authority (EBATT-424 §3.5)", () => {
    // COMPENSATING ASSERTION for the "Annex A" entry removed from
    // FORBIDDEN_CLAIMS above.
    //
    // RETRACTED, EBATT-424 Sprint 3 (§3.5, §9a). This comment used to say the
    // blanket ban "could not stand alongside §7 A4, which requires the
    // calculation record to cite the annex as the LEAD-ACID data source", and
    // that citing it as a requirement "is wrong for every chemistry; citing it
    // as a data source is right for one". THAT REASONING IS RETRACTED. It is the
    // chemistry-scope premise, and it is what put `Annex A Table A.1` into
    // production on all four chemistries — the repo's own guard arguing for the
    // claim the spec removes.
    //
    // A4 operative: Annex A is INFORMATIVE sizing examples over a hypothetical
    // cell, and the table named does not exist for ANY chemistry — §6.4.3 says Kt
    // values "are obtained from battery manufacturers … there is no generic table
    // in the standard" (docs/references/IEEE485-SOURCES.md:39-57). Kt's METHOD
    // clause is §6.4.3; its DATA provenance is the in-repo catalogue /
    // manufacturer data. There is no chemistry for which the annex is a correct
    // Kt data source.
    //
    // The first two patterns catch AUTHORITY framing. They catch neither live
    // defect string, which was measured, not assumed (spec §3.5 table): both
    // `'…§6.4.3; data: Annex A Table A.1)'` and `'Annex A Table A.1 (lead-acid
    // tables)'` used DATA-SOURCE framing and matched neither. That is what the
    // third assertion below exists for.
    for (const [what, src] of [
      ["method-content.tsx", methodContentSrc],
      ["the MethodHint region of Cosmic", methodHintRegion()],
      // Added by EBATT-424 Sprint 3: the two files the live defect actually
      // shipped in. The guard scanned neither, which is why the claim reached
      // production. Local to this `it()` — not the module-level source list —
      // so the blast radius stays contained.
      [
        "the IEEE 485 Calculation Record",
        readFileOrFail(
          join(process.cwd(), "src/components/tools/IEEE485ComplianceCert.tsx"),
          "IEEE485ComplianceCert.tsx",
        ),
      ],
      [
        "the IEEE 485 engine",
        readFileOrFail(
          join(process.cwd(), "src/lib/calculations/server/engine-ieee485.ts"),
          "engine-ieee485.ts",
        ),
      ],
      // EBATT-436: the two RENDERED surfaces the EBATT-424 sweep did not reach.
      // The PDF shipped a third spelling ("from … Annex A tables": lowercase,
      // plural, no authority verb) that matched none of the three patterns
      // below — so each entry here is necessary but NOT sufficient. The two
      // entries are covered differently, and the difference matters
      // (EBATT-436 reviewer M-1):
      //
      //   - IEEE485PDFReport.tsx — the rendered-text guard at
      //     src/__tests__/reports/ieee485-pdf-claim-content.test.ts renders that
      //     document and reads its text back, so THAT is what actually closes
      //     the gap; this source entry is the belt to its braces.
      //   - LegacyIEEE485SizingCalculator.tsx — no guard renders this surface to
      //     an EXTRACTABLE DOCUMENT the way the PDF guard above does, so its Kt
      //     provenance has no renders-and-reads-the-artifact-back oracle. Its
      //     coverage is this source-grep entry (ABSENCE of the retired spellings)
      //     plus the jsdom PRESENCE assertion in
      //     src/__tests__/tools/ieee485-design-margin.test.tsx, which pins
      //     §6.4.3 into the rendered methodology copy. Absence alone would stay
      //     green if a future edit deleted the citation outright.
      [
        "the paid IEEE 485 PDF report",
        readFileOrFail(
          join(process.cwd(), "src/components/tools/IEEE485PDFReport.tsx"),
          "IEEE485PDFReport.tsx",
        ),
      ],
      [
        "the Legacy IEEE 485 calculator",
        readFileOrFail(
          join(
            process.cwd(),
            "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
          ),
          "LegacyIEEE485SizingCalculator.tsx",
        ),
      ],
    ] as const) {
      expect(
        src,
        `${what} attributes something to Annex A as though the annex required ` +
          "it. Annex A is INFORMATIVE and lead-acid only — it is a data source, " +
          "never an authority. Attribute the method to §6.4.3 instead",
        // Widened after the EBATT-424 Sprint 2 review: the original four-way
        // alternation let "in accordance with Annex A" and "as prescribed in
        // Annex A" through, which are the same authority claim in a register a
        // standards document is MORE likely to use, not less.
      ).not.toMatch(
        /(?:per|under|required by|mandated by|in accordance with|according to|prescribed in|pursuant to)\s+Annex\s+A/i,
      );
      expect(
        src,
        `${what} says Annex A requires/mandates/specifies something. Same ` +
          "defect as above in the active voice: an informative annex specifies " +
          "nothing (EBATT-424 §3.5, EBATT-412 §2.5)",
        // Same widening in the active voice: "Annex A governs Kt" and "Annex A
        // defines the capacity rating factor" both passed the original three.
      ).not.toMatch(
        /Annex\s+A\s+(?:requires|mandates|specifies|governs|defines|prescribes|establishes)/i,
      );
      // EBATT-424 §3.5 — TABLE EXISTENCE, not authority framing. This is the only
      // pattern that matches the two strings that actually shipped; the two above
      // were run against both and match neither. Widening their alternations
      // cannot close the gap — no number of authority verbs matches `data:`.
      expect(
        src,
        `${what} names an IEEE 485 "Annex A Table A.x". No such table exists — ` +
          '§6.4.3 says Kt values "are obtained from battery manufacturers" and ' +
          "there is no generic table in the standard " +
          "(docs/references/IEEE485-SOURCES.md:39-57). False under EVERY " +
          "framing, authority or data-source, and for every chemistry",
      ).not.toMatch(/Annex\s+A\s+Table\s+A\.\d/i);
    }
  });

  it("G11 — the engine source carries no superseded clause cite and no fabricated table (EBATT-424 A9)", () => {
    // A9 is a GREP over the engine source, not a render assertion, because two of
    // the sites it covers are COMMENTS (`getTableKtFactor`'s doc comment and
    // `getTemperatureFactor`'s jsdoc). They render nothing, so no runtime probe
    // over any input can observe them — and a source comment restating the false
    // provenance is exactly how the next author restores it.
    const src = readFileOrFail(ENGINE_FILE, "the IEEE 485 engine");
    // NON-VACUITY FIRST. All three checks below are ABSENCE checks and pass on an
    // empty string, a renamed file, or an engine that stopped emitting notes.
    expect(
      src,
      "the engine no longer pushes complianceNotes — this guard is scanning " +
        "something that is not the note emitter, so its absence checks prove nothing",
    ).toContain("complianceNotes.push(");
    expect(
      src,
      "the engine still cites the superseded Section 5.2 / Section 5.3 " +
        "numbering. Design margin is §6.3.3 and temperature correction is §6.3.2 " +
        "(docs/references/IEEE485-SOURCES.md) — EBATT-424 A3/A9",
    ).not.toMatch(/Section 5\.[23]/);
    expect(
      src,
      'the engine names an "Annex A Table A.x" as the source of a shipped Kt ' +
        "value. That table does not exist for any chemistry (EBATT-424 A4)",
    ).not.toMatch(/Annex\s+A\s+Table\s+A\.\d/i);
  });

  it("G9 — Cosmic still does not spell the word EBATT-407 row 9 counts", () => {
    // Re-pinned at this spec's own boundary so a future author who writes the
    // word into a comment here gets a targeted failure, rather than a confusing
    // one in another spec's characterization test
    // (ieee485-cosmic-legacy-delta.test.ts:83-87 expects exactly 0).
    const word = ["method", "ology"].join("");
    const occurrences = cosmicSrc.toLowerCase().split(word).length - 1;
    expect(
      occurrences,
      `CosmicIEEE485SizingCalculator.tsx now contains "${word}" ${occurrences} ` +
        "time(s). EBATT-407 delta row 9 pins that count at 0: Cosmic ships " +
        "popovers INSTEAD OF porting Legacy's collapsible section (spec §2.4), " +
        "and spending the word on a comment records a restoration that did not " +
        "happen",
    ).toBe(0);
  });

  it("G12-vacuity — the Legacy methodology bound reached the panel bodies (EBATT-459)", () => {
    // NON-VACUITY FIRST, the standing convention in this family (G3, G11, and
    // ieee485-reference-only-parameters-guard.test.ts case 1). G12 below is an
    // ABSENCE check and passes on an empty string, so a bound that collapsed to
    // the `<Accordion>` props alone would report green while guarding nothing.
    const region = legacyMethodologyRegion();
    // Content anchor — the stronger of the two checks. This heading sits in the
    // THIRD panel of the accordion body, so matching it proves the bound ran
    // past the props and the first two panels rather than stopping early.
    expect(
      region,
      "the Legacy methodology region no longer contains the `IEEE 485-2020 " +
        "Duty Cycle Method` heading — either the accordion body was gutted or " +
        "the `      </Accordion>` bound matched too early. Re-derive the bound; " +
        "do not delete this case",
    ).toContain("IEEE 485-2020 Duty Cycle Method");
    // Absolute size floor. DELIBERATE DEVIATION from spec §5 Sprint 2 case 3,
    // which asks that the region be "a substantial fraction of the file": the
    // region is 2811 of 81253 chars (3.46%) and is SUPPOSED to be small — one
    // accordion inside a 2034-line component — so that wording taken literally
    // is red on arrival on correct code. The spec's stated intent, "proving the
    // bound did not collapse to a few lines", is a floor on ABSOLUTE size, and
    // that is what these two are. Measured 2026-09-01: 2811 chars / 65 lines,
    // so both floors carry more than 2x headroom.
    expect(
      region.length,
      `the Legacy methodology region is only ${region.length} chars — the ` +
        "content bound collapsed and G12/G13 are scanning almost nothing",
    ).toBeGreaterThan(1200);
    expect(
      region.split("\n").length,
      `the Legacy methodology region is only ${region.split("\n").length} ` +
        "lines — the content bound collapsed and G12/G13 are scanning almost " +
        "nothing",
    ).toBeGreaterThan(30);
  });

  it("G12 — the Legacy methodology region repeats none of the false claims (EBATT-459)", () => {
    const region = legacyMethodologyRegion();
    for (const claim of FORBIDDEN_CLAIMS) {
      expect(
        region.toLowerCase().includes(claim.toLowerCase()),
        `the Legacy methodology accordion contains "${claim}" — EBATT-459 ` +
          "Sprint 1 removed the four verified-false claims from it and one has " +
          "come back. The engine uses a 0.01 coefficient, an interpolated Kt " +
          "table, and no Peukert correction at all. Scope note: this case reads " +
          "ONLY the `IEEE 485 Methodology` Accordion body, because the wider " +
          "file legitimately carries `Manufacturer` in the battery-model card " +
          "(`{selectedBattery.manufacturer}`) from another plan item. DO NOT " +
          "WIDEN THIS CASE TO THE WHOLE FILE — it is red on arrival there, on " +
          "correct code, which is the same failure mode this file's header " +
          "already records for Cosmic",
      ).toBe(false);
    }
  });

  it("G13 — the CORRECT temperature coefficient is the one that shipped in Legacy (EBATT-459)", () => {
    // Positive pin, mirroring G4's role for method-content.tsx. G12's absence of
    // `0.0043` is only half the claim: deleting the accordion body outright
    // would satisfy G12 on its own.
    //
    // EXPIRY — ADR-017 ruling (h.1)
    // (adr/ADR-017-temperature-voltage-window-procurement.md:77). The closed-form
    // reciprocal this pin holds is ruled a DEFECT below 25 °C: it is
    // non-conservative against the normative Table 1 of §6.3.2 (1.176 vs 1.190
    // at 10 °C; 1.259 vs 1.300 at 4.4 °C), and (h.1) orders it replaced by
    // Table 1 interpolation. When that lands, the accordion copy changes and
    // THIS ASSERTION GOES RED BY DESIGN. The correct response is to rewrite the
    // copy to describe the interpolation and RE-PIN this assertion on the new
    // text — not to delete it. Deleting it re-opens exactly the "shipped copy
    // quietly became false" hole EBATT-459 closed. Same discipline as the G5/G6
    // cross-item tripwires above.
    const region = legacyMethodologyRegion();
    expect(
      region,
      "the `1 - 0.01` temperature coefficient is gone from the Legacy " +
        "methodology accordion. `getTemperatureFactor` " +
        "(engine-ieee485.ts:245-251) with CORRECTION_COEFFICIENT 0.01 " +
        "(server/tables/battery-specs.ts:70) is what the tool actually " +
        "computes. If ADR-017 (h.1) Table 1 interpolation just landed, rewrite " +
        "the copy and re-pin here — do NOT delete this assertion",
    ).toContain("1 - 0.01");
    // DURABLE companion pin. ADR-017 (h.2) rules the flat 1.0 at or above 25 °C
    // CONFORMING and explicitly retracts an earlier reading of it as a defect,
    // so unlike the coefficient above this one SURVIVES the (h.1) change.
    //
    // Matched against the ENTITY-ESCAPED source form: the JSX reads
    // `T &lt; 25 °C`, so a raw `T < 25` needle would silently never match and an
    // assertion that always passes is worse than none. This guard is
    // `readFileSync` + string matching and renders nothing. (Sprint 1's T-C
    // asserts the same property against the rendered DOM, where `&lt;` has
    // already been decoded — its needle is right there and wrong here.)
    expect(
      region,
      "the Legacy temperature copy no longer states that the correction applies " +
        "BELOW 25 °C only. ADR-017 (h.2) rules the flat 1.0 at or above 25 °C " +
        "CONFORMING, so the one-sidedness must stay stated",
    ).toMatch(/T\s*(?:&lt;|<)\s*25/);
  });
});
