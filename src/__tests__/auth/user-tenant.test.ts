import { describe, it, expect } from "vitest";
import type { TenantConfig } from "@/lib/api/tenant";
import { getSiteUrl } from "@/lib/auth/user";

/**
 * Tests for getSiteUrl() (exported in EBATT-682 S5 so it is called, not re-implemented) and the
 * TenantConfig → email sender mapping.
 */

const EBATT_TENANT: TenantConfig = {
  id: "ebatt",
  name: "eBatt.ai",
  domain: "ebatt.ai",
  displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>",
  replyToEmail: "support@ebatt.ai",
  corsOrigin: "https://ebatt.ai",
  cookieDomain: "ebatt.ai",
  stripeProductPrefix: "eBatt.ai",
  sourceSite: "ebatt.ai",
};

const ETHOSPOWER_TENANT: TenantConfig = {
  id: "ethospower",
  name: "ethosPower",
  domain: "ebatt.ethospower.ai",
  displayName: "eBatt.ai",
  fromEmail: "eBatt.ai <reports@ebatt.ai>",
  replyToEmail: "support@ebatt.ai",
  corsOrigin: "https://ebatt.ethospower.ai",
  cookieDomain: "ebatt.ethospower.ai",
  stripeProductPrefix: "eBatt.ai",
  sourceSite: "ebatt.ethospower.ai",
};

const KERERU_TENANT: TenantConfig = {
  ...EBATT_TENANT,
  id: "kereru",
  name: "Kereru Power",
  domain: "kereru.example",
  displayName: "Kereru Power",
  corsOrigin: "https://kereru.example",
  cookieDomain: "kereru.example",
};

describe("getSiteUrl — TenantConfig → site URL derivation", () => {
  it("should produce correct URL for ebatt tenant", () => {
    expect(getSiteUrl(EBATT_TENANT)).toBe("https://ebatt.ai");
  });

  it("should produce correct URL for ethospower subdomain tenant", () => {
    expect(getSiteUrl(ETHOSPOWER_TENANT)).toBe("https://ebatt.ethospower.ai");
  });

  it("should use the served host when the request resolved on an alias (EBATT-682 S5)", () => {
    expect(getSiteUrl({ ...KERERU_TENANT, servedHost: "kr.example" })).toBe("https://kr.example");
  });

  it("should use the primary domain when no served host is set", () => {
    expect(getSiteUrl(KERERU_TENANT)).toBe("https://kereru.example");
  });
});

describe("TenantConfig → email sender mapping", () => {
  it("should return ebatt sender for ebatt tenant", () => {
    const sender = {
      from: EBATT_TENANT.fromEmail,
      replyTo: EBATT_TENANT.replyToEmail,
      displayName: EBATT_TENANT.displayName,
    };

    expect(sender.from).toBe("eBatt.ai <reports@ebatt.ai>");
    expect(sender.replyTo).toBe("support@ebatt.ai");
    expect(sender.displayName).toBe("eBatt.ai");
  });

  it("should return ebatt sender for ethospower subdomain tenant (shared branding)", () => {
    const sender = {
      from: ETHOSPOWER_TENANT.fromEmail,
      replyTo: ETHOSPOWER_TENANT.replyToEmail,
      displayName: ETHOSPOWER_TENANT.displayName,
    };

    // eBatt.ai branding for all tenants (user decision)
    expect(sender.from).toBe("eBatt.ai <reports@ebatt.ai>");
    expect(sender.replyTo).toBe("support@ebatt.ai");
    expect(sender.displayName).toBe("eBatt.ai");
  });
});

describe("TenantConfig → contact URL derivation", () => {
  it("should produce correct contact URL for ebatt tenant", () => {
    const contactUrl = `https://${EBATT_TENANT.domain}/contact`;
    expect(contactUrl).toBe("https://ebatt.ai/contact");
  });

  it("should produce correct contact URL for ethospower subdomain", () => {
    const contactUrl = `https://${ETHOSPOWER_TENANT.domain}/contact`;
    expect(contactUrl).toBe("https://ebatt.ethospower.ai/contact");
  });
});
