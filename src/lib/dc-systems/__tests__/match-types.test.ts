/**
 * EBATT-686 Sprint 1 case 1: STANDARD_SYSTEM_MATCH_VALUES mirrors
 * schema/config.json $defs.standardSystemMatching (OD-33).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { STANDARD_SYSTEM_MATCH_VALUES } from "@/lib/dc-systems/match-types";

interface ConfigShape {
  $defs: {
    standardSystemMatching: {
      additionalProperties: boolean;
      properties: Record<string, { default: unknown }>;
    };
  };
}

describe("standard-system matching config", () => {
  it("should mirror the OD-33 defaults in schema/config.json", () => {
    expect(STANDARD_SYSTEM_MATCH_VALUES).toEqual({ upperTolerance: 1.25, maxMatches: 5 });

    const raw = JSON.parse(
      readFileSync(join(process.cwd(), "schema/config.json"), "utf-8"),
    ) as ConfigShape;
    const def = raw.$defs.standardSystemMatching;
    expect(def.additionalProperties).toBe(false);
    expect(Object.keys(def.properties).sort()).toEqual(["maxMatches", "upperTolerance"]);
    expect(def.properties.upperTolerance.default).toBe(STANDARD_SYSTEM_MATCH_VALUES.upperTolerance);
    expect(def.properties.maxMatches.default).toBe(STANDARD_SYSTEM_MATCH_VALUES.maxMatches);
  });
});
