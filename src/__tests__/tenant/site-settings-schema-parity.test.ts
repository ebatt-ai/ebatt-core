/**
 * EBATT-892 Sprint 1: schema/definitions.json declares `HomeToolSlug` and `SiteSettings` once and
 * they match the code vocabularies in src/lib/tenant/site-settings.ts. generated/types.ts carries
 * the #646 type-only re-export and declares no duplicate interface.
 *
 * Reads definitions.json with readFileSync + JSON.parse (the quote-parity convention: a TS JSON
 * import would make tsc infer a huge literal type), plus the raw text for the name-once rule.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { DEFAULT_SITE_SETTINGS, HOME_TOOL_SLUGS } from "@/lib/tenant/site-settings";

interface DefinitionDoc {
  $defs: Record<string, {
    type: string;
    enum?: unknown[];
    properties?: Record<string, unknown>;
    required?: string[];
    additionalProperties?: boolean;
  }>;
}

const raw = readFileSync(join(process.cwd(), "schema/definitions.json"), "utf-8");
const doc = JSON.parse(raw) as DefinitionDoc;
const defs = doc.$defs;
const typesSource = readFileSync(join(process.cwd(), "generated/types.ts"), "utf-8");

/** Raw key-line count, so a duplicate JSON key (which JSON.parse collapses) still fails. */
const keyLines = (name: string): number => (raw.match(new RegExp(`"${name}":`, "g")) ?? []).length;

describe("EBATT-892 — schema declares the per-site settings contract", () => {
  it("1: each new $def is declared exactly once", () => {
    expect(keyLines("HomeToolSlug")).toBe(1);
    expect(keyLines("SiteSettings")).toBe(1);
    expect(defs.HomeToolSlug).toBeDefined();
    expect(defs.SiteSettings).toBeDefined();
  });

  it("2: HomeToolSlug is a string enum equal to HOME_TOOL_SLUGS", () => {
    expect(defs.HomeToolSlug.type).toBe("string");
    expect(defs.HomeToolSlug.enum).toEqual([...HOME_TOOL_SLUGS]);
  });

  it("3: SiteSettings properties and required list equal Object.keys(DEFAULT_SITE_SETTINGS)", () => {
    const keys = Object.keys(DEFAULT_SITE_SETTINGS);
    expect(Object.keys(defs.SiteSettings.properties ?? {})).toEqual(keys);
    expect(defs.SiteSettings.required).toEqual(keys);
    expect(defs.SiteSettings.additionalProperties).toBe(false);
  });

  it("4: homeTagline is nullable and homeTools references HomeToolSlug", () => {
    expect(defs.SiteSettings.properties).toMatchObject({
      brandedHome: { type: "boolean" },
      homeTagline: { type: ["string", "null"] },
      homeTools: { type: "array", items: { $ref: "#/$defs/HomeToolSlug" } },
      siteVendorOnly: { type: "boolean" },
      creditsWaived: { type: "boolean" },
      engineeringCharge: { type: "boolean" },
    });
  });

  it("5: generated/types.ts re-exports both types and declares no SiteSettings interface", () => {
    expect(typesSource).toContain(
      'export type { HomeToolSlug, SiteSettings } from "@/lib/tenant/site-settings";',
    );
    expect(typesSource).not.toMatch(/interface\s+SiteSettings/);
    expect(typesSource).not.toMatch(/interface\s+HomeToolSlug/);
  });
});
