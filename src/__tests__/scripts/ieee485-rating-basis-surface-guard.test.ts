/**
 * EBATT-724 Sprint 3 — the capacity-rating-basis block's REACH and
 * SINGLE-SOURCE guard.
 *
 * WHAT THIS FENCES. (1) Reach: the basis copy stays wired into all four
 * customer-facing surfaces — both calculators and both PDF documents. (2)
 * Single source: the heading, the sentence builder and the sentence vocabulary
 * live in `src/lib/calculations/shared/capacity-rating-basis.ts` and nowhere
 * else under production `src/`, so a surface cannot quietly retype a sentence.
 *
 * Modelled on `ieee485-sizing-provenance-surface-guard.test.ts` (F56): a fixed
 * consumer list, a `src/lib` walk for single-declaration, and a positive
 * control built by CONCATENATION so this guard's own source is not a copy
 * carrier.
 *
 * The negative scan walks `src/` EXCLUDING `src/__tests__/`: the Sprint 2 copy
 * test and the Sprint 2 line render test legitimately quote the sentence, and
 * this sprint's own PDF test does too.
 */
import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, sep } from "node:path";

const REPO_ROOT = process.cwd();

const read = (rel: string): string => readFileSync(join(REPO_ROOT, rel), "utf8");

const MODULE = "src/lib/calculations/shared/capacity-rating-basis.ts";

/** The sentence fragment no production file other than the module may carry. */
const BASIS_COPY_FRAGMENT = "the basis this " + "calculation used";

const WEB_CONSUMERS = [
  "src/components/tools/CosmicIEEE485SizingCalculator.tsx",
  "src/components/tools/LegacyIEEE485SizingCalculator.tsx",
];
const PDF_CONSUMERS = [
  "src/components/tools/IEEE485PDFReport.tsx",
  "src/components/tools/IEEE485ComplianceCert.tsx",
];

/** Recursively collect `.ts`/`.tsx` file paths (repo-relative) under `dir`. */
function walkSourceFiles(dir: string, found: string[] = []): string[] {
  for (const entry of readdirSync(join(REPO_ROOT, dir))) {
    const relPath = `${dir}/${entry}`;
    const full = join(REPO_ROOT, relPath);
    if (statSync(full).isDirectory()) {
      walkSourceFiles(relPath, found);
    } else if (/\.(ts|tsx)$/.test(entry)) {
      found.push(relPath.split(sep).join("/"));
    }
  }
  return found;
}

describe("EBATT-724 — the capacity-rating-basis block's reach", () => {
  it.each(WEB_CONSUMERS)(
    "case 1a: %s mounts IEEE485RatingBasisLine",
    (file) => {
      expect(
        read(file).includes("IEEE485RatingBasisLine"),
        `${file} does not reference IEEE485RatingBasisLine — has the rating-basis block been dropped from this calculator?`,
      ).toBe(true);
    },
  );

  it.each(PDF_CONSUMERS)(
    "case 1b: %s mounts IEEE485RatingBasisPdf",
    (file) => {
      expect(
        read(file).includes("IEEE485RatingBasisPdf"),
        `${file} does not reference IEEE485RatingBasisPdf — has the rating-basis block been dropped from this document?`,
      ).toBe(true);
    },
  );

  it("case 2: the heading and the sentence builder are each declared exactly once, under src/lib", () => {
    const files = walkSourceFiles("src/lib");
    const headingDeclarations = files.filter((f) =>
      /\bexport const CAPACITY_RATING_BASIS_HEADING\b/.test(read(f)),
    );
    expect(headingDeclarations).toEqual([MODULE]);

    const builderDeclarations = files.filter((f) =>
      /\bexport function describeCapacityRatingBasis\b/.test(read(f)),
    );
    expect(builderDeclarations).toEqual([MODULE]);
  });

  it("case 3: no production surface retypes the basis copy", () => {
    // Positive control FIRST — the anti-vacuity half. If a future copy edit
    // breaks the fragment, this fails loudly instead of the negative half
    // below silently passing forever.
    expect(
      read(MODULE).includes(BASIS_COPY_FRAGMENT),
      `${MODULE} no longer contains the fragment "${BASIS_COPY_FRAGMENT}" — update this guard's fragment before trusting the negative check below`,
    ).toBe(true);

    // Then the negative half: only the module carries it anywhere under `src/`
    // outside the test tree.
    const productionFiles = walkSourceFiles("src").filter(
      (f) => f !== MODULE && !f.startsWith("src/__tests__/"),
    );
    const carriers = productionFiles.filter((f) =>
      read(f).includes(BASIS_COPY_FRAGMENT),
    );
    expect(
      carriers,
      "these production files retype the capacity-rating-basis copy instead of reading it from the shared module",
    ).toEqual([]);
  });

  it("case 4: the src/lib walk is non-vacuous", () => {
    expect(walkSourceFiles("src/lib").length).toBeGreaterThan(50);
  });
});
