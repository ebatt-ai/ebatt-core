/**
 * EBATT-428 Sprint 3 (SPEC §8.A-R, Branch B) — read the text of a downloaded
 * PDF, and the two pure predicates that carry the actual B1 assertion.
 *
 * WHY THIS FILE EXISTS. `IEEE485ComplianceCert` is a `@react-pdf/renderer`
 * `<Document>`; its `<Text>` nodes never enter the DOM, so no `page.locator`
 * can reach the string a paying customer reads. `ebatt-413` and `ebatt-422`
 * both hit that wall and recorded it as a STATED gap for the whole IEEE 485 PDF
 * surface. SPEC §8.A-R rules Branch B: add `unpdf` (MIT, zero dependencies, no
 * install scripts) as a devDependency and parse the downloaded bytes.
 *
 * TWO RESPONSIBILITIES, DELIBERATELY SPLIT:
 *
 *   1. `extractPdfText` — Playwright-only, browser-only. Needs a real download.
 *   2. `ENERGY_KWH_PATTERN` / `ENERGY_WH_DEFECT_PATTERN` + `statesEnergyInKwh`
 *      / `statesEnergyInWh` — pure functions of a string, so the assertion
 *      LOGIC is executable under vitest with no browser and no preview build
 *      (`src/__tests__/reports/pdf-text-predicates.test.ts`, which runs on the
 *      BLOCKING `unit-tests.yml` job — this file's own runtime leg does not).
 *
 * The `@playwright/test` import is `import type`, so it erases at compile time
 * and vitest can import the predicates without Playwright's runner complaining
 * (the `ieee485-compute.ts` house pattern). `unpdf` is imported DYNAMICALLY
 * inside `extractPdfText` for the same reason: a unit test that only exercises
 * the predicates must not pay for, or be broken by, loading pdf.js.
 *
 * ─── OBSERVED EXTRACTION SHAPE (measured, not assumed) ──────────────────────
 *
 * The real `ReportTable` + the real `buildSizingResultsRows`, rendered with
 * `renderToBuffer` and read back with `unpdf@1.8.1`, produce:
 *
 *   "PARAMETER VALUE\nRequired Cell Capacity 180.5 Ah\n…\nEnergy Capacity 5.7 kWh\n…"
 *
 * i.e. each table row arrives as one item, cells space-joined, rows separated
 * by `\n`. `normalizePdfText` collapses that to a single line so the SPEC's
 * `[\s\S]{0,40}` window behaves the same way whatever pdf.js decides to do with
 * item boundaries on a future build. The same probe against the PRE-FIX row
 * expression (`toFixed(0)} Wh`) yields "Energy Capacity 6 Wh", on which
 * `statesEnergyInKwh` is FALSE and `statesEnergyInWh` is TRUE — both B1 legs
 * red. That is what makes B1 falsifiable rather than decorative.
 *
 * ─── DO NOT BEND THE PATTERNS ───────────────────────────────────────────────
 *
 * Both regexes are quoted VERBATIM from SPEC §8.A B1. If a future extraction
 * shape stops matching, widen `normalizePdfText` — never widen
 * `ENERGY_KWH_PATTERN` and never narrow `ENERGY_WH_DEFECT_PATTERN`. A pattern
 * bent to fit is the "reads as coverage while proving nothing" failure SPEC
 * §8.A-R and `.claude/rules/quality-gates.md` exist to prevent.
 */
import type { Download } from "@playwright/test"; // type-only ⇒ erased; safe under vitest (node)

/**
 * The FIXED build: energy stated in kilowatt-hours at the engine's own 1 dp
 * (`engine-ieee485.ts:368` emits `Math.round(x * 10) / 10`, so a decimal point
 * is always present). Used POSITIVELY — widening it would WEAKEN B1.
 *
 * Verbatim from SPEC §8.A B1.
 */
export const ENERGY_KWH_PATTERN = /Energy Capacity[\s\S]{0,40}\d+\.\d+ kWh/;

/**
 * The #746 defect: an integer watt-hour figure on the same row. Used as an
 * ABSENCE assertion, so narrowing it would WEAKEN B1. `\b` after `Wh` keeps it
 * from matching a longer unit token; the space before `Wh` is what stops it
 * matching the correct `5.7 kWh` (there the preceding character is `k`).
 *
 * Verbatim from SPEC §8.A B1.
 */
export const ENERGY_WH_DEFECT_PATTERN = /Energy Capacity[\s\S]{0,40}\d+ Wh\b/;

/**
 * Collapse every whitespace run to a single space.
 *
 * pdf.js reports text ITEMS, not lines, and where it places the boundaries is
 * a property of the font/layout run, not of the markup. Normalising first means
 * the SPEC's 40-character window measures document content rather than
 * incidental line breaks. THIS is the knob to turn if a future build stops
 * matching — not the patterns.
 */
export function normalizePdfText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
}

/** Does this document state energy capacity in kWh, as the engine returns it? */
export function statesEnergyInKwh(text: string): boolean {
  return ENERGY_KWH_PATTERN.test(normalizePdfText(text));
}

/** Does this document still carry the #746 watt-hour label? */
export function statesEnergyInWh(text: string): boolean {
  return ENERGY_WH_DEFECT_PATTERN.test(normalizePdfText(text));
}

/**
 * EBATT-436 §8.A RA-5/RA-6 — the retired IEEE 485 provenance claims and the
 * clause that replaces them, as PURE predicates over extracted PDF text.
 *
 * Short distinctive fragments, not sentences: SPEC §5 Sprint 1's normalisation
 * guidance rejects `[^A-Za-z0-9]` stripping as lossy and unnecessary, and short
 * needles sidestep line-break hyphenation entirely.
 *
 * `6.4.3` carries NO section sign on purpose. SPEC §5 Sprint 3: `§` is proven to
 * survive renderToBuffer + unpdf in NODE, but the browser render path is a
 * different one and has not been measured. `6.4.3` holds under either outcome.
 * If the browser leg is ever observed carrying `§6.4.3`, tighten this and say so
 * in the handoff — do not loosen the vitest guard to match.
 */
export const IEEE485_RETIRED_CLAIM_NEEDLES = [
  "Annex A", // does not exist for any chemistry (constants-public.ts:281-282)
  "Section 5.2", // superseded by §6.3.3 (constants-public.ts:301-302)
  "Section 5.3", // superseded by §6.3.2 (constants-public.ts:304-305)
] as const;

export const IEEE485_KT_CLAUSE_NEEDLE = "6.4.3";

/**
 * The first retired claim this text still carries, or null if it carries none.
 *
 * Normalises first, which makes the ABSENCE check strictly stronger: pdf.js can
 * split `Annex` / `A` across text items, and collapsing whitespace rejoins them,
 * so a claim that survived a naive `toContain` is still caught here.
 */
export function findRetiredIeee485Claim(text: string): string | null {
  const normalized = normalizePdfText(text);
  return (
    IEEE485_RETIRED_CLAIM_NEEDLES.find((n) => normalized.includes(n)) ?? null
  );
}

/** Does this text cite Kt's real clause (§6.4.3)? */
export function statesKtClause(text: string): boolean {
  return normalizePdfText(text).includes(IEEE485_KT_CLAUSE_NEEDLE);
}

/**
 * EBATT-464 §8.A RA-C — the aging factor's OWN clause.
 *
 * No section sign, for the reason recorded at IEEE485_RETIRED_CLAIM_NEEDLES
 * above: `§` is proven to survive renderToBuffer + unpdf in NODE but the browser
 * render path has not been measured, and the bare-number form holds under either
 * outcome. Same convention as IEEE485_KT_CLAUSE_NEEDLE. Do not add the `§`.
 */
export const IEEE485_AGING_CLAUSE_NEEDLE = "6.3.4";

/**
 * The needle as a LITERAL. `statesKtClause` matches its needle with
 * `String.includes`, i.e. literally; interpolating "6.3.4" raw into a RegExp
 * would instead let the dots match any character, so this keeps the two sibling
 * predicates saying the same thing about their needles (plan R7).
 */
const AGING_CLAUSE_NEEDLE_LITERAL = IEEE485_AGING_CLAUSE_NEEDLE.replace(
  /\./g,
  "\\.",
);

/**
 * `Aging factor` followed, within one sentence, by 6.3.4.
 *
 * The rendered gap is `" per IEEE Std 485-2020 §"` — 24 characters, no `.` —
 * so the 60-character `[^.]` window has ample slack. Do NOT widen it: `[^.]`
 * is what stops the predicate straddling two sentences and reporting a clause
 * that belongs to a different factor.
 */
const AGING_CLAUSE_PATTERN = new RegExp(
  `Aging factor[^.]{0,60}${AGING_CLAUSE_NEEDLE_LITERAL}`,
);

/**
 * The recombined bullet EBATT-464 removed: one clause given for two factors,
 * which is how the aging factor came to cite §6.3.3. Held here as an ABSENCE
 * half of the predicate so that a "tidy-up" merging the bullets back cannot
 * satisfy `statesAgingClause` on a reworded sentence.
 */
const RECOMBINED_BULLET_PATTERN = /Design margin and aging factor/i;

/**
 * Does this text state the aging factor with its OWN clause (§6.3.4), and never
 * pair it with the design-margin clause?
 *
 * Normalises first, for the reason `findRetiredIeee485Claim` does: pdf.js
 * reports text ITEMS, so a rendered line can arrive split and must be judged as
 * one line. This is the runtime twin of the vitest assertions at
 * src/__tests__/reports/ieee485-pdf-claim-content.test.ts:148-167 — that file,
 * not this predicate, is the BLOCKING guard on the rendered text (it runs in
 * `unit-tests`, a required context; the browser leg that calls this is not).
 */
export function statesAgingClause(text: string): boolean {
  const normalized = normalizePdfText(text);
  return (
    AGING_CLAUSE_PATTERN.test(normalized) &&
    !RECOMBINED_BULLET_PATTERN.test(normalized)
  );
}

/**
 * Drain a Playwright `Download` into memory.
 *
 * `createReadStream()` rather than `download.path()` on purpose: reading the
 * stream needs no `fs` import, keeping every Node-builtin out of a file that
 * sits next to Worker-bound source (`.claude/rules/project-stack.md`).
 */
async function readDownloadBytes(download: Download): Promise<Uint8Array> {
  const stream = await download.createReadStream();
  const chunks: Buffer[] = [];
  for await (const chunk of stream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return new Uint8Array(Buffer.concat(chunks));
}

/**
 * Extract the full text of a downloaded PDF as one string.
 *
 * Throws with a message naming the extractor (not the document) when the bytes
 * yield nothing — an empty extraction must never be mistaken for a clean
 * document, because every absence assertion passes trivially over "".
 */
export async function extractPdfText(download: Download): Promise<string> {
  const bytes = await readDownloadBytes(download);
  if (bytes.byteLength === 0) {
    throw new Error(
      `EBATT-428 B1: the download "${download.suggestedFilename()}" contained ` +
        "0 bytes, so no text could be extracted. This is a download/render " +
        "failure, not evidence about the rendered unit.",
    );
  }

  // Dynamic so that importing the predicates above under vitest does not load
  // pdf.js. `mergePages: true` returns one string across all pages.
  const { extractText } = await import("unpdf");
  const { text } = await extractText(bytes, { mergePages: true });
  return text;
}

/**
 * EBATT-440 §8.A RA-4 — per-PAGE text, the thing `extractPdfText` destroys.
 *
 * `extractPdfText` uses `mergePages: true`, which concatenates every page into
 * one string. Header REPETITION is a per-page property: a merged string can tell
 * you `Start (min)` occurs three times but not whether it occurs on the three
 * pages that carry rows, or three times on page 1. This is the runtime twin of
 * `pdf-render-harness.ts` `renderPageTexts`, and it exists for the same reason
 * that file gives.
 *
 * `mergePages: false` returning `string[]` is MEASURED, not assumed:
 * `unpdf@1.8.1`'s `dist/index.d.mts:129-134` declares that overload as
 * `Promise<{ totalPages: number; text: string[] }>`.
 *
 * Throws the same 0-byte error `extractPdfText` throws, for the same reason: an
 * empty extraction must never be mistaken for a clean document.
 */
export async function extractPdfPageTexts(
  download: Download,
): Promise<string[]> {
  const bytes = await readDownloadBytes(download);
  if (bytes.byteLength === 0) {
    throw new Error(
      `EBATT-440 RA-4: the download "${download.suggestedFilename()}" contained ` +
        "0 bytes, so no per-page text could be extracted. This is a " +
        "download/render failure, not evidence about the rendered unit.",
    );
  }

  const { extractText } = await import("unpdf");
  const { text } = await extractText(bytes, { mergePages: false });
  return text;
}

/**
 * Column-header needles unique to each table's header row.
 *
 * `Start (min)` belongs to the Load Details header (`IEEE485PDFReport.tsx:457-462`)
 * and `Section term (Ah)` to the Duty Cycle Worksheet header (`:705-712`). Each is
 * chosen because it appears in ONE header row and in no data cell, so counting
 * it counts header rows rather than content.
 *
 * EBATT-437 Sprint 4 renamed the duty-cycle column from `Contrib (Ah)` to
 * `Section term (Ah)`. A stale needle here does not redden anything — the only
 * consumer observes rather than asserts — so it would instead print
 * `0 of N page(s)` into the RA-4 runtime log, which reads as "the worksheet
 * header is missing from the paid PDF". Keep this in step with the component.
 */
export const LOAD_HEADER_NEEDLE = "Start (min)";
export const DUTY_HEADER_NEEDLE = "Section term (Ah)";

/**
 * Per-page `{ hasRows, hasHeader }` — the two-armed oracle SPEC §5 Sprint 1
 * defines for `fixed` table headers.
 *
 * BOTH arms matter and neither implies the other:
 *   - `hasRows && !hasHeader` is the DEFECT (a continuation page of data with no
 *     column headers above it — the thing Sprint 1's `fixed` prop fixes).
 *   - `!hasRows && hasHeader` is the LEAK (a header stranded on a page carrying
 *     no rows — the "wrong `fixed`" shape SPEC §5 Sprint 1 case 3 names).
 * Asserting only the first would pass a report that stamped the header onto
 * every page including the cover.
 *
 * Each page is `normalizePdfText`-ed first for the reason `findRetiredIeee485Claim`
 * gives above: pdf.js reports text ITEMS, so `Start` and `(min)` can arrive in
 * different runs and a naive `includes` would miss a header that is present.
 * Normalising makes the presence check strictly stronger, and therefore makes
 * the `hasRows && !hasHeader` failure arm strictly harder to trigger spuriously.
 *
 * ─── ROW MARKERS MATCH AS WHOLE SPACE-DELIMITED TOKENS ──────────────────────
 *
 * `hasRows` pads both page and marker with spaces rather than doing a bare
 * `includes`. The reason is the house marker idiom: the only per-row field a
 * caller can pin to an exact rendered string is usually a NUMERIC cell
 * (`ieee485-pdf-report-fixture.ts:60-78` picks `cumulativeCellSize` for exactly
 * this and reasons at length about collisions). A bare substring test makes
 * every numeric marker a prefix/suffix hazard: marker "100.13" is contained in
 * "21100.13" and in "100.134", so an unrelated computed figure on a duty-cycle
 * page would mark that page as carrying LOAD rows and the caller would report a
 * header-repetition defect that does not exist.
 *
 * Token matching also fails in the SAFE direction. If a future pdf.js build
 * glues cells together without whitespace, markers stop matching, `hasRows`
 * goes false everywhere, and the caller's non-vacuity gate fires with "no page
 * carried a marker" — an honest extractor complaint. A substring match would
 * instead keep matching some pages and misattribute the result to the renderer.
 *
 * Returns one entry per input page, in page order. An EMPTY input yields an
 * EMPTY array — callers must assert non-vacuity themselves, because "every page
 * with rows has a header" is trivially true of no pages at all.
 */
export function headerRepetitionArms(
  pages: string[],
  needle: string,
  rowMarkers: string[],
): Array<{ hasRows: boolean; hasHeader: boolean }> {
  const normalizedNeedle = normalizePdfText(needle);
  const normalizedMarkers = rowMarkers
    .map((m) => normalizePdfText(m))
    .filter((m) => m.length > 0);
  return pages.map((page) => {
    const normalized = normalizePdfText(page);
    // Padding both sides lets a marker at the very start or end of a page match
    // the same way as one in the middle.
    const padded = ` ${normalized} `;
    return {
      hasRows: normalizedMarkers.some((m) => padded.includes(` ${m} `)),
      hasHeader: normalized.includes(normalizedNeedle),
    };
  });
}

/**
 * The §8.A RA-6 defect signature: a maxDOD carried as a PERCENTAGE (`80`) into
 * a renderer that multiplies by 100 again (`(maxDOD * 100).toFixed(0)` —
 * `IEEE485PDFReport.tsx:359`), printing `8000%`.
 *
 * `\d{4,}` and NOT the plan's proposed `\d{3,}`: the report legitimately renders
 * a three-digit percentage. `IEEE485PDFReport.tsx:623` prints
 * `K_dm = {(totalMargin * 100).toFixed(0)}%`, and `ieee485-maxdod-convention.test.ts:113-115`
 * records that same fixture rendering `138%`. A `\d{3,}` pattern would call that
 * legitimate design margin a defect on every run. `\d{4,}` still catches every
 * value the defect can produce, because the convention values are 0.7/0.8/0.85/0.9
 * (`constants-public.ts:168-171`) and the mistake maps them to 7000/8000/8500/9000 —
 * all four digits. It cannot collide with `K_dm` unless the total margin exceeds
 * 10× (a 1000% margin), and it cannot collide with the `toFixed(1)` Kt note
 * (`:538`), which always places a decimal point before the `%`.
 *
 * Used as an ABSENCE assertion, so NARROWING it further would weaken RA-6.
 */
export const MAXDOD_PERCENT_DEFECT_PATTERN = /\b\d{4,}%/;

/** Does this text still carry the percentage-convention maxDOD signature? */
export function statesMaxDodDefect(text: string): boolean {
  return MAXDOD_PERCENT_DEFECT_PATTERN.test(normalizePdfText(text));
}
