/**
 * EBATT-458 (P10) Sprint 1 — unit suite for the new registry module.
 *
 * NOT `src/__tests__/scripts/ieee485-reference-only-parameters-guard.test.ts`
 * (EBATT-457/P09, 211 lines, static guard fencing "Adjusted Peukert" outside
 * a two-file allowlist) — near-identical basename, different directory,
 * different job. This file tests the module itself; it does not edit or
 * re-guard that file.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

import {
  CHECKED_NOT_SIZED_NOTE,
  DISPLAYED_PARAMETERS,
  REFERENCE_ONLY_NOTE,
  REFERENCE_ONLY_TAG,
  UNCLASSIFIED_FIELDS,
  disclosureFor,
} from "@/lib/calculations/shared/reference-only-parameters";

const REPO_ROOT = process.cwd();
const MODULE_PATH = "src/lib/calculations/shared/reference-only-parameters.ts";

describe("reference-only-parameters", () => {
  it("non-vacuity: has at least one not-read and one checked-not-sized row", () => {
    expect(DISPLAYED_PARAMETERS.some((p) => p.status === "not-read")).toBe(true);
    expect(DISPLAYED_PARAMETERS.some((p) => p.status === "checked-not-sized")).toBe(true);
  });

  it("disclosureFor returns the tier's sentence", () => {
    expect(disclosureFor("battery-specs.peukertN")).toBe(REFERENCE_ONLY_NOTE);
    expect(disclosureFor("battery-specs.maxDOD")).toBe(CHECKED_NOT_SIZED_NOTE);
  });

  it("disclosureFor throws on an unknown key or a read row", () => {
    expect(() => disclosureFor("nope")).toThrow(/nope/);
    expect(() => disclosureFor("battery-specs.agingFactor")).toThrow(/read/);
  });

  it("every DISPLAYED_PARAMETERS key is unique", () => {
    const keys = DISPLAYED_PARAMETERS.map((p) => p.key);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("every non-read row has a non-empty surfaces array and basis", () => {
    for (const p of DISPLAYED_PARAMETERS.filter((p) => p.status !== "read")) {
      expect(p.surfaces.length).toBeGreaterThan(0);
      expect(p.basis.length).toBeGreaterThan(0);
    }
  });

  it("the PDF holds no retyped copy and reaches the sentence by symbol", () => {
    // WAS: a byte-identity check between the constant and a duplicated literal
    // in IEEE485PDFReport.tsx. EBATT-458 Sprint 4 removed that duplicate and
    // the PDF now imports the constant, so byte-identity became tautological.
    // Replaced — not dropped — by the property that made it worth asserting:
    // the PDF holds no retyped copy and renders the single-sourced constant by
    // symbol. Byte-identity against the shipped EBATT-413 copy was verified at
    // promotion time (Sprint 1, commit adaf215b); the constant's own wording is
    // pinned below, not here.
    const pdfSource = readFileSync(
      join(REPO_ROOT, "src/components/tools/IEEE485PDFReport.tsx"),
      "utf-8",
    );
    const moduleSource = readFileSync(join(REPO_ROOT, MODULE_PATH), "utf-8");
    // Non-vacuity: the module really does define the constant we are tracking.
    expect(moduleSource).toMatch(/export const REFERENCE_ONLY_NOTE\b/);
    // The PDF renders it, by symbol, and holds no retyped copy.
    expect(pdfSource).toContain("{REFERENCE_ONLY_NOTE}");
    expect(pdfSource).not.toContain(REFERENCE_ONLY_NOTE);
  });

  it("the disclosure sentences carry their pinned customer-facing wording", () => {
    // Sprint 4 single-sourced both sentences (PDF now reaches them by symbol,
    // see the case above), which removed the last byte-content pin on what the
    // sentences actually SAY. Restore that pin here, at the constant's only
    // definition site, so a wording change — including an inversion — cannot
    // ship silently while every other assertion in this suite (symbol-reference
    // checks) stays green.
    expect(REFERENCE_ONLY_NOTE).toBe(
      "Reference value only — it is not applied in this calculation.",
    );
    expect(CHECKED_NOT_SIZED_NOTE).toBe(
      "Reference value — the sized result is checked against it, never sized from it.",
    );
    // Cross-tier guard: the two disclosure tiers must not bleed into each other.
    expect(CHECKED_NOT_SIZED_NOTE).not.toContain("not applied");
    expect(REFERENCE_ONLY_NOTE).not.toContain("checked against");
  });

  it("the module imports nothing from calculations/server", () => {
    const source = readFileSync(join(REPO_ROOT, MODULE_PATH), "utf-8");
    expect(source).not.toMatch(/from\s+["'][^"']*\/server\//);
    expect(source).not.toContain("server-only");
  });

  it("ledger is disjoint from the registry and every reason is non-empty", () => {
    const registryKeys = new Set(DISPLAYED_PARAMETERS.map((p) => p.key));
    for (const f of UNCLASSIFIED_FIELDS) {
      expect(registryKeys.has(f.key)).toBe(false);
      expect(f.reason.length).toBeGreaterThan(0);
    }
  });

  it("efficiency is printed, never read: not-read, PDF and Record surfaces, symbol basis", () => {
    const row = DISPLAYED_PARAMETERS.find((p) => p.key === "battery-specs.efficiency");
    expect(row).toBeDefined();
    expect(row!.status).toBe("not-read");
    expect(row!.sourceExpression).toBe("effectiveEfficiency");
    expect(row!.surfaces).toContain("src/components/tools/IEEE485PDFReport.tsx");
    expect(row!.surfaces).toContain("src/components/tools/IEEE485ComplianceCert.tsx");
    expect(row!.basis).toContain("effectiveEfficiency");
    expect(row!.basis).not.toMatch(/:\d+/);
  });

  it("temperature margin is a not-read engine-output row with a symbol basis", () => {
    const row = DISPLAYED_PARAMETERS.find((p) => p.key === "engine.temperatureMargin");
    expect(row).toBeDefined();
    expect(row!.status).toBe("not-read");
    expect(row!.sourceExpression).toBe("tempMarginAdjustment");
    expect(row!.basis).toContain("tempMarginAdjustment");
    expect(row!.basis).not.toMatch(/:\d+/);
    expect(disclosureFor("engine.temperatureMargin")).toBe(REFERENCE_ONLY_NOTE);
  });

  it("the compact tag is the pinned lower-case form", () => {
    expect(REFERENCE_ONLY_TAG).toBe("reference only");
  });
});

describe("EBATT-458 Sprint 2 — D7 retired", () => {
  const COSMIC_PATH = "src/components/tools/CosmicIEEE485SizingCalculator.tsx";
  const LEGACY_PATH = "src/components/tools/LegacyIEEE485SizingCalculator.tsx";
  const TILES_PATH = "src/components/tools/IEEE485ResultTiles.tsx";
  const cosmicSource = readFileSync(join(REPO_ROOT, COSMIC_PATH), "utf-8");
  const legacySource = readFileSync(join(REPO_ROOT, LEGACY_PATH), "utf-8");
  const tilesSource = readFileSync(join(REPO_ROOT, TILES_PATH), "utf-8");

  it("non-vacuity: the calculators and the extracted tiles are non-empty and the D7 card still exists", () => {
    // EBATT-930 Sprint 1 moved the Peukert card out of Cosmic into
    // IEEE485ResultTiles.tsx; the card is not duplicated there.
    expect(cosmicSource.length).toBeGreaterThan(0);
    expect(legacySource.length).toBeGreaterThan(0);
    expect(tilesSource.length).toBeGreaterThan(0);
    expect(tilesSource).toContain("adjustedPeukertN.toFixed");
    expect(legacySource).toContain("adjustedPeukertN.toFixed");
  });

  it("Cosmic no longer carries the false 'Adjusted Peukert N' claim and the extracted tiles import the shared note by symbol", () => {
    expect(cosmicSource).not.toContain("Adjusted Peukert N");
    expect(cosmicSource).not.toContain("Temperature-adjusted Peukert exponent");
    expect(cosmicSource).not.toContain("Peukert Number (n)");
    expect(tilesSource).toContain("Peukert Number (n)");
    expect(tilesSource).toContain("{REFERENCE_ONLY_NOTE}");
    // The reference-values paragraph still renders the note by symbol in Cosmic.
    expect(cosmicSource).toContain("{REFERENCE_ONLY_NOTE}");
  });

  it("Legacy no longer carries the false 'Adjusted Peukert N' D7 card and imports the shared note by symbol", () => {
    // Asserted against the precise JSX-attribute form `label="Adjusted Peukert N"`,
    // NOT the bare substring "Adjusted Peukert" — Legacy's "Peukert Effect
    // Compensation" formula panel (:1907-1917, out of scope for this spec, see
    // SPEC.md §5 Sprint 2 finding) legitimately retains that bare substring.
    // Tightening this to a bare-substring check will turn it red for the wrong
    // reason.
    expect(legacySource).not.toContain('label="Adjusted Peukert N"');
    expect(legacySource).not.toContain("Temperature-adjusted Peukert exponent");
    expect(legacySource).toContain('label="Peukert Number (n)"');
    expect(legacySource).toContain("note={REFERENCE_ONLY_NOTE}");
  });

  it("both calculators carry the identical corrected label", () => {
    // Extracts each file's OWN label text via a capture group -- unlike a
    // constant-pattern match() with no group, this compares two independent
    // literals, so a future rename of one file without the other turns this red.
    const legacyMatch = legacySource.match(/label="([^"]*Peukert[^"]*)"/);
    if (!legacyMatch) {
      throw new Error("Legacy: no label attribute containing 'Peukert' found");
    }
    // EBATT-930 Sprint 1: the card moved to IEEE485ResultTiles.tsx, which reads
    // `details.temperatureFactors.adjustedPeukertN`.
    const tilesMatch = tilesSource.match(
      /uppercase tracking-wider">\s*([^<]+?)\s*<\/p>\s*<p[^>]*>\s*\{details\.temperatureFactors\.adjustedPeukertN\.toFixed\(4\)\}/,
    );
    if (!tilesMatch) {
      throw new Error("IEEE485ResultTiles: label text node preceding the Peukert N value not found");
    }
    const legacyLabel = legacyMatch[1];
    const cosmicLabel = tilesMatch[1];
    expect(legacyLabel).toBeTruthy();
    expect(cosmicLabel).toBeTruthy();
    expect(cosmicLabel).toBe(legacyLabel);
    expect(cosmicLabel).toBe("Peukert Number (n)");
  });
});

describe("EBATT-458 Sprint 3 — the four unqualified sites qualified", () => {
  const COSMIC_PATH = "src/components/tools/CosmicIEEE485SizingCalculator.tsx";
  const LEGACY_PATH = "src/components/tools/LegacyIEEE485SizingCalculator.tsx";
  const TILES_PATH = "src/components/tools/IEEE485ResultTiles.tsx";
  const METHOD_CONTENT_PATH = "src/components/tools/method-content.tsx";
  const cosmicSource = readFileSync(join(REPO_ROOT, COSMIC_PATH), "utf-8");
  const legacySource = readFileSync(join(REPO_ROOT, LEGACY_PATH), "utf-8");
  const tilesSource = readFileSync(join(REPO_ROOT, TILES_PATH), "utf-8");

  /** The nearest enclosing `<p>...</p>` around the first occurrence of `needle`. */
  function paragraphContaining(source: string, needle: string): string {
    const needleIndex = source.indexOf(needle);
    if (needleIndex === -1) {
      throw new Error(`paragraphContaining: "${needle}" not found in source`);
    }
    const openIndex = source.lastIndexOf("<p", needleIndex);
    const closeIndex = source.indexOf("</p>", needleIndex);
    if (openIndex === -1 || closeIndex === -1) {
      throw new Error(`paragraphContaining: enclosing <p>...</p> for "${needle}" not found`);
    }
    return source.slice(openIndex, closeIndex + "</p>".length);
  }

  /** The nearest enclosing `<li>...</li>` around the first occurrence of `needle`. */
  function listItemContaining(source: string, needle: string): string {
    const needleIndex = source.indexOf(needle);
    if (needleIndex === -1) {
      throw new Error(`listItemContaining: "${needle}" not found in source`);
    }
    const openIndex = source.lastIndexOf("<li", needleIndex);
    const closeIndex = source.indexOf("</li>", needleIndex);
    if (openIndex === -1 || closeIndex === -1) {
      throw new Error(`listItemContaining: enclosing <li>...</li> for "${needle}" not found`);
    }
    return source.slice(openIndex, closeIndex + "</li>".length);
  }

  /** Strips the `reference-only-parameters` import line so callers can assert
   *  the imported literal never appears retyped in the rendered body. */
  function bodyWithoutImportLine(source: string): string {
    return source
      .split("\n")
      .filter((line) => !line.includes("reference-only-parameters"))
      .join("\n");
  }

  it("non-vacuity: both sources still render the three source expressions this sprint qualifies", () => {
    expect(cosmicSource.length).toBeGreaterThan(0);
    expect(legacySource.length).toBeGreaterThan(0);
    for (const expr of [
      "BATTERY_SPECS[batteryType].maxDOD",
      "BATTERY_SPECS[batteryType].peukertN",
      "INDUSTRY_FACTORS[industry].additionalMargin",
    ]) {
      expect(cosmicSource).toContain(expr);
      expect(legacySource).toContain(expr);
    }
  });

  it("the blanket '(not used in this calculation)' claim is retired from both calculators", () => {
    expect(cosmicSource).not.toContain("not used in this calculation");
    expect(legacySource).not.toContain("not used in this calculation");
  });

  it("both calculators reach each disclosure tier by symbol, never by a retyped literal", () => {
    for (const source of [cosmicSource, legacySource]) {
      expect(source).toContain("CHECKED_NOT_SIZED_NOTE");
      expect(source).toContain("REFERENCE_ONLY_NOTE");
      const body = bodyWithoutImportLine(source);
      expect(body).not.toContain(CHECKED_NOT_SIZED_NOTE);
      expect(body).not.toContain(REFERENCE_ONLY_NOTE);
    }
  });

  it("per-site tiering: Max DOD is checked-not-sized and Peukert N is reference-only on both chemistry lines", () => {
    const cosmicChemistry = paragraphContaining(cosmicSource, "Max DOD:");
    expect(cosmicChemistry).toContain("CHECKED_NOT_SIZED_NOTE");
    expect(cosmicChemistry).toContain("Peukert N:");
    expect(cosmicChemistry).toContain("REFERENCE_ONLY_NOTE");

    const legacyChemistry = paragraphContaining(legacySource, "Max DOD:");
    expect(legacyChemistry).toContain("CHECKED_NOT_SIZED_NOTE");
    expect(legacyChemistry).toContain("Peukert N:");
    expect(legacyChemistry).toContain("REFERENCE_ONLY_NOTE");
  });

  it("per-site tiering: the industry margin note and the summary Max Depth of Discharge item are reference-only / checked-not-sized", () => {
    const cosmicMargin = paragraphContaining(cosmicSource, "additionalMargin");
    expect(cosmicMargin).toContain("REFERENCE_ONLY_NOTE");

    const legacyMarginMatch = legacySource.match(/note=\{`Design margin:[^`]*`\}/);
    if (!legacyMarginMatch) {
      throw new Error("Legacy: Design margin note template literal not found");
    }
    expect(legacyMarginMatch[0]).toContain("REFERENCE_ONLY_NOTE");

    // EBATT-930 Sprint 1 moved the summary item into IEEE485ResultTiles.tsx.
    const cosmicSummary = listItemContaining(tilesSource, "Max Depth of Discharge");
    expect(cosmicSummary).toContain("CHECKED_NOT_SIZED_NOTE");
    const legacySummary = listItemContaining(legacySource, "Max Depth of Discharge");
    expect(legacySummary).toContain("CHECKED_NOT_SIZED_NOTE");
  });

  it("Cosmic and Legacy carry byte-identical new copy for the industry sentence and the summary sentence", () => {
    // Industry sentence: independent, structurally distinct extractions per file
    // (Cosmic's JSX text node regex vs Legacy's template-literal prop regex) — not
    // the same pattern matched twice — so a future divergence in either file's
    // structure fails the match itself, not just the equality assertion. Mirrors
    // the "both calculators carry the identical corrected label" case above
    // (Sprint 2's real cross-file extraction).
    //
    // Summary sentence: both files render a plain <li> with no structural
    // difference to exploit, so both are extracted the same way via
    // listItemContaining() and compared as whole normalized elements — a
    // divergence anywhere inside either <li> fails the equality assertion.
    const cosmicIndustryMatch = cosmicSource.match(
      /Design margin:[\s\S]*?—\s*([\s\S]*?)\{REFERENCE_ONLY_NOTE\}/,
    );
    if (!cosmicIndustryMatch) {
      throw new Error("Cosmic: industry margin sentence not found");
    }
    const legacyIndustryMatch = legacySource.match(
      /note=\{`Design margin:[\s\S]*?—\s*([\s\S]*?)\$\{REFERENCE_ONLY_NOTE\}`\}/,
    );
    if (!legacyIndustryMatch) {
      throw new Error("Legacy: industry margin sentence not found");
    }
    const cosmicIndustrySentence = cosmicIndustryMatch[1].replace(/\s+/g, " ").trim();
    const legacyIndustrySentence = legacyIndustryMatch[1].replace(/\s+/g, " ").trim();
    expect(cosmicIndustrySentence).toBeTruthy();
    expect(cosmicIndustrySentence).toBe(legacyIndustrySentence);
    expect(cosmicIndustrySentence).toBe("a recommendation for this sector.");

    // EBATT-930 Sprint 1 moved the summary item into IEEE485ResultTiles.tsx.
    const cosmicSummaryItem = listItemContaining(tilesSource, "Max Depth of Discharge");
    const legacySummaryItem = listItemContaining(legacySource, "Max Depth of Discharge");
    const normalizeListItem = (raw: string) => {
      const bodyStart = raw.indexOf(">") + 1;
      const bodyEnd = raw.lastIndexOf("</li>");
      return raw
        .slice(bodyStart, bodyEnd)
        .replace(/\{" "\}/g, " ")
        .replace(/\s+/g, " ")
        .trim();
    };
    const cosmicSummarySentence = normalizeListItem(cosmicSummaryItem);
    const legacySummarySentence = normalizeListItem(legacySummaryItem);
    expect(cosmicSummarySentence).toBeTruthy();
    expect(cosmicSummarySentence).toBe(legacySummarySentence);
  });

  it("the industry note agrees with the G5-pinned 'How Design margin is calculated' popover", () => {
    const methodContentSource = readFileSync(join(REPO_ROOT, METHOD_CONTENT_PATH), "utf-8");
    expect(methodContentSource).toContain("does not change this calculation on its own");

    const cosmicMargin = paragraphContaining(cosmicSource, "additionalMargin");
    expect(cosmicMargin).toContain("recommendation for this sector");

    const legacyMarginMatch = legacySource.match(/note=\{`Design margin:[^`]*`\}/);
    if (!legacyMarginMatch) {
      throw new Error("Legacy: Design margin note template literal not found");
    }
    expect(legacyMarginMatch[0]).toContain("recommendation for this sector");
  });

  it("Aging Factor stays unqualified on Legacy — it is engine-read, not reference material", () => {
    const agingIndex = legacySource.indexOf("Aging Factor:");
    expect(agingIndex).toBeGreaterThan(-1);
    const nextPipeIndex = legacySource.indexOf("|", agingIndex);
    expect(nextPipeIndex).toBeGreaterThan(agingIndex);
    const agingClause = legacySource.slice(agingIndex, nextPipeIndex);
    expect(agingClause).not.toContain("CHECKED_NOT_SIZED_NOTE");
    expect(agingClause).not.toContain("REFERENCE_ONLY_NOTE");
  });
});

describe("EBATT-458 Sprint 4 — the paid deliverable", () => {
  const PDF_PATH = "src/components/tools/IEEE485PDFReport.tsx";
  const pdfSource = readFileSync(join(REPO_ROOT, PDF_PATH), "utf-8");

  it("non-vacuity: the PDF source is non-empty and still renders both disclosure sites", () => {
    expect(pdfSource.length).toBeGreaterThan(1000);
    expect(pdfSource).toContain("Maximum Depth of Discharge");
    expect(pdfSource).toContain("1.2 Peukert Number (n)");
  });

  it("per-tier reach: the PDF references both notes by symbol, and holds neither as a retyped literal", () => {
    expect(pdfSource).toContain("{CHECKED_NOT_SIZED_NOTE}");
    expect(pdfSource).toContain("{REFERENCE_ONLY_NOTE}");
    expect(pdfSource).not.toContain(CHECKED_NOT_SIZED_NOTE);
    expect(pdfSource).not.toContain(REFERENCE_ONLY_NOTE);
  });
});
