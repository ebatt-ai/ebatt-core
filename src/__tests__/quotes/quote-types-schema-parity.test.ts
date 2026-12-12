/**
 * EBATT-664 (MT-P1A-S3R) Sprint 2 — schema/definitions.json declares the generic quote
 * records and stored vocabularies, their enums are the code vocabularies in
 * src/lib/quotes/quote-types.ts, and generated/types.ts only re-exports the types.
 *
 * Reads the file with readFileSync + JSON.parse for the same reason
 * rfq-invitation-schema-parity.test.ts does: definitions.json is ~29k lines / 890+ $defs and a
 * TS JSON import would make tsc infer a huge literal type. JSON.parse silently collapses
 * duplicate keys, so the name-once case also counts the key lines in the raw text.
 *
 * Proves: each def exists once, the enums equal the code vocabularies, the three records are
 * closed objects in interface order, every vocabulary property is a $ref, and generated/types.ts
 * re-exports all 13 types while declaring none of them (#646 one-declaration rule).
 * Does NOT prove: that the DB matches the schema (migration 0088's test does).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  ENGINE_CHECKS,
  FIRMNESS_VALUES,
  GENERIC_QUOTE_STATUSES,
  QUOTE_LINE_CONFIRMATIONS,
  QUOTE_LINE_KINDS,
} from "@/lib/quotes/quote-types";

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const quoteTypesSource = readFileSync(
  join(process.cwd(), "src/lib/quotes/quote-types.ts"),
  "utf-8",
);
const generatedTypesSource = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");

interface PropDef {
  type?: string | string[];
  enum?: unknown[];
  $ref?: string;
  properties?: Record<string, PropDef>;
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

/** Mirrors the field order of the spec §4.2 interfaces: the review point tying TS to the schema. */
const MARKET_KEYS = [
  "marketId",
  "currency",
  "taxName",
  "taxRateBp",
  "displayTaxInclusive",
  "effectiveFrom",
  "effectiveTo",
  "sourceUrl",
] as const;

const QUOTE_KEYS = [
  "id",
  "sellerOrgId",
  "buyerOrgId",
  "rfqId",
  "projectId",
  "version",
  "status",
  "firmness",
  "validUntil",
  "currency",
  "marketId",
  "taxName",
  "taxRateBp",
  "taxResolved",
  "subtotalMinor",
  "taxMinor",
  "totalMinor",
  "importerOfRecord",
  "discloseSupplier",
  "fxSnapshot",
  "issuedAt",
] as const;

const QUOTE_LINE_KEYS = [
  "id",
  "quoteId",
  "lineNo",
  "kind",
  "description",
  "brand",
  "model",
  "supplierOrgId",
  "sourcedFromLineId",
  "quantity",
  "unitPriceMinor",
  "lineTotalMinor",
  "costMinor",
  "taxRateBp",
  "taxable",
  "warrantyHolderOrgId",
  "leadTimeDays",
  "confirmation",
  "confirmedAt",
  "engineCheck",
  "engineRef",
  "snapshot",
] as const;

const NAMES = [
  "GenericQuoteStatus",
  "QuoteLineKind",
  "QuoteLineConfirmation",
  "Firmness",
  "EngineCheck",
  "Market",
  "Quote",
  "QuoteLine",
] as const;

describe("EBATT-664 — schema/definitions.json generic quote records", () => {
  it("should declare each new def exactly once in the raw file", () => {
    for (const name of NAMES) {
      const keyLines = raw.split("\n").filter((line) => line === `    "${name}": {`);
      expect(keyLines, `"${name}" must appear exactly once as a $defs key`).toHaveLength(1);
      expect(defs[name], `${name} is missing from $defs`).toBeDefined();
    }
  });

  it("should pin every vocabulary enum to the code vocabulary", () => {
    expect(defs.GenericQuoteStatus.type).toBe("string");
    expect(defs.GenericQuoteStatus.enum).toEqual([...GENERIC_QUOTE_STATUSES]);
    expect(defs.QuoteLineKind.type).toBe("string");
    expect(defs.QuoteLineKind.enum).toEqual([...QUOTE_LINE_KINDS]);
    expect(defs.QuoteLineConfirmation.type).toBe("string");
    expect(defs.QuoteLineConfirmation.enum).toEqual([...QUOTE_LINE_CONFIRMATIONS]);
    expect(defs.Firmness.type).toBe("string");
    expect(defs.Firmness.enum).toEqual([...FIRMNESS_VALUES]);
    expect(defs.EngineCheck.type).toEqual(["string", "null"]);
    expect(defs.EngineCheck.enum).toEqual([...ENGINE_CHECKS, null]);
  });

  it.each([
    ["Market", MARKET_KEYS],
    ["Quote", QUOTE_KEYS],
    ["QuoteLine", QUOTE_LINE_KEYS],
  ] as const)("should declare %s as a closed object in interface order", (name, keys) => {
    const def = defs[name];
    expect(def.type).toBe("object");
    expect(def.additionalProperties).toBe(false);
    expect(Object.keys(def.properties ?? {})).toEqual([...keys]);
    expect(def.required).toEqual([...keys]);
  });

  it("should reference the vocabularies and leave Market identity strings unconstrained", () => {
    expect(defs.Quote.properties?.status.$ref).toBe("#/$defs/GenericQuoteStatus");
    expect(defs.Quote.properties?.firmness.$ref).toBe("#/$defs/Firmness");
    expect(defs.QuoteLine.properties?.kind.$ref).toBe("#/$defs/QuoteLineKind");
    expect(defs.QuoteLine.properties?.confirmation.$ref).toBe("#/$defs/QuoteLineConfirmation");
    expect(defs.QuoteLine.properties?.engineCheck.$ref).toBe("#/$defs/EngineCheck");

    expect(defs.Market.properties?.marketId).toEqual({ type: "string" });
    expect(defs.Market.properties?.currency).toEqual({ type: "string" });
  });

  it("should still parse and hold 884 + 8 + 6 + 3 + 3 + 2 + 2 + 1 + 3 + 2 + 2 + 1 $defs (EBATT-666, EBATT-669, EBATT-701, EBATT-710, EBATT-892, EBATT-912, EBATT-919, EBATT-921, EBATT-941, EBATT-943, EBATT-961)", () => {
    expect(doc.$defs).toBeDefined();
    expect(Object.keys(defs)).toHaveLength(917);
  });
});

describe("EBATT-664 — generated/types.ts re-exports the single declaration", () => {
  const typeNames = [
    ...quoteTypesSource.matchAll(/^export (?:type|interface) (\w+)/gm),
  ].map((match) => match[1]);
  const valueNames = [...quoteTypesSource.matchAll(/^export const (\w+)/gm)].map(
    (match) => match[1],
  );

  it("should find all 13 exported type names in quote-types.ts", () => {
    expect([...typeNames].sort()).toEqual(
      [
        "EngineCheck",
        "Firmness",
        "FirmnessReason",
        "GenericQuoteStatus",
        "Market",
        "Quote",
        "QuoteLine",
        "QuoteLineConfirmation",
        "QuoteLineHistory",
        "QuoteLineHistoryEntry",
        "QuoteLineKind",
        "QuoteView",
        "QuoteWriteRole",
      ].sort(),
    );
  });

  it("should re-export every type name from the owner module", () => {
    const block = /export type \{([^}]*)\} from "@\/lib\/quotes\/quote-types";/.exec(
      generatedTypesSource,
    );
    expect(block, "generated/types.ts must re-export from @/lib/quotes/quote-types").not.toBeNull();
    const reExported = (block?.[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);

    for (const name of typeNames) {
      expect(reExported, `${name} must be re-exported from quote-types.ts`).toContain(name);
    }
    for (const name of valueNames) {
      expect(reExported, `${name} is a value and must be imported directly`).not.toContain(name);
    }
  });

  it("should declare none of the re-exported names itself", () => {
    for (const name of typeNames) {
      expect(
        generatedTypesSource,
        `${name} is declared in generated/types.ts as well as quote-types.ts (#646)`,
      ).not.toMatch(new RegExp(`^export (?:interface|type) ${name}\\b`, "m"));
    }
  });
});
