/**
 * EBATT-896 Sprint 2 (BS_S3) — the AI tool manifest drops the four vendor-discovery tools on a
 * siteVendorOnly site. Cases 18–22 (SPEC §5). The real module is imported; only `server-only` and
 * the D1 read are stubbed.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";

vi.mock("server-only", () => ({}));

import {
  BASE_TOOLS,
  VENDOR_DISCOVERY_TOOLS,
  enabledToolNames,
  isToolEnabled,
  loadSiteToolAccess,
  siteToolAccessOrClosed,
  type SiteToolAccess,
} from "@/lib/ai/tool-manifest";

const OPERATOR: SiteToolAccess = { kind: "operator" };
const KERERU: SiteToolAccess = { kind: "org", capabilities: ["C1", "C2", "C3", "C5", "C6"] };
const CLOSED: SiteToolAccess = { kind: "closed" };
const WITHOUT_VENDORS = (access: SiteToolAccess): SiteToolAccess => ({ ...access, vendorDiscovery: false });

/** A D1 stub whose single read resolves `row`, or rejects with `error`. */
function fakeDb(row: unknown, error?: Error): { db: D1Database; bind: ReturnType<typeof vi.fn> } {
  const stmt = {
    bind: vi.fn(() => stmt),
    first: vi.fn(async () => {
      if (error) throw error;
      return row;
    }),
  };
  const db = { prepare: vi.fn(() => stmt) } as unknown as D1Database;
  return { db, bind: stmt.bind };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("VENDOR_DISCOVERY_TOOLS", () => {
  it("case 18: vendorDiscovery false refuses exactly the four vendor tools for every access kind", () => {
    for (const access of [OPERATOR, KERERU, CLOSED]) {
      const gated = WITHOUT_VENDORS(access);
      for (const name of VENDOR_DISCOVERY_TOOLS) {
        expect(isToolEnabled(name, gated)).toBe(false);
      }
      const others = BASE_TOOLS.filter((n) => !VENDOR_DISCOVERY_TOOLS.includes(n));
      for (const name of others) {
        expect(isToolEnabled(name, gated)).toBe(true);
      }
    }
    expect(isToolEnabled("estimateSystemCost", WITHOUT_VENDORS(KERERU))).toBe(false);
    expect(isToolEnabled("estimateSystemCost", WITHOUT_VENDORS(OPERATOR))).toBe(true);
  });

  it("case 19: enabledToolNames loses exactly the four when vendorDiscovery is false", () => {
    expect(enabledToolNames(WITHOUT_VENDORS(OPERATOR))).toHaveLength(BASE_TOOLS.length + 1 - 4);
    expect(enabledToolNames(OPERATOR)).toHaveLength(BASE_TOOLS.length + 1);
    for (const name of VENDOR_DISCOVERY_TOOLS) {
      expect(enabledToolNames(WITHOUT_VENDORS(OPERATOR))).not.toContain(name);
    }
  });

  it("case 21: every vendor-discovery name is registered in BASE_TOOLS", () => {
    for (const name of VENDOR_DISCOVERY_TOOLS) {
      expect(BASE_TOOLS).toContain(name);
    }
  });
});

describe("loadSiteToolAccess with site settings", () => {
  const BUSINESS_ROW = {
    owner_org_id: "org_brand",
    kind: "business",
    capabilities: "C1,C3",
    product_name: "RA Brand",
    site_settings: '{"siteVendorOnly":true}',
  };

  it("case 20: attaches vendorDiscovery false only for a branded setting-on site", async () => {
    expect(await loadSiteToolAccess(fakeDb(BUSINESS_ROW).db, "ra-brand")).toEqual({
      kind: "org",
      capabilities: ["C1", "C3"],
      vendorDiscovery: false,
    });

    expect(await loadSiteToolAccess(fakeDb({ ...BUSINESS_ROW, site_settings: null }).db, "ra-brand")).toEqual({
      kind: "org",
      capabilities: ["C1", "C3"],
    });

    expect(await loadSiteToolAccess(fakeDb(BUSINESS_ROW).db, "ebatt")).toEqual({
      kind: "org",
      capabilities: ["C1", "C3"],
    });

    expect(await loadSiteToolAccess(fakeDb({ ...BUSINESS_ROW, product_name: null }).db, "ra-brand")).toEqual({
      kind: "org",
      capabilities: ["C1", "C3"],
    });
  });
});

describe("siteToolAccessOrClosed on a failed read", () => {
  it("case 22: a rejected read withholds the four vendor tools and keeps the rest", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const access = await siteToolAccessOrClosed(fakeDb(null, new Error("D1 down")).db, "ra-brand", "req-9");

    expect(access).toEqual({ kind: "closed", vendorDiscovery: false });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(errorSpy.mock.calls[0][0]))).toEqual({
      event: "site_tool_access_failed", requestId: "req-9", tenantId: "ra-brand", error: "D1 down",
    });
    const enabled = enabledToolNames(access);
    for (const name of VENDOR_DISCOVERY_TOOLS) expect(enabled).not.toContain(name);
    expect(enabled).toContain("calculateIEEE485");
  });

  it("case 22: a successful setting-off read passes through without the key and without logging", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const row = { owner_org_id: "org_brand", kind: "business", capabilities: "C1" };
    const access = await siteToolAccessOrClosed(fakeDb(row).db, "ra-brand", "req-10");

    expect(access).toEqual({ kind: "org", capabilities: ["C1"] });
    expect(errorSpy).not.toHaveBeenCalled();
  });
});
