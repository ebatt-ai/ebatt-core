/**
 * EBATT-941 Sprint 2: RAPS_DEFAULTS mirrors schema/config.json
 * $defs.rapsSizing (the `lithium-defaults-parity.test.ts` pattern). The Worker
 * never imports the config document; this test is the drift alarm.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RAPS_DEFAULTS } from "@/lib/calculations/shared/raps-defaults";

interface ConfigShape {
  $defs: {
    rapsSizing: {
      additionalProperties: boolean;
      properties: Record<string, { default?: unknown }>;
    };
  };
}

const PROPERTY_NAMES = ["designMargin", "lithiumUsableFraction"];

const raw = readFileSync(join(process.cwd(), "schema/config.json"), "utf-8");
const def = (JSON.parse(raw) as ConfigShape).$defs.rapsSizing;

describe("raps defaults config", () => {
  it("should freeze the two RAPS_DEFAULTS values of spec §6.1", () => {
    expect(RAPS_DEFAULTS).toEqual({ designMargin: 0, lithiumUsableFraction: 0.8 });
    expect(Object.isFrozen(RAPS_DEFAULTS)).toBe(true);
  });

  it("should declare the two properties and forbid extras", () => {
    expect(def.additionalProperties).toBe(false);
    expect(Object.keys(def.properties).sort()).toEqual(PROPERTY_NAMES);
  });

  it("should mirror every default in schema/config.json", () => {
    for (const [key, value] of Object.entries(RAPS_DEFAULTS)) {
      expect(def.properties[key]?.default, `$defs.rapsSizing.${key}.default`).toBe(value);
    }
  });

  it("should declare the rapsSizing key exactly once in the raw text", () => {
    expect((raw.match(/"rapsSizing"/g) ?? []).length).toBe(1);
  });
});
