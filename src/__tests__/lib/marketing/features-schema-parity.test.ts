/**
 * EBATT-919 Sprint 1 — schema, code and generated re-export parity for `FeatureEntry`.
 *
 * Proves: `schema/definitions.json` declares `FeatureEntry` once, as a closed object whose
 * property order, required list, enums, gate variants and `checkedOn` pattern match the contract
 * in `src/lib/marketing/features/types.ts`; `generated/types.ts` re-exports the owner module's
 * types and declares none of them (#646).
 * Does NOT prove: the stored data (there is no table in this spec).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  FEATURE_ACCESSES,
  FEATURE_ACTION_KINDS,
  FEATURE_SECTION_IDS,
} from "@/lib/marketing/features/types";

interface JsonSchema {
  type?: string | string[];
  enum?: unknown[];
  const?: unknown;
  properties?: Record<string, JsonSchema>;
  required?: string[];
  oneOf?: JsonSchema[];
  additionalProperties?: boolean;
  pattern?: string;
}

const root = join(__dirname, "..", "..", "..", "..");
const schemaSource = readFileSync(join(root, "schema", "definitions.json"), "utf8");
const generatedSource = readFileSync(join(root, "generated", "types.ts"), "utf8");
const doc = JSON.parse(schemaSource) as { $defs: Record<string, JsonSchema> };
const defs = doc.$defs;
const def = defs.FeatureEntry;

const PROPERTY_ORDER = [
  "id", "name", "what", "limit", "limitWhenOn", "section", "access",
  "tryIt", "action", "actionHref", "gate", "checkedOn",
];
const REQUIRED = [
  "id", "name", "what", "limit", "section", "access", "tryIt", "action", "gate", "checkedOn",
];
const ENV_FUNCTIONS = [
  "isLetterOfIntentEnabled", "isVendorStatementsEnabled", "getDesignReviewOffer",
];
const MANUAL_STATES = ["request", "building", "not-built"];
const RE_EXPORTED = [
  "FeatureAccess", "FeatureAction", "FeatureActionKind", "FeatureEntry", "FeatureGate",
  "FeatureSectionId", "FeatureState", "FeatureSwitchValues", "ResolvedFeature",
];

function variant(kind: string): JsonSchema {
  const found = (def.properties?.gate.oneOf ?? []).find(
    (candidate) => candidate.properties?.kind.const === kind,
  );
  expect(found, `gate variant ${kind}`).toBeDefined();
  return found as JsonSchema;
}

describe("EBATT-919 — schema/definitions.json FeatureEntry", () => {
  it("should declare FeatureEntry exactly once", () => {
    const keyLines = schemaSource.match(/^\s*"FeatureEntry"\s*:/gm) ?? [];
    expect(keyLines).toHaveLength(1);
    expect(def).toBeDefined();
  });

  it("should be a closed object in contract order", () => {
    expect(def.type).toBe("object");
    expect(Object.keys(def.properties ?? {})).toEqual(PROPERTY_ORDER);
    expect(def.required).toEqual(REQUIRED);
    expect(def.additionalProperties).toBe(false);
  });

  it("should pin the section, access and action enums to the code vocabularies", () => {
    expect(def.properties?.section.enum).toEqual([...FEATURE_SECTION_IDS]);
    expect(def.properties?.access.enum).toEqual([...FEATURE_ACCESSES]);
    expect(def.properties?.action.enum).toEqual([...FEATURE_ACTION_KINDS]);
  });

  it("should describe tryIt as an object with href or null", () => {
    const variants = def.properties?.tryIt.oneOf ?? [];
    expect(variants).toHaveLength(2);

    const objectVariant = variants.find((candidate) => candidate.type === "object");
    const nullVariant = variants.find((candidate) => candidate.type === "null");
    expect(objectVariant).toBeDefined();
    expect(nullVariant).toBeDefined();
    expect(objectVariant?.required).toEqual(["href"]);
    expect(objectVariant?.additionalProperties).toBe(false);
  });

  it("should describe gate as null plus the three typed variants", () => {
    const variants = def.properties?.gate.oneOf ?? [];
    expect(variants).toHaveLength(4);
    expect(variants.some((candidate) => candidate.type === "null")).toBe(true);

    const siteSetting = variant("siteSetting");
    expect(siteSetting.properties?.key.const).toBe("engineeringCharge");
    expect(siteSetting.additionalProperties).toBe(false);

    const env = variant("env");
    expect(env.properties?.fn.enum).toEqual(ENV_FUNCTIONS);
    expect(env.additionalProperties).toBe(false);

    const manual = variant("manual");
    expect(manual.properties?.state.enum).toEqual(MANUAL_STATES);
    expect(manual.additionalProperties).toBe(false);
  });

  it("should pin the checkedOn pattern", () => {
    expect(def.properties?.checkedOn.pattern).toBe("^[0-9]{4}-[0-9]{2}-[0-9]{2}$");
  });
});

describe("EBATT-919 — generated/types.ts re-export (#646)", () => {
  it("should re-export every features contract type from the owner module", () => {
    const match = generatedSource.match(
      /export type \{([^}]*)\} from "@\/lib\/marketing\/features\/types";/,
    );
    expect(match).not.toBeNull();

    const names = (match?.[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter((name) => name.length > 0);
    expect(names.sort()).toEqual([...RE_EXPORTED].sort());
  });

  it("should not declare FeatureEntry in generated/types.ts", () => {
    expect(generatedSource).not.toMatch(/interface\s+FeatureEntry\b/);
    expect(generatedSource).not.toMatch(/^\s*(?:export\s+)?type\s+FeatureEntry\s*=/m);
  });
});
