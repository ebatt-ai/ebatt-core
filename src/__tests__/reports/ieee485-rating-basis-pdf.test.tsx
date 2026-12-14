/**
 * EBATT-724 Sprint 3 — the capacity-rating-basis block on the two PDF surfaces
 * (paid report + compliance certificate).
 *
 * Cases 1–4 pin the copy branch A3 selects for each result shape, on BOTH
 * documents. Case 5 is A7: the no-field render must equal the capture taken from
 * the UNMOUNTED tree (`fixtures/ieee485-rating-basis-pdf-before.json`) after
 * the two documented volatile date spans are normalised — never an unrelated
 * fixture refresh. EBATT-790 re-pinned that capture for exactly one cell: the
 * "Kt Basis" row now follows `sizingProvenance`, and the capture's record carries
 * none, so its honest value is "Not recorded" rather than the retired
 * "In-repo battery catalogue" claim. No other byte of the capture moved.
 * EBATT-793 (OD-3) re-pinned it once more for exactly one certificate substring:
 * "Worst-Case Kt (h)" became "Kt (h) of the largest term" (the `report` string
 * has no occurrence). No other byte of the a692a5dd0 capture moved.
 * Case 4b is EBATT-790's per-tier assertion on the same row.
 * Case 6 is R-S3-1: the certificate's atomic "Assumptions and Basis"
 * section must keep its page count AND its page index, because a `wrap={false}`
 * section taller than a page clamps to one page and draws its overflow off the
 * sheet while the text still extracts (pdf-render-harness.ts R-7).
 *
 * EBATT-993 Sprint 4 (owner-approved 2026-12-14) re-pinned the capture for
 * exactly one sentence: the shared `IEEE485_ACCURACY_NOTICE` NiCd clause, in
 * both `report` and `certificate`. The longer sentence reflowed the report's
 * "Load Descriptions:" label across the page 1/2 footer; every other byte of
 * both captures is unchanged.
 */
// @vitest-environment node
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import {
  RENDER_TIMEOUT_MS,
  renderPageCount,
  renderPageTexts,
  renderText,
} from "./pdf-render-harness";
import {
  BASIS_NO_VOLTAGE,
  BASIS_TABLE_ONLY,
  BASIS_TRUE,
  MIXED_EXTRAS,
  certDocument,
  certProps,
  normalizeVolatilePdfText,
  reportDocument,
  reportProps,
} from "./ieee485-rating-basis-pdf-fixture";
import type { KtBasisProvenance } from "@/lib/calculations/shared/sizing-provenance";

const HEADING = "Capacity rating basis";

const STATED_TABLE_ONLY =
  "Required capacity is stated at the 8-hour rate to 1.80 V per cell at 25 °C, " +
  "the basis this calculation used.";
const CAVEAT_TABLE_ONLY =
  "The capacity table used does not vary with end voltage; 1.80 V per cell is " +
  "the design end voltage, and the figure was not computed at it.";
const CAVEAT_MIXED =
  "1.80 V per cell is the design end voltage; the figure was not computed wholly " +
  "at it, because at least one period took its factor from a table that does not " +
  "vary with end voltage.";
const STATED_NO_VOLTAGE =
  "Required capacity is stated at the 8-hour rate at 25 °C, the basis this " +
  "calculation used.";
const CAVEAT_NO_VOLTAGE =
  "No end-of-discharge voltage was applied to this calculation, so the basis " +
  "states none.";

const A7_FIXTURE =
  "src/__tests__/reports/fixtures/ieee485-rating-basis-pdf-before.json";

interface A7Capture {
  capturedFrom: string;
  /** Why the capture last moved; recorded, never asserted (EBATT-793 amendment 2). */
  amendedFor?: string;
  report: string;
  certificate: string;
}

/**
 * EBATT-790 — the Calculation Record's "Kt Basis" row names the tier the sizing
 * used. `phrase` with flexible whitespace and an optional renderer hyphen-break
 * inside each word (react-pdf hyphenates long cells; `normalizePdfText` undoes
 * neither — `ieee485-pdf-chemistry-attribution.test.ts:56-71` is the precedent).
 */
function tolerant(phrase: string): RegExp {
  const escape = (c: string): string => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const words = phrase
    .trim()
    .split(/\s+/)
    .map((w) =>
      Array.from(w).map(escape).join("(?:-\\s*)?").replace(/'/g, "['’]"),
    );
  return new RegExp(words.join("\\s*"));
}

const KT_BASIS_BY_TIER: Readonly<Record<KtBasisProvenance, string>> = {
  "catalogue-table": "Generic per-chemistry table (source not recorded)",
  "envelope-estimate":
    "Conservative class envelope over the catalogue's measured series",
  "datasheet-measured": "This product's own measured datasheet curve",
};

describe("EBATT-724 — the capacity-rating-basis block on the paid PDF surfaces", () => {
  it(
    "case 1: A3 (i) table-only prints the stated sentence and the brief caveat on both surfaces",
    async () => {
      const report = await renderText(reportDocument(reportProps(BASIS_TABLE_ONLY)));
      const certificate = await renderText(certDocument(certProps(BASIS_TABLE_ONLY)));

      for (const [name, text] of [
        ["report", report],
        ["certificate", certificate],
      ] as const) {
        expect(text, `${name} is missing the heading`).toContain(HEADING);
        expect(text, `${name} is missing the stated sentence`).toContain(
          STATED_TABLE_ONLY,
        );
        expect(text, `${name} is missing the A3 (i) caveat`).toContain(
          CAVEAT_TABLE_ONLY,
        );
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 2: the true branch prints the stated sentence and neither caveat",
    async () => {
      const report = await renderText(reportDocument(reportProps(BASIS_TRUE)));
      const certificate = await renderText(certDocument(certProps(BASIS_TRUE)));

      for (const [name, text] of [
        ["report", report],
        ["certificate", certificate],
      ] as const) {
        expect(text, `${name} is missing the heading`).toContain(HEADING);
        expect(text, `${name} is missing the stated sentence`).toContain(
          STATED_TABLE_ONLY,
        );
        expect(text, `${name} printed the A3 (i) caveat`).not.toContain(
          CAVEAT_TABLE_ONLY,
        );
        expect(text, `${name} printed the A3 (ii) caveat`).not.toContain(
          CAVEAT_MIXED,
        );
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 3: A3 (ii) mixed (a governing period took the curve, flag false) prints the mixed sentence",
    async () => {
      const report = await renderText(
        reportDocument(reportProps(BASIS_TABLE_ONLY, MIXED_EXTRAS)),
      );
      const certificate = await renderText(
        certDocument(certProps(BASIS_TABLE_ONLY, MIXED_EXTRAS)),
      );

      for (const [name, text] of [
        ["report", report],
        ["certificate", certificate],
      ] as const) {
        expect(text, `${name} is missing the A3 (ii) caveat`).toContain(
          CAVEAT_MIXED,
        );
        expect(text, `${name} printed the A3 (i) caveat`).not.toContain(
          CAVEAT_TABLE_ONLY,
        );
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 4: the no-voltage branch states no end-of-discharge voltage on both surfaces",
    async () => {
      const report = await renderText(reportDocument(reportProps(BASIS_NO_VOLTAGE)));
      const certificate = await renderText(certDocument(certProps(BASIS_NO_VOLTAGE)));

      for (const [name, text] of [
        ["report", report],
        ["certificate", certificate],
      ] as const) {
        expect(text, `${name} is missing the heading`).toContain(HEADING);
        expect(text, `${name} is missing the no-voltage stated sentence`).toContain(
          STATED_NO_VOLTAGE,
        );
        expect(text, `${name} is missing the no-voltage caveat`).toContain(
          CAVEAT_NO_VOLTAGE,
        );
      }
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 4b (EBATT-790): the Kt Basis row names the tier the sizing used",
    async () => {
      const tiers = Object.keys(KT_BASIS_BY_TIER) as KtBasisProvenance[];
      expect(new Set(tiers.map((tier) => KT_BASIS_BY_TIER[tier])).size).toBe(3);

      for (const tier of tiers) {
        const text = await renderText(
          certDocument(certProps(undefined, { sizingProvenance: tier })),
        );
        expect(
          tolerant(`Kt Basis ${KT_BASIS_BY_TIER[tier]}`).test(text),
          `the ${tier} record does not state its tier: ${text.slice(0, 200)}`,
        ).toBe(true);
        // NON-VACUITY: one tier's statement must not satisfy another's.
        for (const other of tiers) {
          if (other === tier) continue;
          expect(
            tolerant(`Kt Basis ${KT_BASIS_BY_TIER[other]}`).test(text),
            `the ${tier} record also matches ${other}`,
          ).toBe(false);
        }
      }

      const absent = await renderText(certDocument(certProps()));
      expect(tolerant("Kt Basis Not recorded").test(absent)).toBe(true);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 5 (A7): the no-field render is byte-identical to the pre-mount capture",
    async () => {
      const capture = JSON.parse(readFileSync(A7_FIXTURE, "utf8")) as A7Capture;

      const report = normalizeVolatilePdfText(
        await renderText(reportDocument(reportProps())),
      );
      const certificate = normalizeVolatilePdfText(
        await renderText(certDocument(certProps())),
      );

      expect(report, `report drifted from the a692a5dd0 capture (${capture.capturedFrom})`).toBe(
        capture.report,
      );
      // EBATT-793 (OD-3): the capture is amended for one substring only — the
      // Sizing Results row label. The comparison stays `toBe` and still compares
      // exactly `report` and `certificate`; `amendedFor` is not asserted.
      expect(
        certificate,
        `certificate drifted from the a692a5dd0 capture (${capture.capturedFrom})`,
      ).toBe(capture.certificate);
      expect(report).not.toContain(HEADING);
      expect(certificate).not.toContain(HEADING);
    },
    RENDER_TIMEOUT_MS,
  );

  it(
    "case 6 (R-S3-1): a basis does not move the Assumptions page and is drawn on it",
    async () => {
      const withoutBasis = certDocument(certProps());
      const withBasis = certDocument(certProps(BASIS_TABLE_ONLY));

      // F53's baseline pin: the no-basis certificate is 2 pages.
      expect(await renderPageCount(withoutBasis)).toBe(2);

      const withoutPages = await renderPageTexts(withoutBasis);
      const withPages = await renderPageTexts(withBasis);
      const pageIndexOf = (pages: string[]): number =>
        pages.findIndex((page) => page.includes("Assumptions and Basis"));

      const withoutIndex = pageIndexOf(withoutPages);
      const withIndex = pageIndexOf(withPages);

      // The direct clamp detector (R-S3-1): an atomic `wrap={false}` section
      // taller than a page clamps to ONE page and draws the overflow OFF the
      // sheet while the text still extracts (pdf-render-harness.ts R-7). If
      // that happened, "Assumptions and Basis" would move to the clamp page and
      // the basis sentences would sit on a page whose visible area does not
      // contain them.
      expect(withoutIndex, "the no-basis certificate has no Assumptions page").toBeGreaterThanOrEqual(0);
      expect(
        withIndex,
        `the basis block moved "Assumptions and Basis" from page index ` +
          `${withoutIndex} to ${withIndex} — the atomic section no longer fits ` +
          "its page; apply FB-P (mount outside the ReportSection)",
      ).toBe(withoutIndex);
      expect(
        withPages[withIndex],
        `the basis sentences are not on the Assumptions page (index ${withIndex})`,
      ).toContain(HEADING);
      expect(withPages[withIndex]).toContain(STATED_TABLE_ONLY);
      expect(withPages[withIndex]).toContain(CAVEAT_TABLE_ONLY);

      // MEASURED DEVIATION (recorded in the handoff): with a basis this
      // fixture renders 3 pages, not the 2 the plan expected. Page 3 carries
      // only the second advisory bullet plus the fixed footer — the Method
      // section (wrappable) moved one bullet — so nothing is clamped or
      // off-page; the basis block is on page 2 inside the visible Assumptions
      // area (asserted above). FB-P was applied (the block is a sibling of the
      // atomic section). Pin the observed count so an unbounded growth past 3
      // still fails.
      expect(await renderPageCount(withBasis)).toBe(3);
    },
    RENDER_TIMEOUT_MS,
  );
});
