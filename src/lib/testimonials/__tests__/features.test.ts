import { describe, expect, it } from "vitest";
import { provenFeatures, TESTIMONIAL_FEATURES } from "../features";
import type { TestimonialFeatureId } from "../types";

describe("EBATT-961 — the feature list", () => {
  it("is exactly nine entries in PRD order with the PRD labels and kinds", () => {
    expect(TESTIMONIAL_FEATURES.map((feature) => feature.id)).toEqual([
      "ieee485", "h2venting", "ups", "raps", "spatial",
      "equipmentrack", "pdf", "assistant", "search",
    ]);
    expect(TESTIMONIAL_FEATURES.map((feature) => feature.label)).toEqual([
      "IEEE 485 battery sizing",
      "Hydrogen venting (EN 50272-2)",
      "UPS battery sizing",
      "Off-grid (RAPS) sizing",
      "Battery room layout",
      "Equipment rack layout",
      "PDF report",
      "AI assistant",
      "Battery search",
    ]);
    expect(TESTIMONIAL_FEATURES.map((feature) => [...feature.kinds])).toEqual([
      ["calc.ieee485"],
      ["calc.h2venting"],
      ["calc.ups"],
      ["calc.raps"],
      ["calc.spatial"],
      ["calc.equipmentrack"],
      ["report.draft", "report.submission"],
      [],
      [],
    ]);
  });

  it("keeps only ticked and proven ids, in feature-list order", () => {
    expect(provenFeatures(
      ["ieee485", "pdf", "assistant", "search"],
      ["calc.ieee485", "report.submission"],
    )).toEqual(["ieee485", "pdf"]);
  });

  it("drops a tick with no matching kind and an unknown id", () => {
    expect(provenFeatures(["ups", "no_such_feature"], ["calc.ieee485"])).toEqual([]);
    expect(provenFeatures(["assistant", "search"], ["calc.ieee485"])).toEqual([]);
  });

  it("proves pdf by either report.draft or report.submission", () => {
    const ticked = ["pdf"];
    expect(provenFeatures(ticked, ["report.draft"])).toEqual<TestimonialFeatureId[]>(["pdf"]);
    expect(provenFeatures(ticked, ["report.submission"])).toEqual<TestimonialFeatureId[]>(["pdf"]);
    expect(provenFeatures(ticked, [])).toEqual([]);
  });
});
