/**
 * Tests for the pure quote locator (EBATT-925 Sprint 3, SPEC tests 1–10).
 */
import { describe, it, expect } from "vitest";
import {
  buildFieldEvidence,
  checkQuoteOnPage,
  LOCATABLE_FIELDS,
  locateLabelledValueInPage,
  locateValueInPage,
  MIN_QUOTE_CHARS,
  NON_LOCATABLE_KEYS,
  normaliseForMatch,
  QUOTE_MAX_CHARS,
  type PageText,
} from "@/lib/project-documents/page-text/quote-locator";
import {
  COMPLIANCE_FIELDS,
  ELECTRICAL_FIELDS,
  ENVIRONMENTAL_FIELDS,
  PREFERENCE_FIELDS,
  SPATIAL_FIELDS,
  type FieldDef,
} from "@/components/ai/cards/project-document-fields";

describe("normaliseForMatch", () => {
  it("folds ligatures, collapses whitespace, lowercases and removes a hyphen plus line break", () => {
    expect(normaliseForMatch("ﬁle")).toBe("file");
    expect(normaliseForMatch("  A\t B  ")).toBe("a b");
    expect(normaliseForMatch("Sys-\ntem voltage")).toBe("system voltage");
    expect(normaliseForMatch("Hello-\r\nWorld")).toBe("helloworld");
  });
});

describe("locateValueInPage", () => {
  it("locates the value and unit on line 1 with the full line as the quote", () => {
    const text = "Nominal system voltage: 108 VDC";
    expect(locateValueInPage(text, 108, "V")).toEqual({
      line: 1,
      quote: "Nominal system voltage: 108 VDC",
    });
  });

  it("accepts unit spellings and rejects a longer number", () => {
    expect(locateValueInPage("108 volts", 108, "V")).not.toBeNull();
    expect(locateValueInPage("108V", 108, "V")).not.toBeNull();
    expect(locateValueInPage("108 v dc", 108, "V")).not.toBeNull();
    expect(locateValueInPage("1080 A", 108, "A")).toBeNull();
  });

  it("handles V/cell variants and decimal boundaries", () => {
    expect(locateValueInPage("1.75 V/cell", 1.75, "V/cell")).not.toBeNull();
    expect(locateValueInPage("1.75 Vpc", 1.75, "V/cell")).not.toBeNull();
    expect(locateValueInPage("aging factor 1.25.", 1.25)).toEqual({
      line: 1,
      quote: "aging factor 1.25.",
    });
    expect(locateValueInPage("1.25", 25)).toBeNull();
  });

  it("joins a hyphenated pair and reports the first line", () => {
    expect(locateValueInPage("sys-\ntem voltage 108 VDC", 108, "V")).toEqual({
      line: 1,
      quote: "system voltage 108 VDC",
    });
  });

  it("returns null when the value is absent or the page is empty", () => {
    expect(locateValueInPage("no numbers here", 108, "V")).toBeNull();
    expect(locateValueInPage("", 108, "V")).toBeNull();
  });
});

describe("checkQuoteOnPage", () => {
  it("matches verbatim and across a line break, and rejects other text or short quotes", () => {
    const text = "Nominal system voltage: 108\nVDC";
    expect(checkQuoteOnPage(text, "108 VDC")).toBe(true);
    expect(checkQuoteOnPage(text, "Nominal system voltage: 108")).toBe(true);
    expect(checkQuoteOnPage(text, "This sentence does not appear.")).toBe(false);
    expect(checkQuoteOnPage(text, "108")).toBe(false);
    expect("108".length).toBeLessThan(MIN_QUOTE_CHARS);
  });
});

describe("buildFieldEvidence", () => {
  it("returns verified for a found value and reports the page", () => {
    const evidence = buildFieldEvidence({ systemVoltage: 108 }, [
      { page: 1, text: "No voltage here", hasTextLayer: true },
      { page: 2, text: "Nominal system voltage: 108 VDC", hasTextLayer: true },
    ]);

    expect(evidence.systemVoltage).toEqual({
      status: "verified",
      page: 2,
      line: 1,
      quote: "Nominal system voltage: 108 VDC",
    });
  });

  it("returns not_found when only other values are present", () => {
    const evidence = buildFieldEvidence({ systemVoltage: 108 }, [
      { page: 1, text: "Nominal system voltage: 240 VDC", hasTextLayer: true },
    ]);

    expect(evidence.systemVoltage).toEqual({ status: "not_found" });
  });

  it("returns scanned when no page has a text layer", () => {
    const evidence = buildFieldEvidence({ systemVoltage: 108 }, [
      { page: 1, text: "", hasTextLayer: false },
    ]);

    expect(evidence.systemVoltage).toEqual({ status: "scanned" });
  });

  it("returns not_checked with no pages or for array/boolean values", () => {
    expect(buildFieldEvidence({ systemVoltage: 108 }, []).systemVoltage).toEqual({
      status: "not_checked",
    });

    const evidence = buildFieldEvidence(
      { systemVoltage: [108], backupDuration: true },
      [{ page: 1, text: "108 VDC", hasTextLayer: true }],
    );
    expect(evidence.systemVoltage).toEqual({ status: "not_checked" });
    expect(evidence.backupDuration).toEqual({ status: "not_checked" });
  });

  it("marks every present non-locatable key not_checked", () => {
    const evidence = buildFieldEvidence(
      { complianceStandards: ["IEEE 485"], acceptableChemistries: ["LFP"] },
      [{ page: 1, text: "108 VDC", hasTextLayer: true }],
    );
    expect(evidence.complianceStandards).toEqual({ status: "not_checked" });
    expect(evidence.acceptableChemistries).toEqual({ status: "not_checked" });
    expect(evidence).not.toHaveProperty("temperatureCompensation");
  });

  it("caps a long quote", () => {
    const long = `Nominal system voltage: 108 VDC ${"x".repeat(QUOTE_MAX_CHARS * 2)}`;
    const evidence = buildFieldEvidence({ systemVoltage: 108 }, [
      { page: 1, text: long, hasTextLayer: true },
    ]);
    expect(evidence.systemVoltage.status).toBe("verified");
    expect(evidence.systemVoltage.quote?.length).toBe(QUOTE_MAX_CHARS);
    expect(evidence.systemVoltage.quote?.endsWith("…")).toBe(true);
  });
});

describe("card field parity", () => {
  const cards: FieldDef[] = [
    ...ELECTRICAL_FIELDS,
    ...SPATIAL_FIELDS,
    ...ENVIRONMENTAL_FIELDS,
    ...COMPLIANCE_FIELDS,
    ...PREFERENCE_FIELDS,
  ];

  it("has exactly the card keys across the locatable and non-locatable lists", () => {
    const locatorKeys = [
      ...LOCATABLE_FIELDS.map((field) => field.key),
      ...NON_LOCATABLE_KEYS,
    ];
    expect(locatorKeys.sort()).toEqual(cards.map((field) => field.key).sort());
  });

  it("uses the card's display unit for every locatable field", () => {
    for (const field of LOCATABLE_FIELDS) {
      const card = cards.find((entry) => entry.key === field.key);
      expect(card, field.key).toBeDefined();
      expect(field.unit, field.key).toBe(card?.unit);
    }
  });
});

const T1_PAGES: PageText[] = [
  {
    page: 1,
    text: "Project:   Remote Substation — 108 VDC Standby Power System",
    hasTextLayer: true,
  },
  {
    page: 2,
    text: "Ambient temperature range:   15°C to 30°C , year-round",
    hasTextLayer: true,
  },
  {
    page: 3,
    text: "c) Each charger shall independently be capable of supplying the full connected standing load\n(2500 W) indefinitely while simultaneously recharging its associated battery strings.",
    hasTextLayer: true,
  },
  {
    page: 5,
    text: "Design margin   1.15   Contingency for unforeseen load growth / calculation uncertainty\nTemperature\ncorrection basis   15°C   Coldest ambient in the site's 15–30°C operating range (capacity-\nlimiting case)",
    hasTextLayer: true,
  },
];

describe("buildFieldEvidence T1 citations (EBATT-954)", () => {
  it("cites the p.5 temperature-correction basis, not the p.2 ambient range", () => {
    const evidence = buildFieldEvidence({ ambientTemperature: 15 }, T1_PAGES);

    expect(evidence.ambientTemperature.status).toBe("verified");
    expect(evidence.ambientTemperature.page).toBe(5);
    const quote = normaliseForMatch(evidence.ambientTemperature.quote ?? "");
    expect(quote).toContain("temperature correction basis");
    expect(quote).not.toContain("ambient temperature range");
  });

  it("cites the p.5 design-margin factor for a 15 % card value", () => {
    const evidence = buildFieldEvidence({ designMarginPercent: 15 }, T1_PAGES);

    expect(evidence.designMarginPercent.status).toBe("verified");
    expect(evidence.designMarginPercent.page).toBe(5);
    expect(evidence.designMarginPercent.quote).toContain("1.15");
  });

  it("cites the p.3 standing load in watts for a 23.15 A card value", () => {
    const evidence = buildFieldEvidence(
      { totalContinuousLoad: 23.15, systemVoltage: 108 },
      T1_PAGES,
    );

    expect(evidence.totalContinuousLoad.status).toBe("verified");
    expect(evidence.totalContinuousLoad.page).toBe(3);
    const quote = normaliseForMatch(evidence.totalContinuousLoad.quote ?? "");
    expect(quote).toContain("2500 w");
    expect(quote).toContain("standing load");
  });

  it("keeps the first-bare-hit page for unlabelled controls", () => {
    const evidence = buildFieldEvidence(
      { systemVoltage: 108, ambientTemperatureMin: 15 },
      T1_PAGES,
    );

    expect(evidence.systemVoltage).toMatchObject({ status: "verified", page: 1 });
    expect(evidence.ambientTemperatureMin).toMatchObject({ status: "verified", page: 2 });
  });
});

describe("buildFieldEvidence fallback and status semantics (EBATT-954)", () => {
  it("falls back to the first bare hit when no label is present", () => {
    const evidence = buildFieldEvidence({ designMarginPercent: 15 }, [
      { page: 4, text: "Load factor   15%   Applied to the calculated load", hasTextLayer: true },
    ]);

    expect(evidence.designMarginPercent).toMatchObject({ status: "verified", page: 4 });
  });

  it("does not verify designMarginPercent 25 from an aging factor 1.25", () => {
    const evidence = buildFieldEvidence({ designMarginPercent: 25 }, [
      { page: 4, text: "Aging factor   1.25   End-of-life capacity allowance", hasTextLayer: true },
    ]);

    expect(evidence.designMarginPercent).toEqual({ status: "not_found" });
  });

  it("returns not_found, scanned and not_checked as before", () => {
    expect(buildFieldEvidence({ backupDuration: 8 }, T1_PAGES).backupDuration).toEqual({
      status: "not_found",
    });
    expect(
      buildFieldEvidence({ systemVoltage: 108 }, [
        { page: 1, text: "", hasTextLayer: false },
      ]).systemVoltage,
    ).toEqual({ status: "scanned" });
    expect(buildFieldEvidence({ systemVoltage: 108 }, []).systemVoltage).toEqual({
      status: "not_checked",
    });
  });
});

describe("locateLabelledValueInPage (EBATT-954)", () => {
  const labels = ["temperature correction basis", "design margin", "standing load"];

  it("locates a label split from its value across two lines on the value line", () => {
    const hit = locateLabelledValueInPage(
      "Temperature\ncorrection basis   15°C   Coldest ambient",
      [{ value: 15, unit: "°C" }],
      labels,
    );

    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(2);
    expect(normaliseForMatch(hit?.quote ?? "")).toContain("temperature correction basis");
  });

  it("locates a value split from its unit through the next-line window", () => {
    const hit = locateLabelledValueInPage(
      "standing load (2500\nW) indefinitely",
      [{ value: 2500, unit: "W" }],
      ["standing load"],
    );

    expect(hit).not.toBeNull();
    expect(hit?.line).toBe(1);
    expect(normaliseForMatch(hit?.quote ?? "")).toContain("2500 w");
  });

  it("returns null for a label with no value and caps a long quote", () => {
    expect(
      locateLabelledValueInPage("Design margin", [{ value: 15, unit: "%" }], labels),
    ).toBeNull();
    const long = `Design margin 1.15 ${"x".repeat(QUOTE_MAX_CHARS * 2)}`;
    const hit = locateLabelledValueInPage(long, [{ value: 1.15 }], ["design margin"]);
    expect(hit?.quote.length).toBe(QUOTE_MAX_CHARS);
    expect(hit?.quote.endsWith("…")).toBe(true);
  });
});
