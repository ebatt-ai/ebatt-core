import { afterEach, describe, it, expect, vi } from "vitest";
import {
  CATALOG_SCOPES,
  isSafeBrandColor,
  isSafeLogoUrl,
  resolveTenantById,
  resolveTenantFromHost,
  tenantBrandFields,
  tenantCatalogScope,
  tenantSiteSettings,
  type TenantConfig,
} from "@/lib/api/tenant";
import { DEFAULT_SITE_SETTINGS, HOME_TOOL_SLUGS, type SiteSettings } from "@/lib/tenant/site-settings";

// EBATT-585 Sprint 1: 0081 branding columns, read only through validated accessors.

function createMockDB(rows: Record<string, unknown>[] = []) {
  return {
    prepare: vi.fn().mockReturnValue({
      bind: vi.fn().mockReturnValue({
        first: vi.fn().mockResolvedValue(rows[0] || null),
      }),
    }),
  };
}

function createMockKV(cache: Record<string, unknown> = {}) {
  return {
    get: vi.fn().mockImplementation(async (key: string) => cache[key] || null),
    put: vi.fn().mockResolvedValue(undefined),
  };
}

// Pre-0081 shape: the 10 original columns + is_active.
const PRE_0081_ROW = {
  id: "kereru",
  name: "Kereru Power",
  domain: "kereru.example",
  display_name: "Kereru Power",
  from_email: "Kereru Power <reports@ebatt.ai>",
  reply_to_email: "support@ebatt.ai",
  cors_origin: "https://kereru.example",
  cookie_domain: "kereru.example",
  stripe_product_prefix: "Kereru Power",
  source_site: "kereru.example",
  is_active: 1,
};

// Old-shape KV JSON written before 0081 (the 10 original keys only).
const OLD_SHAPE: TenantConfig = {
  id: "ethospower",
  name: "ethosPower",
  domain: "ethospower.ai",
  displayName: "ethosPower.ai",
  fromEmail: "ethosPower.ai <reports@ethospower.ai>",
  replyToEmail: "support@ethospower.ai",
  corsOrigin: "https://ethospower.ai",
  cookieDomain: "ethospower.ai",
  stripeProductPrefix: "ethosPower.ai",
  sourceSite: "ethospower.ai",
};

const NO_BRAND = { logoUrl: null, primaryColorHex: null, productName: null };

async function resolveRow(row: Record<string, unknown>): Promise<TenantConfig> {
  return resolveTenantById("kereru", { DB: createMockDB([row]) as any });
}

describe("tenant branding accessors (EBATT-585)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should carry all four columns when the D1 row has them set", async () => {
    const tenant = await resolveRow({
      ...PRE_0081_ROW,
      logo_url: "/tenants/kereru/logo.svg",
      primary_color_hex: "#2f6f5e",
      product_name: "P",
      catalog_scope: "tenant_only",
    });
    expect(tenant.logoUrl).toBe("/tenants/kereru/logo.svg");
    expect(tenant.primaryColorHex).toBe("#2f6f5e");
    expect(tenant.productName).toBe("P");
    expect(tenant.catalogScope).toBe("tenant_only");
  });

  it("should return defaults when the D1 row predates 0081", async () => {
    const tenant = await resolveRow(PRE_0081_ROW);
    expect(tenantBrandFields(tenant)).toEqual(NO_BRAND);
    expect(tenantCatalogScope(tenant)).toBe("tenant_plus_global");
  });

  it("should map an unknown catalog_scope to tenant_plus_global", async () => {
    const tenant = await resolveRow({ ...PRE_0081_ROW, catalog_scope: "bogus" });
    expect(tenantCatalogScope(tenant)).toBe("tenant_plus_global");
  });

  it.each(CATALOG_SCOPES)("should round-trip catalog_scope %s", async (scope) => {
    const tenant = await resolveRow({ ...PRE_0081_ROW, catalog_scope: scope });
    expect(tenantCatalogScope(tenant)).toBe(scope);
  });

  it("should return defaults when KV holds old-shape TenantConfig JSON", async () => {
    const db = createMockDB();
    const kv = createMockKV({ "tenant:ethospower.ai": OLD_SHAPE });
    const tenant = await resolveTenantFromHost("ethospower.ai", { DB: db as any, AI_CACHE: kv as any });
    expect(db.prepare).not.toHaveBeenCalled();
    expect(tenantBrandFields(tenant)).toEqual(NO_BRAND);
    expect(tenantCatalogScope(tenant)).toBe("tenant_plus_global");
  });

  it.each(["#123456", "#abcdef", "#ABCDEF"])("should accept brand colour %s", (value) => {
    expect(isSafeBrandColor(value)).toBe(true);
  });

  it.each(["#12345", "#1234567", "123456", "red", "#123456;background:url(x)", ""])(
    "should reject brand colour %j",
    (value) => {
      expect(isSafeBrandColor(value)).toBe(false);
    },
  );

  it.each(["/tenants/kereru/logo.svg", "/icons/icon-192x192.png", "https://cdn.example.com/l.svg"])(
    "should accept logo URL %s",
    (value) => {
      expect(isSafeLogoUrl(value)).toBe(true);
    },
  );

  it.each([
    "//evil.example/x.svg",
    "/\\evil.example",
    "javascript:alert(1)",
    "data:image/svg+xml,<svg/>",
    "http://example.com/l.png",
    "/a b.svg",
    "",
  ])("should reject logo URL %j", (value) => {
    expect(isSafeLogoUrl(value)).toBe(false);
  });

  it("should null an unsafe colour and log the field without the value", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const fields = tenantBrandFields({
      ...OLD_SHAPE,
      primaryColorHex: "#123456;background:url(x)",
      logoUrl: "/icons/icon-192x192.png",
    });
    expect(fields.primaryColorHex).toBeNull();
    expect(fields.logoUrl).toBe("/icons/icon-192x192.png");
    expect(warn).toHaveBeenCalledTimes(1);
    const logged = String(warn.mock.calls[0][0]);
    expect(logged).toContain("tenant_brand_value_rejected");
    expect(logged).toContain('"field":"primary_color_hex"');
    expect(logged).not.toContain("background:url(x)");
  });

  it("should trim productName and null it when whitespace-only", () => {
    expect(tenantBrandFields({ ...OLD_SHAPE, productName: "   " }).productName).toBeNull();
    expect(tenantBrandFields({ ...OLD_SHAPE, productName: "  RA PW  " }).productName).toBe("RA PW");
  });

  it("should carry default brand fields in the hard-coded fallback when D1 has no row", async () => {
    const tenant = await resolveTenantById("ebatt", { DB: createMockDB([]) as any });
    expect(tenant).toMatchObject({
      id: "ebatt",
      ...NO_BRAND,
      catalogScope: "tenant_plus_global",
      siteSettings: DEFAULT_SITE_SETTINGS,
    });
  });
});

// EBATT-892: the site_settings column (migration 0125) reaches TenantConfig and its one reader.
describe("per-site settings read path (EBATT-892)", () => {
  const BRANDED_ROW = { ...PRE_0081_ROW, id: "ra-bs-on", domain: "ra-bs-on.test", product_name: "RA BS On" };
  const ALL_TRUE: SiteSettings = {
    brandedHome: true, homeTagline: "RA tagline", homeTools: HOME_TOOL_SLUGS, siteVendorOnly: true, creditsWaived: true,
    engineeringCharge: true,
  };

  it("12: maps a row's site_settings into TenantConfig.siteSettings; NULL takes the defaults", async () => {
    const parsed = await resolveRow({ ...BRANDED_ROW, site_settings: '{"brandedHome":true,"creditsWaived":true}' });
    expect(parsed.siteSettings).toEqual({ ...DEFAULT_SITE_SETTINGS, brandedHome: true, creditsWaived: true });
    const empty = await resolveRow({ ...BRANDED_ROW, site_settings: null });
    expect(empty.siteSettings).toEqual(DEFAULT_SITE_SETTINGS);
    const absent = await resolveRow(BRANDED_ROW);
    expect(absent.siteSettings).toEqual(DEFAULT_SITE_SETTINGS);
  });

  it("13: an old-shape TenantConfig with no siteSettings reads the defaults", () => {
    expect(tenantSiteSettings(OLD_SHAPE)).toBe(DEFAULT_SITE_SETTINGS);
  });

  it("14: a cached ebatt TenantConfig carrying settings still reads the defaults (rule 1 at read time)", () => {
    expect(tenantSiteSettings({ ...OLD_SHAPE, id: "ebatt", siteSettings: ALL_TRUE })).toBe(DEFAULT_SITE_SETTINGS);
  });
});
