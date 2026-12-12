/**
 * EBATT-666 Sprint 1: schema/definitions.json declares the six new $defs, their enums equal the
 * code vocabularies, the records are closed objects in interface order, and generated/types.ts
 * only re-exports the equipment types (#646).
 *
 * Reads definitions.json with readFileSync + JSON.parse for the same reason the EBATT-664 parity
 * test does: a TS JSON import would make tsc infer a 29k-line literal type. JSON.parse collapses
 * duplicate keys, so the name-once case also counts the key lines in the raw text.
 *
 * Proves: each of the six defs exists once, is closed, has properties in interface order and
 * required equal to them; the three vocabulary enums match code; $defs totals 917; the equipment
 * module's types are re-exported and never declared in generated/types.ts.
 * Does NOT prove: the database shape (no migration in this spec).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  COMPONENT_REVIEW_STATUSES,
  COMPONENT_TYPES,
} from "@/lib/components/types";
import { EQUIPMENT_PROVENANCES } from "@/lib/quotes/equipment-rfq";

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const equipmentSource = readFileSync(
  join(process.cwd(), "src/lib/quotes/equipment-rfq.ts"),
  "utf-8",
);
const quoteTypesSource = readFileSync(
  join(process.cwd(), "src/lib/quotes/quote-types.ts"),
  "utf-8",
);
const generatedTypesSource = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");

interface PropDef {
  type?: string | string[];
  enum?: unknown[];
  $ref?: string;
}
interface ObjectDef {
  type?: string;
  enum?: unknown[];
  properties?: Record<string, PropDef>;
  required?: string[];
  additionalProperties?: unknown;
}
interface SchemaDoc {
  $defs?: Record<string, ObjectDef>;
}

const doc = JSON.parse(raw) as SchemaDoc;
const defs = doc.$defs ?? {};

/** Property names in declaration order, from `export interface Name { … }`. */
function interfaceKeys(source: string, name: string): string[] {
  const match = new RegExp(`export interface ${name} \\{([\\s\\S]*?)\\n\\}`).exec(source);
  if (match === null) throw new Error(`interface ${name} not found`);
  return (match[1] ?? "")
    .split("\n")
    .map((line) => /^\s+(\w+)\??:/.exec(line)?.[1])
    .filter((key): key is string => key !== undefined);
}

const DEF_KEYS: [string, string, string][] = [
  ["EquipmentLineEnvelope", equipmentSource, "EquipmentLineEnvelope"],
  ["EquipmentLineIndicative", equipmentSource, "EquipmentLineIndicative"],
  ["EquipmentRfqLine", equipmentSource, "EquipmentRfqLine"],
  ["EquipmentRfqSourceData", equipmentSource, "EquipmentRfqSourceData"],
  ["QuoteLineHistoryEntry", quoteTypesSource, "QuoteLineHistoryEntry"],
  ["QuoteLineHistory", quoteTypesSource, "QuoteLineHistory"],
];

describe("EBATT-666 — the six equipment and history $defs", () => {
  it.each(DEF_KEYS)("should declare %s as a closed object in interface order", (name, source, interfaceName) => {
    const def = defs[name];
    expect(def, `${name} must exist in $defs`).toBeDefined();
    expect(def?.type).toBe("object");
    expect(def?.additionalProperties).toBe(false);
    const keys = interfaceKeys(source, interfaceName);
    expect(Object.keys(def?.properties ?? {})).toEqual(keys);
    expect(def?.required).toEqual(keys);
  });

  it("should declare each new $def exactly once in the raw text", () => {
    for (const [name] of DEF_KEYS) {
      const occurrences = raw.match(new RegExp(`^    "${name}": \\{`, "gm")) ?? [];
      expect(occurrences, `${name} appears once`).toHaveLength(1);
    }
  });

  it("should reference the envelope, indicative and line definitions", () => {
    expect(defs.EquipmentRfqLine?.properties?.envelope.$ref).toBe("#/$defs/EquipmentLineEnvelope");
    expect(defs.EquipmentRfqLine?.properties?.indicative.$ref).toBe("#/$defs/EquipmentLineIndicative");
    expect(defs.EquipmentRfqSourceData?.properties?.lines).toEqual({
      type: "array",
      items: { $ref: "#/$defs/EquipmentRfqLine" },
    });
    expect(defs.QuoteLineHistory?.properties?.entries).toEqual({
      type: "array",
      items: { $ref: "#/$defs/QuoteLineHistoryEntry" },
    });
  });

  it("should use the code vocabularies for the three enums", () => {
    expect(defs.EquipmentRfqLine?.properties?.componentType.enum).toEqual([...COMPONENT_TYPES]);
    expect(defs.EquipmentRfqLine?.properties?.reviewStatus.enum).toEqual([...COMPONENT_REVIEW_STATUSES]);
    expect(defs.EquipmentRfqLine?.properties?.provenance.enum).toEqual([...EQUIPMENT_PROVENANCES]);
    expect(defs.EquipmentRfqSourceData?.properties?.version.enum).toEqual([1]);
    expect(defs.QuoteLineHistoryEntry?.properties?.state.enum).toEqual(["envelope", "confirmed"]);
  });

  it("should still parse and hold 884 + 8 + 6 + 3 + 3 + 2 + 2 + 1 + 3 + 2 + 2 + 1 $defs (EBATT-669, EBATT-701, EBATT-710, EBATT-892, EBATT-912, EBATT-919, EBATT-921, EBATT-941, EBATT-943, EBATT-961)", () => {
    expect(doc.$defs).toBeDefined();
    expect(Object.keys(defs)).toHaveLength(917);
  });
});

describe("EBATT-666 — generated/types.ts re-exports the equipment contract", () => {
  const typeNames = [...equipmentSource.matchAll(/^export (?:type|interface) (\w+)/gm)].map(
    (match) => match[1],
  );

  it("should find every exported equipment type name", () => {
    expect([...typeNames].sort()).toEqual(
      [
        "EquipmentLineEnvelope",
        "EquipmentLineIndicative",
        "EquipmentProvenance",
        "EquipmentRfqLine",
        "EquipmentRfqSourceData",
      ].sort(),
    );
  });

  it("should re-export every equipment type name from the owner module", () => {
    const block = /export type \{([^}]*)\} from "@\/lib\/quotes\/equipment-rfq";/.exec(
      generatedTypesSource,
    );
    expect(block, "generated/types.ts must re-export from @/lib/quotes/equipment-rfq").not.toBeNull();
    const reExported = (block?.[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    for (const name of typeNames) {
      expect(reExported, `${name} must be re-exported from equipment-rfq.ts`).toContain(name);
    }
  });

  it("should declare none of the re-exported names itself", () => {
    for (const name of typeNames) {
      expect(
        generatedTypesSource,
        `${name} is declared in generated/types.ts as well as equipment-rfq.ts (#646)`,
      ).not.toMatch(new RegExp(`^export (?:interface|type) ${name}\\b`, "m"));
    }
  });
});
