/**
 * EBATT-892 Sprint 1: the pure parser behind `tenants.site_settings` (migration 0125).
 * Rules 1–7 in SPEC §5, the defaults object, the four log events (field only, never text)
 * and the two readers. Imports the module directly — no D1, no server-only, no mock.
 */
import { afterEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  DEFAULT_SITE_SETTINGS,
  DEFAULT_TENANT_ID,
  HOME_TOOL_SLUGS,
  parseSiteSettings,
  siteSettingsOf,
  type SiteSettings,
} from "@/lib/tenant/site-settings";
import { DEFAULT_TENANT_ID as REEXPORTED } from "@/lib/api/tenant";

const ALL_TRUE: SiteSettings = {
  brandedHome: true, homeTagline: "RA tagline", homeTools: HOME_TOOL_SLUGS, siteVendorOnly: true, creditsWaived: true,
  engineeringCharge: true,
};

/** Parses every warning the parser wrote; throws if one is not the structured JSON object. */
function events(warn: MockInstance): Array<Record<string, unknown>> {
  return warn.mock.calls.map((call) => JSON.parse(String(call[0])) as Record<string, unknown>);
}

describe("parseSiteSettings (EBATT-892)", () => {
  let warn: MockInstance;

  afterEach(() => {
    warn.mockRestore();
  });

  function spy(): MockInstance {
    warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    return warn;
  }

  it("1: pins tenant ebatt to the defaults however the column is set, and logs nothing", () => {
    spy();
    const parsed = parseSiteSettings(DEFAULT_TENANT_ID, null, '{"brandedHome":true,"siteVendorOnly":true,"creditsWaived":true}');
    expect(parsed).toEqual(DEFAULT_SITE_SETTINGS);
    expect(warn).not.toHaveBeenCalled();
    expect(REEXPORTED).toBe(DEFAULT_TENANT_ID);
  });

  it("2: an unbranded tenant returns the defaults and logs the event without the stored text", () => {
    const w = spy();
    const raw = '{"brandedHome":true,"secret":"RA-CANARY"}';
    expect(parseSiteSettings("ra-bs-x", null, raw)).toEqual(DEFAULT_SITE_SETTINGS);
    const logged = events(w);
    expect(logged).toEqual([{ event: "site_settings_ignored_unbranded", tenantId: "ra-bs-x" }]);
    expect(JSON.stringify(logged)).not.toContain("RA-CANARY");
    expect(JSON.stringify(logged)).not.toContain("brandedHome");
  });

  it("3: null, undefined and empty on a branded or unbranded tenant return the defaults silently", () => {
    spy();
    for (const tenantId of ["ra-bs-on", "ebatt"]) {
      for (const productName of ["RA BS On", null, undefined]) {
        for (const raw of [null, undefined, ""]) {
          expect(parseSiteSettings(tenantId, productName, raw)).toEqual(DEFAULT_SITE_SETTINGS);
        }
      }
    }
    expect(warn).not.toHaveBeenCalled();
  });

  it.each(["not json", "[]", "null", "3"])("4: %j returns the defaults and logs one parse_failed", (raw) => {
    const w = spy();
    expect(parseSiteSettings("ra-bs-bad", "RA BS Bad", raw)).toEqual(DEFAULT_SITE_SETTINGS);
    const logged = events(w);
    expect(logged).toHaveLength(1);
    expect(logged[0]).toEqual({ event: "site_settings_parse_failed", tenantId: "ra-bs-bad" });
    expect(JSON.stringify(logged)).not.toContain(raw);
  });

  it("5: a wrong flag type takes its default, logs its field only, and leaves a valid sibling", () => {
    const w = spy();
    const parsed = parseSiteSettings(
      "ra-bs-on",
      "RA BS On",
      '{"brandedHome":"yes","siteVendorOnly":0,"creditsWaived":null,"homeTagline":"RA tagline"}',
    );
    expect(parsed).toEqual({
      ...DEFAULT_SITE_SETTINGS, homeTagline: "RA tagline",
    });
    const logged = events(w);
    expect(logged).toEqual([
      { event: "site_settings_value_rejected", tenantId: "ra-bs-on", field: "brandedHome" },
      { event: "site_settings_value_rejected", tenantId: "ra-bs-on", field: "siteVendorOnly" },
      { event: "site_settings_value_rejected", tenantId: "ra-bs-on", field: "creditsWaived" },
    ]);
    expect(JSON.stringify(logged)).not.toContain("yes");
  });

  it("6: an unknown key is ignored by value and logged by name", () => {
    const w = spy();
    expect(parseSiteSettings("ra-bs-on", "RA BS On", '{"bogus":1}')).toEqual(DEFAULT_SITE_SETTINGS);
    expect(events(w)).toEqual([{ event: "site_settings_unknown_key", tenantId: "ra-bs-on", field: "bogus" }]);
  });

  it("7: a tagline is trimmed, length/control/claim bounded, and a non-string rejected by field", () => {
    spy();
    const tagline = (value: unknown): string | null =>
      parseSiteSettings("ra-bs-on", "RA BS On", JSON.stringify({ homeTagline: value })).homeTagline;
    expect(tagline("  RA tagline  ")).toBe("RA tagline");
    expect(tagline("a")).toBe("a");
    expect(tagline("a".repeat(160))).toBe("a".repeat(160));
    expect(tagline("a".repeat(161))).toBeNull();
    expect(tagline("bad\u0001char")).toBeNull();
    expect(tagline("delivered in Minutes and over Weeks")).toBeNull();
    expect(tagline("delivered in minutes")).toBe("delivered in minutes");
    expect(tagline("over weeks")).toBe("over weeks");
    expect(tagline(null)).toBeNull();
    expect(tagline(7)).toBeNull();
    expect(events(warn)).toHaveLength(4);
    for (const event of events(warn)) expect(event.field).toBe("homeTagline");
  });

  it("8: known homeTools are de-duplicated first-seen; bad or empty arrays take the defaults and log", () => {
    spy();
    const tools = (value: unknown): readonly string[] | undefined =>
      parseSiteSettings("ra-bs-on", "RA BS On", JSON.stringify({ homeTools: value })).homeTools;
    expect(tools(["ieee-485-battery-sizing", "dc-system-configurator", "ieee-485-battery-sizing"])).toEqual([
      "ieee-485-battery-sizing", "dc-system-configurator",
    ]);
    expect(tools(undefined)).toEqual(HOME_TOOL_SLUGS);
    expect(events(warn)).toHaveLength(0);
    for (const value of [[], ["bogus"], ["dc-system-configurator", 2], "dc-system-configurator"]) {
      expect(tools(value)).toEqual(HOME_TOOL_SLUGS);
    }
    const logged = events(warn);
    expect(logged).toHaveLength(4);
    for (const event of logged) expect(event).toMatchObject({ event: "site_settings_value_rejected", field: "homeTools" });
  });

  it("9: {} takes the defaults silently; a full valid object returns exactly its six values", () => {
    spy();
    expect(parseSiteSettings("ra-bs-on", "RA BS On", "{}")).toEqual(DEFAULT_SITE_SETTINGS);
    expect(warn).not.toHaveBeenCalled();
    expect(parseSiteSettings("ra-bs-x", "RA BS X", JSON.stringify(ALL_TRUE))).toEqual(ALL_TRUE);
  });

  it("10: DEFAULT_SITE_SETTINGS is frozen and its default homeTools is the HOME_TOOL_SLUGS array", () => {
    expect(Object.isFrozen(DEFAULT_SITE_SETTINGS)).toBe(true);
    expect(DEFAULT_SITE_SETTINGS.homeTools).toBe(HOME_TOOL_SLUGS);
  });

  it("11: siteSettingsOf defaults for null, ebatt and an absent brand; returns a branded tenant's settings", () => {
    expect(siteSettingsOf(null)).toBe(DEFAULT_SITE_SETTINGS);
    expect(siteSettingsOf(undefined)).toBe(DEFAULT_SITE_SETTINGS);
    expect(siteSettingsOf({ tenantId: "ebatt", settings: ALL_TRUE })).toBe(DEFAULT_SITE_SETTINGS);
    expect(siteSettingsOf({ tenantId: "ra-bs-on" })).toBe(DEFAULT_SITE_SETTINGS);
    expect(siteSettingsOf({ tenantId: "ra-bs-on", settings: ALL_TRUE })).toEqual(ALL_TRUE);
  });

  it("12: pins tenant ebatt's engineeringCharge to false however the column is set, and logs nothing (EBATT-894)", () => {
    spy();
    expect(parseSiteSettings(DEFAULT_TENANT_ID, null, '{"engineeringCharge":true}').engineeringCharge).toBe(false);
    expect(parseSiteSettings(DEFAULT_TENANT_ID, "eBatt", '{"engineeringCharge":true}')).toEqual(DEFAULT_SITE_SETTINGS);
    expect(warn).not.toHaveBeenCalled();
  });

  it("13: a branded tenant parses engineeringCharge true, default false for absent keys (EBATT-894)", () => {
    spy();
    expect(parseSiteSettings("ra-bs-on", "RA BS On", '{"engineeringCharge":true}').engineeringCharge).toBe(true);
    expect(parseSiteSettings("ra-bs-on", "RA BS On", "{}").engineeringCharge).toBe(false);
    expect(
      parseSiteSettings("ra-bs-on", "RA BS On", '{"brandedHome":true,"homeTagline":"RA tagline"}').engineeringCharge,
    ).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("14: a non-boolean engineeringCharge takes false and logs its field only (EBATT-894)", () => {
    const w = spy();
    expect(parseSiteSettings("ra-bs-on", "RA BS On", '{"engineeringCharge":"yes"}').engineeringCharge).toBe(false);
    const logged = events(w);
    expect(logged).toEqual([
      { event: "site_settings_value_rejected", tenantId: "ra-bs-on", field: "engineeringCharge" },
    ]);
    expect(JSON.stringify(logged)).not.toContain("yes");
  });

  it("15: an unbranded tenant returns engineeringCharge false however the column is set (EBATT-894)", () => {
    spy();
    expect(parseSiteSettings("ra-bs-unbranded", null, '{"engineeringCharge":true}').engineeringCharge).toBe(false);
    expect(parseSiteSettings("ra-bs-unbranded", undefined, '{"engineeringCharge":true}').engineeringCharge).toBe(false);
  });
});
