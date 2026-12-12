/**
 * EBATT-428 Sprint 3 — executable falsifiability for the §8.A B1 assertion.
 *
 * WHY THIS FILE IS HERE AND NOT IN `e2e/`. `vitest.config.ts` excludes `e2e/**`
 * outright (#538) and `playwright.config.ts` matches only `*.spec.ts` /
 * `*.e2e.ts` — so a `*.test.ts` placed under `e2e/` is collected by NEITHER
 * runner. `e2e/fixtures/auth-redirect.test.ts` and
 * `e2e/fixtures/runtime-diagnostics.test.ts` are in exactly that state today.
 * Putting this file there would have been a silent false green.
 *
 * WHY IT MATTERS. `e2e-runtime-browser.yml` — where B1 actually executes — is
 * `continue-on-error: true` and is deliberately never a required status check.
 * This file runs under `npm test` in `unit-tests.yml` on every PR, so it is the
 * BLOCKING leg of Sprint 3's coverage. It proves the assertion LOGIC
 * discriminates; B1 proves the real document satisfies it.
 *
 * WHAT "FALSIFIABLE" MEANS HERE. SPEC §8.A-R requires that B1 "be shown to FAIL
 * against the pre-fix build … A green B1 that was never observed red proves
 * only that the extractor runs." Case group 2 is that demonstration at the
 * predicate level: the pre-fix render's exact output string,
 * "Energy Capacity 6 Wh", makes the kWh leg FALSE and the absence leg TRUE —
 * both legs of B1 red.
 *
 * The strings below are not invented. They were MEASURED during Sprint 3 by
 * rendering the real `ReportTable` with the real `buildSizingResultsRows`
 * through `@react-pdf/renderer`'s `renderToBuffer` and reading the bytes back
 * with `unpdf@1.8.1`; the fixed build extracted
 * "… String Capacity 180.5 Ah Energy Capacity 5.7 kWh Worst-Case Kt 1.1000 …"
 * and the pre-fix row expression (`toFixed(0)} Wh`) extracted
 * "… String Capacity 180.5 Ah Energy Capacity 6 Wh Worst-Case Kt 1.1000 …".
 */
import { describe, it, expect } from "vitest";
// Relative, not "@/": the predicates live beside the Playwright fixture that
// consumes them, and the "@" alias maps only to `src`. `tsconfig.json`'s
// include is `**/*.ts`, so `e2e/` typechecks from here.
import {
  ENERGY_KWH_PATTERN,
  ENERGY_WH_DEFECT_PATTERN,
  DUTY_HEADER_NEEDLE,
  LOAD_HEADER_NEEDLE,
  headerRepetitionArms,
  normalizePdfText,
  statesEnergyInKwh,
  statesEnergyInWh,
  statesMaxDodDefect,
} from "../../../e2e/fixtures/pdf-text";

/** The measured fixed-build extraction, trimmed to the rows around the target. */
const FIXED_EXTRACTION =
  "PARAMETER VALUE\nRequired Cell Capacity 180.5 Ah\nCells in Series 24\n" +
  "String Capacity 180.5 Ah\nEnergy Capacity 5.7 kWh\nWorst-Case Kt 1.1000";

/** The measured PRE-FIX extraction — same document, `toFixed(0)} Wh` row. */
const PREFIX_EXTRACTION =
  "PARAMETER VALUE\nRequired Cell Capacity 180.5 Ah\nCells in Series 24\n" +
  "String Capacity 180.5 Ah\nEnergy Capacity 6 Wh\nWorst-Case Kt 1.1000";

describe("EBATT-428 §8.A B1 predicates — the fixed build passes", () => {
  it("accepts the corrected row in isolation", () => {
    expect(statesEnergyInKwh("Energy Capacity 5.7 kWh")).toBe(true);
    expect(statesEnergyInWh("Energy Capacity 5.7 kWh")).toBe(false);
  });

  it("accepts the Sprint 1 unit-test fixture value (21.7 kWh)", () => {
    expect(statesEnergyInKwh("Energy Capacity 21.7 kWh")).toBe(true);
    expect(statesEnergyInWh("Energy Capacity 21.7 kWh")).toBe(false);
  });

  it("accepts the measured whole-table extraction from the real ReportTable", () => {
    expect(statesEnergyInKwh(FIXED_EXTRACTION)).toBe(true);
    expect(statesEnergyInWh(FIXED_EXTRACTION)).toBe(false);
  });
});

describe("EBATT-428 §8.A B1 predicates — the PRE-FIX build fails (falsifiability)", () => {
  it("rejects the #746 defect row: the kWh leg of B1 goes RED", () => {
    // This is the assertion SPEC §8.A-R demands: B1 would have FAILED on the
    // build that shipped the defect. Executing a pre-fix *preview build* is the
    // in-dispatch operation that false-halted #333, so the proof is made here.
    expect(statesEnergyInKwh("Energy Capacity 6 Wh")).toBe(false);
    expect(statesEnergyInWh("Energy Capacity 6 Wh")).toBe(true);
  });

  it("rejects the measured PRE-FIX whole-table extraction: BOTH B1 legs go RED", () => {
    expect(statesEnergyInKwh(PREFIX_EXTRACTION)).toBe(false);
    expect(statesEnergyInWh(PREFIX_EXTRACTION)).toBe(true);
  });

  it("is not fooled by the kWh spelling: ' kWh' must not satisfy the Wh defect pattern", () => {
    // The defect pattern requires a SPACE before `Wh`. In "5.7 kWh" the
    // preceding character is `k`, so a correct document cannot match it. If
    // this ever inverts, the absence leg of B1 has become unfalsifiable.
    expect(ENERGY_WH_DEFECT_PATTERN.test("Energy Capacity 5.7 kWh")).toBe(false);
    expect(ENERGY_KWH_PATTERN.test("Energy Capacity 6 Wh")).toBe(false);
  });
});

describe("EBATT-428 §8.A B1 predicates — extraction-shape tolerance", () => {
  it("normalises pdf.js item boundaries before matching", () => {
    // pdf.js reports text ITEMS, not lines; a table cell can arrive split.
    const split = "Energy\nCapacity\n\n  5.7   \nkWh";
    expect(normalizePdfText(split)).toBe("Energy Capacity 5.7 kWh");
    expect(statesEnergyInKwh(split)).toBe(true);
    expect(statesEnergyInWh(split)).toBe(false);
  });

  it("still rejects a split PRE-FIX extraction", () => {
    const split = "Energy\nCapacity\n\n  6   \nWh";
    expect(statesEnergyInKwh(split)).toBe(false);
    expect(statesEnergyInWh(split)).toBe(true);
  });
});

describe("EBATT-428 §8.A B1 predicates — why liveness is asserted first", () => {
  it("an empty extraction satisfies the absence leg trivially", () => {
    // THIS is the reason the runtime spec asserts non-empty text carrying the
    // record title BEFORE asserting the absence of ` Wh`. Both predicates are
    // false on "", so an absence-only B1 would pass over a broken extractor —
    // the false green SPEC §8.A-R says has already cost this project once.
    expect(statesEnergyInWh("")).toBe(false);
    expect(statesEnergyInKwh("")).toBe(false);
  });

  it("a document that never mentions Energy Capacity also passes the absence leg", () => {
    const unrelated = "PARAMETER VALUE Required Cell Capacity 180.5 Ah";
    expect(statesEnergyInWh(unrelated)).toBe(false);
    // …which is exactly why the kWh leg is asserted POSITIVELY as well.
    expect(statesEnergyInKwh(unrelated)).toBe(false);
  });
});

/**
 * EBATT-440 §8.A RA-4/RA-6 — the same discipline, one spec later.
 *
 * `headerRepetitionArms` and `statesMaxDodDefect` are consumed by
 * `e2e/ebatt-440-ieee485-pdf-presentation.runtime.spec.ts` and by
 * `ebatt-413-ieee485-aging-claims.runtime.spec.ts`'s `[§8.A #3b]`, both of which
 * run on the NON-blocking `e2e-runtime-browser.yml` job. This block is the
 * blocking leg: it proves the oracle DISCRIMINATES, so that when RA-4 comes back
 * green on a real download the green means something.
 *
 * The page fixtures below are hand-written rather than rendered, but they are
 * not invented: every cell in them is read off the real markup in
 * `IEEE485PDFReport.tsx` (cited case by case), because a fixture that models a
 * page shape the report cannot produce proves nothing about the caller. That is
 * not hypothetical — the previous version of this block modelled a `Description`
 * column the Load Details table does not have, and a green run over it is what
 * let the runtime spec ship with row markers that select the wrong pages.
 * What is separately MEASURED is the `138%` collision documented on
 * `MAXDOD_PERCENT_DEFECT_PATTERN`; the last case pins it.
 */
describe("EBATT-440 §8.A RA-4 predicates — headerRepetitionArms, both arms", () => {
  /**
   * The fixtures below model the REAL Load Details page shape, read off
   * `IEEE485PDFReport.tsx`:
   *
   *   - `:451-462` header row — SIX cells, `Type Power (kW) Current (A)
   *     Start (min) End (min) Duration`. There is no Description column.
   *   - `:463-476` data row — `TYPE power.toFixed(2) current.toFixed(1)
   *     startTime endTime duration min`. There is no description cell.
   *   - `:478-493` "Load Descriptions:" bullets — a SIBLING of the table
   *     container (closed at `:477`), so they are their own trailing region and
   *     can occupy a page after the table ends.
   *
   * The earlier version of this fixture put the marker inline with the row and a
   * `Description` column in the header. Neither exists, and modelling them is
   * what let the runtime spec ship with `description` strings as row markers —
   * markers that select the BULLET pages. The `description markers` case below
   * pins that mistake so it cannot come back green.
   */
  const power = (i: number): string => (100.13 + i * 5).toFixed(2);
  const ROW_MARKERS = [power(0), power(1), power(2), power(3)];
  const description = (i: number): string => `EBATT-440-LOAD-${i}-OF-4`;

  const LOAD_HEADER_LINE =
    "Type Power (kW) Current (A) Start (min) End (min) Duration";
  const row = (i: number): string =>
    `DC ${power(i)} 0.0 ${i * 5} ${60 + i * 5} 60 min`;

  /**
   * A four-page report: cover, two paginated row pages (the header repeated by
   * Sprint 1's `fixed`), then the descriptions bullets spilling onto their own
   * page — carrying no row cells and, correctly, no header.
   */
  const CORRECT_PAGES = [
    "IEEE 485 Battery Sizing Report Executive Summary Required Cell Capacity 180.5 Ah",
    `Load Details ${LOAD_HEADER_LINE}\n${row(0)}\n${row(1)}`,
    `${LOAD_HEADER_LINE}\n${row(2)}\n${row(3)}`,
    `Load Descriptions:\n• ${description(1)}\n• ${description(2)}\n• ${description(3)}\n• ${description(4)}`,
  ];

  it("reports header-present on every row-bearing page of a correct render", () => {
    const arms = headerRepetitionArms(
      CORRECT_PAGES,
      LOAD_HEADER_NEEDLE,
      ROW_MARKERS,
    );
    expect(arms).toHaveLength(4);
    // Non-vacuity first, for the reason the block below this one gives.
    expect(arms.filter((a) => a.hasRows)).toHaveLength(2);
    expect(arms.every((a) => !a.hasRows || a.hasHeader)).toBe(true);
    // The cover carries neither, so the leak arm is clean too.
    expect(arms[0]).toEqual({ hasRows: false, hasHeader: false });
    // …and so does the bullets page: no row cells, and no header leaked past
    // the table container. THIS is the page the runtime spec's negative arm has
    // to be right about.
    expect(arms[3]).toEqual({ hasRows: false, hasHeader: false });
  });

  it("would have caught the description-marker mistake: bullets are not rows", () => {
    // The defect this fixture exists to catch. Feeding the load `description`
    // strings as row markers — which the runtime spec did until this sprint —
    // labels the BULLETS page as row-bearing and the two real row pages as
    // empty, against a document that is entirely correct.
    const arms = headerRepetitionArms(
      CORRECT_PAGES,
      LOAD_HEADER_NEEDLE,
      [1, 2, 3, 4].map(description),
    );
    // The bullets page: "has rows", no header → the runtime spec's POSITIVE arm
    // would report a Sprint-1 browser-renderer defect that does not exist.
    expect(arms[3]).toEqual({ hasRows: true, hasHeader: false });
    expect(arms.every((a) => !a.hasRows || a.hasHeader)).toBe(false);
    // …and both real row pages: "no rows", header present → the NEGATIVE arm
    // fires too, reporting a header leak that does not exist either.
    expect(arms[1]).toEqual({ hasRows: false, hasHeader: true });
    expect(arms[2]).toEqual({ hasRows: false, hasHeader: true });
  });

  it("goes RED on the PRE-FIX shape: rows continue, the header does not (falsifiability)", () => {
    // THIS is the case that proves RA-4 can fail. Without `fixed` on the header
    // row (`IEEE485PDFReport.tsx:451-455`, Sprint 1), @react-pdf renders the
    // header once and the continuation page carries bare rows.
    const prefixPages = [
      CORRECT_PAGES[0],
      CORRECT_PAGES[1],
      `${row(2)}\n${row(3)}`, // continuation, no header row
    ];
    const arms = headerRepetitionArms(
      prefixPages,
      LOAD_HEADER_NEEDLE,
      ROW_MARKERS,
    );
    expect(arms[2]).toEqual({ hasRows: true, hasHeader: false });
    // …so the assertion the runtime spec makes would fail on this document.
    expect(arms.every((a) => !a.hasRows || a.hasHeader)).toBe(false);
  });

  it("detects the LEAK arm: a header stranded on a page carrying no rows", () => {
    // SPEC §5 Sprint 1 case 3 — the "wrong `fixed`" shape, where the header is
    // stamped onto every page including ones with no table on them. An oracle
    // that only checked `hasRows ⇒ hasHeader` would call this correct.
    const leakPages = [`Executive Summary ${LOAD_HEADER_LINE}`, CORRECT_PAGES[1]];
    const arms = headerRepetitionArms(
      leakPages,
      LOAD_HEADER_NEEDLE,
      ROW_MARKERS,
    );
    expect(arms[0]).toEqual({ hasRows: false, hasHeader: true });
    expect(arms.some((a) => !a.hasRows && a.hasHeader)).toBe(true);
  });

  it("matches row markers as whole tokens, not substrings", () => {
    // A numeric marker is a substring hazard: the cumulative ampere-hour column
    // of the duty-cycle worksheet renders 2-dp figures too. If "100.13" matched
    // inside "21100.13", a worksheet page would count as carrying Load Details
    // rows and the positive arm would report a defect that is not there.
    const collisionPage =
      "Duty Cycle Worksheet Section term (Ah) 21100.13 100.134";
    expect(
      headerRepetitionArms([collisionPage], LOAD_HEADER_NEEDLE, ROW_MARKERS)[0],
    ).toEqual({ hasRows: false, hasHeader: false });
    // …while the same digits standing alone as a cell DO count.
    expect(
      headerRepetitionArms(
        [`${LOAD_HEADER_LINE} ${row(0)}`],
        LOAD_HEADER_NEEDLE,
        ROW_MARKERS,
      )[0],
    ).toEqual({ hasRows: true, hasHeader: true });
  });

  it("tolerates pdf.js splitting the needle across text items", () => {
    // `Start` and `(min)` are separate <Text> children in the header row, so
    // pdf.js can emit them as separate items on separate lines. Normalising
    // first rejoins them — the same tolerance `findRetiredIeee485Claim` has.
    const split = [
      `Type Power (kW) Current (A) Start\n(min)\nEnd (min)\nDuration\n${row(0)}`,
    ];
    const arms = headerRepetitionArms(split, LOAD_HEADER_NEEDLE, ROW_MARKERS);
    expect(arms[0]).toEqual({ hasRows: true, hasHeader: true });
  });

  it("distinguishes the two tables by needle", () => {
    // The worksheet header (`IEEE485PDFReport.tsx:705-712`) shares no cell name
    // with the Load Details header, so neither needle can read the other's page.
    // The runtime spec makes no worksheet ASSERTION — a worksheet row prints
    // only engine-computed figures, so no per-row marker is constructible from
    // a seeded input — but the needles must still not cross-match.
    //
    // This synthetic page must carry the SHIPPED worksheet caption: it is the
    // input that makes the `DUTY_HEADER_NEEDLE` arm below true, so a caption
    // rename that misses it turns a real assertion into a false RED.
    const worksheetPage =
      "Duty Cycle Worksheet Period Time (min) Load (A) ΔI (A) t to End Kt " +
      "Section term (Ah) Cumulative\n1 0 2085.0 +2085.0 60 1.050 425.30 425.30";
    expect(
      headerRepetitionArms([worksheetPage], LOAD_HEADER_NEEDLE, ROW_MARKERS)[0],
    ).toEqual({ hasRows: false, hasHeader: false });
    expect(
      headerRepetitionArms([worksheetPage], DUTY_HEADER_NEEDLE, ROW_MARKERS)[0],
    ).toEqual({ hasRows: false, hasHeader: true });
  });

  it("returns [] for no pages — so 'every page has a header' is vacuously true", () => {
    // The empty-input trap, restated for RA-4. `[].every(...)` is TRUE, so a
    // runtime spec that asserted only `arms.every(...)` would pass over a failed
    // extraction. This is why the runtime spec asserts `pages.length > 0` and
    // `rowPages > 0` BEFORE the repetition assertion.
    const arms = headerRepetitionArms([], LOAD_HEADER_NEEDLE, ROW_MARKERS);
    expect(arms).toEqual([]);
    expect(arms.every((a) => !a.hasRows || a.hasHeader)).toBe(true);
  });

  it("reports no rows when the markers are absent, however many pages there are", () => {
    const arms = headerRepetitionArms(CORRECT_PAGES, LOAD_HEADER_NEEDLE, []);
    expect(arms.filter((a) => a.hasRows)).toHaveLength(0);
    // …which the runtime spec's `rowPages > 0` gate turns into a loud failure
    // rather than a silent pass.
  });
});

describe("EBATT-440 §8.A RA-6 predicate — statesMaxDodDefect, both ways", () => {
  it("is TRUE on the percentage-convention signature (the defect)", () => {
    // `maxDOD: 80` reaching `(maxDOD * 100).toFixed(0)` — SPEC §2.6, the four
    // producers Sprint 3 corrected (commit 5233cbcf).
    expect(statesMaxDodDefect("Maximum Depth of Discharge: 8000%")).toBe(true);
    // Every convention value the defect can produce, not just 0.8's:
    expect(statesMaxDodDefect("Maximum Depth of Discharge: 7000%")).toBe(true);
    expect(statesMaxDodDefect("Maximum Depth of Discharge: 8500%")).toBe(true);
    expect(statesMaxDodDefect("Maximum Depth of Discharge: 9000%")).toBe(true);
  });

  it("is FALSE on the corrected fraction convention", () => {
    expect(statesMaxDodDefect("Maximum Depth of Discharge: 80%")).toBe(false);
    expect(statesMaxDodDefect("Maximum Depth of Discharge: 70%")).toBe(false);
  });

  it("does NOT fire on the report's legitimate three-digit K_dm percentage", () => {
    // MEASURED, and the reason the pattern is `\d{4,}` and not `\d{3,}`:
    // `IEEE485PDFReport.tsx:623` renders `K_dm = {(totalMargin * 100).toFixed(0)}%`
    // and `ieee485-maxdod-convention.test.ts:113-115` records that fixture
    // rendering `138%`. A `\d{3,}` RA-6 would have been RED on every correct
    // report — a false alarm dressed as coverage.
    expect(statesMaxDodDefect("K_dm = 138% (factor: 1.38)")).toBe(false);
    expect(statesMaxDodDefect("Charge efficiency 100%")).toBe(false);
    // The `toFixed(1)` Kt note (`:538`) always carries a decimal point.
    expect(statesMaxDodDefect("required capacity is increased by 10.0%.")).toBe(
      false,
    );
  });

  it("is FALSE on an empty extraction — so RA-6 alone is not evidence", () => {
    // Same trap as B1's absence leg: RA-6 passes trivially over "". That is why
    // `[§8.A #3b]` asserts EBATT-440 RA-3 (a footer needle) on the same text
    // first, as the non-vacuity anchor.
    expect(statesMaxDodDefect("")).toBe(false);
  });
});
