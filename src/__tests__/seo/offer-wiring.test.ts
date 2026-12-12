/**
 * EBATT-796 Sprint 1, case 8: both home pages take the structured-data object from the shared
 * module, and neither carries the retired offer sentence. Source-level assertions, read from the
 * working tree; the rendered side of the same wiring is case 9.
 *
 * Sprint 2, cases 10-12: the two calculator pages take the offer sentence from the same module too,
 * no tracked non-test source file still carries the retired literal, and each page keeps a free
 * offer price. Source-level on purpose: the rendered side is the §8.A probe, not a jsdom render of
 * a force-dynamic page.
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const read = (path: string): string => readFileSync(join(process.cwd(), path), "utf8");

const LEGACY = "src/app/LegacyHomePage.tsx";
const COSMIC = "src/app/CosmicHomePage.tsx";
const IEEE = "src/app/tools/ieee-485-battery-sizing/page.tsx";
const H2 = "src/app/tools/hydrogen-venting-calculator/page.tsx";
const CALC_PAGES = [IEEE, H2] as const;
const RETIRED = "then credit packs";

describe("home-page structured-data wiring (case 8)", () => {
  it("should import the object from the shared module and no longer declare it (case 8)", () => {
    const source = read(LEGACY);
    expect(source).toContain('import { homepageJsonLd } from "@/lib/seo/calculator-offer";');
    expect(source).not.toContain("export const homepageJsonLd");
    expect(source).not.toContain(RETIRED);
  });

  it("should import the object from the shared module, not the legacy page (case 8)", () => {
    const source = read(COSMIC);
    expect(source).toContain('import { homepageJsonLd } from "@/lib/seo/calculator-offer";');
    expect(source).not.toContain('from "./LegacyHomePage"');
    expect(source).not.toContain(RETIRED);
  });
});

describe("calculator structured-data wiring (cases 10-12)", () => {
  it.each(CALC_PAGES)(
    "should take the offer sentence from the shared module (case 10, %s)",
    (path) => {
      const source = read(path);
      expect(source).toContain(
        'import { calculatorOfferDescription } from "@/lib/seo/calculator-offer";',
      );
      expect(source).toContain("description: calculatorOfferDescription(),");
      expect(source).not.toContain('description: "3 free calculations');
    },
  );

  it("should leave no non-test source file carrying the retired literal (case 11)", () => {
    const tracked = execFileSync("git", ["ls-files", "--", "src"], {
      cwd: process.cwd(),
      encoding: "utf8",
    })
      .split("\n")
      .filter(Boolean)
      .filter((path) => !path.startsWith("src/__tests__/"));
    // Non-vacuity first: an empty or over-filtered list would make the scan below pass for free.
    expect(tracked).toContain(IEEE);
    expect(tracked).toContain("src/lib/seo/calculator-offer.ts");
    expect(tracked.filter((path) => read(path).includes(RETIRED))).toEqual([]);
  });

  it.each(CALC_PAGES)(
    "should keep a free offer price and no hard-coded sentence (case 12, %s)",
    (path) => {
      const source = read(path);
      expect(source).toContain('price: "0",');
      expect(source).not.toContain('description: "3 free calculations');
    },
  );
});
