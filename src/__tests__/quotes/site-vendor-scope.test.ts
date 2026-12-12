/**
 * EBATT-896 (BS_S3) Sprint 1, cases 1–5: the site-vendor-only scope module.
 *
 * The module is imported for real (no mock): the refusal predicate, the 409 envelope and the
 * D1-backed id loader. Route wiring is cases 6–10 in site-vendor-only-routes.test.ts.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";
import type { RoutingDecision } from "@/lib/quotes/routing";
import {
  DEFAULT_SITE_SETTINGS,
  type SiteSettings,
} from "@/lib/tenant/site-settings";
import {
  MAX_SITE_VENDOR_IDS,
  SITE_VENDOR_REFUSAL_MESSAGE,
  loadSiteVendorManufacturerIds,
  siteVendorOnlyRefusal,
  siteVendorRefusalResponse,
  siteVendorScope,
} from "@/lib/quotes/site-vendor-scope";

/** A settings object with only the given overrides. */
function settings(overrides: Partial<SiteSettings> = {}): SiteSettings {
  return { ...DEFAULT_SITE_SETTINGS, ...overrides };
}

const OWNER_DECISION: RoutingDecision = {
  mode: "owner_only",
  inviteeOrgId: "org_owner",
  reason: "site_owner",
};
const PLATFORM_DECISION: RoutingDecision = {
  mode: "platform",
  inviteeOrgId: null,
  reason: null,
};
const PUBLISHER_DECISION: RoutingDecision = {
  mode: "publisher_routed",
  inviteeOrgId: "org_publisher",
  reason: "selected_publisher",
};
const OWNER_WITHOUT_INVITEE: RoutingDecision = {
  mode: "owner_only",
  inviteeOrgId: null,
  reason: "site_owner",
};

/**
 * A D1 stub whose one statement resolves `all` with the given value; records prepare/bind.
 * `all` is the last call's promise so a rejected read can be asserted.
 */
function stubDb(all: ReturnType<typeof vi.fn>) {
  const bind = vi.fn();
  const statement = { bind, all };
  bind.mockReturnValue(statement);
  const prepare = vi.fn().mockReturnValue(statement);
  const db = { prepare } as unknown as D1Database;
  return { db, prepare, bind, all };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("EBATT-896 case 1 — siteVendorOnlyRefusal truth table", () => {
  it.each([
    ["setting on, owner-routed", true, OWNER_DECISION, false],
    ["setting on, platform", true, PLATFORM_DECISION, true],
    ["setting on, publisher-routed", true, PUBLISHER_DECISION, true],
    ["setting on, owner without invitee", true, OWNER_WITHOUT_INVITEE, true],
    ["setting off, owner-routed", false, OWNER_DECISION, false],
    ["setting off, platform", false, PLATFORM_DECISION, false],
    ["setting off, publisher-routed", false, PUBLISHER_DECISION, false],
    ["setting off, owner without invitee", false, OWNER_WITHOUT_INVITEE, false],
  ])("%s", (_label, siteVendorOnly, decision, expected) => {
    expect(siteVendorOnlyRefusal(settings({ siteVendorOnly }), decision)).toBe(expected);
  });

  it("refuses in exactly three of the eight rows", () => {
    const decisions = [OWNER_DECISION, PLATFORM_DECISION, PUBLISHER_DECISION, OWNER_WITHOUT_INVITEE];
    const refusals = [true, false].flatMap((siteVendorOnly) =>
      decisions.map((decision) => siteVendorOnlyRefusal(settings({ siteVendorOnly }), decision)),
    );
    expect(refusals.filter(Boolean)).toHaveLength(3);
  });
});

describe("EBATT-896 case 2 — siteVendorRefusalResponse", () => {
  it("returns the 409 S-13 envelope and one structured log line", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});

    const response = siteVendorRefusalResponse("req-1", "kereru", "submit");
    expect(response.status).toBe(409);

    const body = (await response.json()) as {
      success: boolean;
      error: { type: string; message: string; details?: Record<string, unknown> };
    };
    expect(body.success).toBe(false);
    expect(body.error.type).toBe("validation_error");
    expect(body.error.message).toBe(SITE_VENDOR_REFUSAL_MESSAGE);
    expect(body.error.details).toEqual({ reason: "site_vendor_only" });

    expect(warn).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(warn.mock.calls[0][0]))).toEqual({
      event: "site_vendor_only_refused",
      requestId: "req-1",
      tenantId: "kereru",
      path: "submit",
    });
  });
});

describe("EBATT-896 case 3 — loadSiteVendorManufacturerIds", () => {
  it("binds the site id once and queries the active owner org with LIMIT 90", async () => {
    const { db, prepare, bind } = stubDb(
      vi.fn().mockResolvedValue({ results: [{ id: 7 }, { id: "9" }] }),
    );

    await expect(loadSiteVendorManufacturerIds(db, "brand")).resolves.toEqual([7, 9]);

    expect(prepare).toHaveBeenCalledTimes(1);
    const sql = String(prepare.mock.calls[0][0]);
    expect(sql).toContain("FROM manufacturers m");
    expect(sql).toContain("JOIN tenants t ON t.owner_org_id = m.org_id");
    expect(sql).toContain("JOIN organisations o ON o.id = t.owner_org_id AND o.status = 'active'");
    expect(sql).toContain(`LIMIT ${MAX_SITE_VENDOR_IDS}`);
    expect(MAX_SITE_VENDOR_IDS).toBe(90);
    expect(bind).toHaveBeenCalledTimes(1);
    expect(bind).toHaveBeenCalledWith("brand");
  });

  it("maps an undefined result list to an empty array", async () => {
    const { db } = stubDb(vi.fn().mockResolvedValue({}));
    await expect(loadSiteVendorManufacturerIds(db, "brand")).resolves.toEqual([]);
  });

  it("propagates a rejected all()", async () => {
    const { db } = stubDb(vi.fn().mockRejectedValue(new Error("D1 down")));
    await expect(loadSiteVendorManufacturerIds(db, "brand")).rejects.toThrow("D1 down");
  });
});

describe("EBATT-896 case 4 — siteVendorScope", () => {
  it("reads nothing when the tenant carries no settings", async () => {
    const { db, prepare } = stubDb(vi.fn());
    await expect(siteVendorScope(db, { id: "brand" })).resolves.toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("reads nothing when the settings are the defaults", async () => {
    const { db, prepare } = stubDb(vi.fn());
    await expect(
      siteVendorScope(db, { id: "brand", siteSettings: settings() }),
    ).resolves.toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("pins ebatt to the defaults even with the setting stored as true", async () => {
    const { db, prepare } = stubDb(vi.fn());
    await expect(
      siteVendorScope(db, { id: "ebatt", siteSettings: settings({ siteVendorOnly: true }) }),
    ).resolves.toBeNull();
    expect(prepare).not.toHaveBeenCalled();
  });

  it("loads the site's ids for a branded tenant with the setting on", async () => {
    const { db, prepare } = stubDb(vi.fn().mockResolvedValue({ results: [{ id: 7 }] }));
    await expect(
      siteVendorScope(db, { id: "brand", siteSettings: settings({ siteVendorOnly: true }) }),
    ).resolves.toEqual([7]);
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});

describe("EBATT-896 case 5 — the refusal copy", () => {
  it("names no price and no tenant", () => {
    expect(SITE_VENDOR_REFUSAL_MESSAGE.toLowerCase()).not.toContain("free");
    expect(SITE_VENDOR_REFUSAL_MESSAGE.toLowerCase()).not.toContain("kereru");
    expect(SITE_VENDOR_REFUSAL_MESSAGE.toLowerCase()).not.toContain("ebatt");
  });
});
