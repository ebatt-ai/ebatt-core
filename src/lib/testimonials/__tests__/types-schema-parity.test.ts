/**
 * EBATT-961 Sprint 1 — schema/definitions.json declares `$defs.Testimonial` once, its properties,
 * `required`, enums and integer flag equal the owner module `src/lib/testimonials/types.ts`, and
 * generated/types.ts only re-exports the names (#646 owner-module pattern).
 *
 * Reads schema/definitions.json with readFileSync + JSON.parse (the EBATT-664 convention: a TS
 * JSON import would make tsc infer a 30k-line literal type). JSON.parse collapses duplicate keys,
 * so the name-once case counts the key in the raw text.
 *
 * Proves: the $defs object, the two vocabulary enums, the integer [0,1] flag, the re-export block
 * and `canonicalContent`'s fixed bytes. Does NOT prove the database shape (the 0131 migration
 * test does).
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  TESTIMONIAL_NAME_STYLES,
  TESTIMONIAL_STATUSES,
  canonicalContent,
} from "@/lib/testimonials/types";

interface PropDef {
  type?: string | string[];
  enum?: unknown[];
}
interface ObjectDef {
  type?: string;
  properties?: Record<string, PropDef>;
  required?: string[];
  additionalProperties?: unknown;
}
interface SchemaDoc {
  $defs?: Record<string, ObjectDef>;
}

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const generatedTypesSource = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");

const doc = JSON.parse(raw) as SchemaDoc;
const defs = doc.$defs ?? {};

/** Mirrors the field order of `TestimonialRow` in SPEC §4.2. */
const ROW_KEYS = [
  "id", "tenant_id", "user_id", "body", "byline", "name_style", "company_permission",
  "features_ticked", "features_proven", "content_sha256", "consent_version", "status",
  "submitted_at", "decided_at", "decided_by", "withdrawn_at", "github_issue_number",
];

const RE_EXPORTED = [
  "TestimonialStatus", "TestimonialNameStyle", "TestimonialFeatureId", "TestimonialFeature",
  "TestimonialRow",
];

describe("EBATT-961 — schema $defs declare the testimonial row", () => {
  it("declares Testimonial once and its properties/required match the row interface in order", () => {
    const keyLines = raw.match(/"Testimonial":/g) ?? [];
    expect(keyLines, `Testimonial key appears ${keyLines.length} times`).toHaveLength(1);

    const def = defs.Testimonial;
    expect(def, "Testimonial missing from $defs").toBeDefined();
    expect(Object.keys(def.properties ?? {})).toEqual(ROW_KEYS);
    expect(def.required).toEqual(ROW_KEYS);
    expect(def.additionalProperties, "Testimonial must be closed").toBe(false);
  });

  it("the vocabulary enums equal the code vocabularies and company_permission is an integer [0,1]", () => {
    const props = defs.Testimonial.properties ?? {};
    expect(props.name_style?.enum).toEqual([...TESTIMONIAL_NAME_STYLES]);
    expect(props.status?.enum).toEqual([...TESTIMONIAL_STATUSES]);
    expect(props.company_permission).toEqual({ type: "integer", enum: [0, 1] });
    expect(props.github_issue_number?.type).toEqual(["integer", "null"]);
    expect(props.features_ticked?.type).toEqual(["string", "null"]);
  });
});

describe("EBATT-961 — generated/types.ts re-exports the owner module", () => {
  it("re-exports all five names and declares no duplicate interface", () => {
    const block = /export type \{([^}]*)\} from "@\/lib\/testimonials\/types";/.exec(
      generatedTypesSource,
    );
    expect(block, "generated/types.ts must re-export from @/lib/testimonials/types").not.toBeNull();
    const reExported = (block?.[1] ?? "")
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    for (const name of RE_EXPORTED) {
      expect(reExported, `${name} must be re-exported`).toContain(name);
    }

    const declaredNames = [...generatedTypesSource.matchAll(/^export (?:interface|type) (\w+)/gm)].map(
      (match) => match[1],
    );
    for (const name of ["TestimonialRow", "TestimonialFeature"]) {
      expect(declaredNames, `${name} must not be declared in generated/types.ts (#646)`).not.toContain(
        name,
      );
    }
  });

  it("canonicalContent is the fixed-key JSON the hash pins", () => {
    expect(canonicalContent("b", "n", ["ieee485"])).toBe(
      '{"body":"b","byline":"n","features_proven":["ieee485"]}',
    );
  });
});
