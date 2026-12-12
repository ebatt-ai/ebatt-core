/**
 * EBATT-943 Sprint 4 (SPEC §5 S1 case 8): schema/definitions.json mirrors the
 * UPS-1 request schema and the eight top-level keys of UpsSizingResult. Reads
 * the file with readFileSync + JSON.parse for the same reason the lithium parity
 * test does: JSON.parse silently collapses duplicate keys, so the name-once
 * check also counts the key lines in the raw text.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { upsSizingInputSchema } from "@/lib/calculations/shared/ups-schema";
import { UPS_METHOD_VERSION, type UpsSizingResult } from "@/lib/calculations/shared/ups-sizing-types";

interface Definition {
  type?: string;
  const?: string;
  additionalProperties?: boolean;
  properties?: Record<string, { type?: string | string[]; default?: unknown; const?: string }>;
  required?: string[];
}

interface DefinitionsShape {
  $defs: Record<string, Definition>;
}

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const doc = JSON.parse(raw) as DefinitionsShape;
const defs = doc.$defs;

const RESULT_KEYS = [
  "methodVersion",
  "duty",
  "modules",
  "tableEntry",
  "modulePowerAtEndOfLifeW",
  "factors",
  "temperatureBasis",
  "provisional",
] as const satisfies readonly (keyof UpsSizingResult)[];

function keyLines(name: string): number {
  return [...raw.matchAll(new RegExp('^\\s*"' + name + '"\\s*:', "gm"))].length;
}

describe("schema/definitions.json mirrors the UPS-1 contract", () => {
  it("should declare UpsSizingRequest and UpsSizingResult exactly once each", () => {
    expect(keyLines("UpsSizingRequest")).toBe(1);
    expect(keyLines("UpsSizingResult")).toBe(1);
    expect(defs.UpsSizingRequest).toBeDefined();
    expect(defs.UpsSizingResult).toBeDefined();
  });

  it("should close the request and mirror the Zod schema's properties", () => {
    const request = defs.UpsSizingRequest!;

    expect(request.type).toBe("object");
    expect(request.additionalProperties).toBe(false);
    expect(Object.keys(request.properties ?? {}).sort()).toEqual(
      Object.keys(upsSizingInputSchema.shape).sort(),
    );
    expect([...(request.required ?? [])].sort()).toEqual([
      "batteryId",
      "durationMinutes",
      "endVoltageV",
      "loadKw",
    ]);
    expect(request.properties?.temperature?.default).toBe(25);
  });

  it("should close the result and mirror the eight top-level keys", () => {
    const result = defs.UpsSizingResult!;

    expect(result.type).toBe("object");
    expect(result.additionalProperties).toBe(false);
    expect(Object.keys(result.properties ?? {}).sort()).toEqual([...RESULT_KEYS].sort());
    expect([...(result.required ?? [])].sort()).toEqual([...RESULT_KEYS].sort());
    expect(result.properties?.methodVersion?.const).toBe(UPS_METHOD_VERSION);
  });
});
