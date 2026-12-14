/**
 * EBATT-998 Sprint 2 §5 tests 6–8 and amendment A1: the robots.txt route's body, its
 * Content-Signal header and body line, and the three origin cases.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RequestTenantBrand } from "@/lib/tenant/brand";

const mocks = vi.hoisted(() => ({ brand: null as unknown as RequestTenantBrand }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/tenant/brand", () => ({ getRequestTenantBrand: async () => mocks.brand }));

import { GET } from "@/app/robots.txt/route";
import { ROBOTS_DISALLOW_PREFIXES } from "@/lib/seo/routes";

const DEFAULT_BRAND: RequestTenantBrand = {
  tenantId: "ebatt",
  displayName: "eBatt.ai",
  productName: null,
  logoUrl: null,
  primaryColorHex: null,
  origin: "https://ebatt.ai",
};
const TENANT_BRAND: RequestTenantBrand = {
  tenantId: "kereru",
  displayName: "Kereru",
  productName: "Kereru Battery",
  logoUrl: null,
  primaryColorHex: null,
  origin: "https://kereru.example",
};
const TENANT_NO_ORIGIN: RequestTenantBrand = { ...TENANT_BRAND, origin: null };

const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=no";
const CONTENT_SIGNAL_LINE = `Content-Signal: ${CONTENT_SIGNAL}`;
const DISALLOW_LINES = ROBOTS_DISALLOW_PREFIXES.map((prefix) => `Disallow: ${prefix}`);

beforeEach(() => {
  mocks.brand = DEFAULT_BRAND;
});

describe("GET /robots.txt (EBATT-998)", () => {
  it("should serve the default host's rules, with Content-Signal in the header and the body (case 6, A1)", async () => {
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(response.headers.get("content-signal")).toBe(CONTENT_SIGNAL);

    const lines = (await response.text()).trimEnd().split("\n");
    expect(lines[0]).toBe("User-agent: *");
    expect(lines[1]).toBe(CONTENT_SIGNAL_LINE);
    expect(lines.filter((line) => line.startsWith("Disallow:"))).toEqual(DISALLOW_LINES);
    expect(lines).toContain("Sitemap: https://ebatt.ai/sitemap.xml");
  });

  it("should name the tenant's own sitemap and no eBatt URL (case 7, A1)", async () => {
    mocks.brand = TENANT_BRAND;
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-signal")).toBe(CONTENT_SIGNAL);

    const lines = (await response.text()).trimEnd().split("\n");
    expect(lines[0]).toBe("User-agent: *");
    expect(lines[1]).toBe(CONTENT_SIGNAL_LINE);
    expect(lines).toContain("Sitemap: https://kereru.example/sitemap.xml");
    expect(lines.join("\n")).not.toContain("ebatt.ai");
  });

  it("should keep the rules and Content-Signal but omit Sitemap when the tenant has no origin (case 8, A1)", async () => {
    mocks.brand = TENANT_NO_ORIGIN;
    const response = await GET();
    expect(response.status).toBe(200);
    expect(response.headers.get("content-signal")).toBe(CONTENT_SIGNAL);
    const lines = (await response.text()).trimEnd().split("\n");
    expect(lines.filter((line) => line.startsWith("Disallow:"))).toEqual(DISALLOW_LINES);
    expect(lines).toContain(CONTENT_SIGNAL_LINE);
    expect(lines.some((line) => line.startsWith("Sitemap:"))).toBe(false);
    expect(lines.join("\n")).not.toContain("ebatt.ai");
  });
});
