/**
 * EBATT-935 Sprint 2 — static-source guard over the eight production files that
 * moved their printed dates and file-name stamps to the shared report-date
 * helper (OD-52 c).
 *
 * Why a source guard and not only a render test: six of the eight sites (the
 * ZIP names, the two calculator file names, and the dates that only appear in
 * rendered PDFs) are not exercised by a cheap unit test. The guard fails if a
 * file stops importing the helper, loses the expected call, or regrows a
 * hand-rolled formatter. It deliberately permits plain
 * `new Date().toISOString()`: the design-package manifests and the H₂
 * `savedAt` keep ISO machine data, which is not a printed date.
 */
// @vitest-environment node
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = process.cwd();

/** Each Sprint 2 file and the helper name(s) it must call. */
const SITES: ReadonlyArray<{ path: string; helpers: readonly string[] }> = [
  {
    path: "src/components/tools/HydrogenVentingPDFReport.tsx",
    helpers: ["reportDateLabel", "reportDateTimeLabel", "reportFileStamp"],
  },
  { path: "src/components/tools/CosmicHydrogenVentingCalculator.tsx", helpers: ["reportFileStamp"] },
  { path: "src/lib/design-package/compiler.tsx", helpers: ["reportFileStamp"] },
  { path: "src/lib/design-package/compiler-filing.tsx", helpers: ["reportFileStamp"] },
  { path: "src/components/quotes/RFQRequestPDF.tsx", helpers: ["reportDateLabel"] },
  { path: "src/components/quotes/QuoteResponsePDF.tsx", helpers: ["reportDateLabel"] },
  { path: "src/components/quotes/PurchaseOrderPDF.tsx", helpers: ["reportDateLabel"] },
  { path: "src/components/hybrid/HybridSimulationReport.tsx", helpers: ["reportDateLabel"] },
];

/** The hand-rolled print formatters this sprint removed; none may return. */
const FORBIDDEN = [
  "toLocaleDateString(",
  "toISOString().slice(0, 10)",
  'toISOString().split("T")[0]',
] as const;

const readSource = (path: string): string => readFileSync(join(ROOT, path), "utf8");

describe("EBATT-935 Sprint 2 report-date sites", () => {
  for (const site of SITES) {
    describe(site.path, () => {
      it("imports the shared report-date helper", () => {
        expect(readSource(site.path)).toMatch(/from ["']@\/lib\/reports\/report-date["']/);
      });

      it(`calls ${site.helpers.join(" / ")}`, () => {
        const source = readSource(site.path);
        for (const helper of site.helpers) {
          expect(source).toContain(`${helper}(`);
        }
      });

      it("holds no hand-rolled date formatter", () => {
        const source = readSource(site.path);
        for (const token of FORBIDDEN) {
          expect(source).not.toContain(token);
        }
      });
    });
  }
});
