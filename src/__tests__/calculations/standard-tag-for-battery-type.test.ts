/**
 * EBATT-BUGFIX-3501 — the standard tag must follow the selected battery type.
 * Unit tests for the one exported mapping function plus source-level assertions
 * on the server-rendered page hero copy.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  lfpStandardLabel,
  standardTagForBatteryType,
} from "@/lib/calculations/shared/constants-public";
import { LFP_METHOD_VERSION } from "@/lib/calculations/shared/lithium-sizing-types";

const HERO_SUBTITLE =
  "Lead-acid per IEEE Std 485-2020, nickel-cadmium per IEEE Std 1115-2025, and lithium (LFP) by eBatt's standby method.";

describe("standardTagForBatteryType", () => {
  it("should return the IEEE 485 tag for VRLA", () => {
    expect(standardTagForBatteryType("vrla")).toBe("IEEE 485-2020");
  });

  it("should return the IEEE 485 tag for VLA", () => {
    expect(standardTagForBatteryType("vla")).toBe("IEEE 485-2020");
  });

  it("should return the IEEE 1115 tag for NiCd, normalising case and whitespace", () => {
    expect(standardTagForBatteryType("nicad")).toBe("IEEE 1115-2025");
    expect(standardTagForBatteryType("  NiCad ")).toBe("IEEE 1115-2025");
  });

  it("should return the current LFP label for lithium", () => {
    expect(standardTagForBatteryType("lithium")).toBe(lfpStandardLabel(LFP_METHOD_VERSION));
    expect(standardTagForBatteryType("lithium")).toBe("LFP-2 (eBatt method, ADR-077)");
  });

  it("should label lithium with an explicitly passed method version", () => {
    expect(standardTagForBatteryType("lithium", "LFP-1")).toBe("LFP-1 (eBatt method, ADR-077)");
  });

  it("should fall back to the IEEE 485 tag for an unknown or empty type", () => {
    expect(standardTagForBatteryType("")).toBe("IEEE 485-2020");
    expect(standardTagForBatteryType("something-else")).toBe("IEEE 485-2020");
  });
});

describe("page hero copy (source-level)", () => {
  const source = readFileSync(
    join(process.cwd(), "src/app/tools/ieee-485-battery-sizing/page.tsx"),
    "utf8",
  );

  it("should name the tool Standby Battery Sizing Calculator", () => {
    expect(source).toContain("Standby Battery Sizing Calculator");
  });

  it("should carry the three-method subtitle copy", () => {
    // JSX collapses the source line break to a single space and decodes the
    // apostrophe entity, so the rendered text is one contiguous string.
    const rendered = source.replace(/&apos;/g, "'").replace(/\s+/g, " ");
    expect(rendered).toContain(HERO_SUBTITLE);
  });

  it("should no longer carry the retired IEEE 485-only subtitle", () => {
    expect(source).not.toContain("Professional battery sizing calculations following IEEE 485-2020");
  });
});
