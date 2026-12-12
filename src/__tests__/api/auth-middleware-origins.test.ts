/**
 * EBATT-682 Sprint 5 (ADR-060): authenticateRequest's Origin branch and its 401/403 messages.
 * Session auth admits an Origin from any host of the Host-resolved tenant (tenantAllowedOrigins) and
 * names the served host (tenantSiteHost) in both messages; an unregistered Host names ebatt.ai and is
 * never echoed. resolveTenant and getCurrentUser are mocked; tenant-hosts runs for real.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import type { TenantConfig } from "@/lib/api/tenant";

vi.mock("@/lib/api/tenant", () => ({ resolveTenant: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({ getCurrentUser: vi.fn() }));

import { resolveTenant } from "@/lib/api/tenant";
import { getCurrentUser } from "@/lib/auth/session";
import { authenticateRequest } from "@/lib/api/auth-middleware";

const UNREGISTERED_HOST = "ra682-unregistered.invalid";
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;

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
  hosts: ["ebatt.ai"],
};

const KERERU_ON_ALIAS: TenantConfig = {
  ...EBATT_TENANT,
  id: "kereru",
  name: "Kereru Power",
  domain: "kereru.example",
  displayName: "Kereru Power",
  corsOrigin: "https://kereru.example",
  cookieDomain: "kereru.example",
  hosts: ["kereru.example", "kr.example"],
  servedHost: "kr.example",
};

const ENV = { DB: {} } as unknown as Parameters<typeof authenticateRequest>[1];

function requestOn(host: string, origin?: string): NextRequest {
  // Set Host explicitly: a NextRequest does not populate Host from its URL, and the #1925
  // localhost-origin rule reads it (#1925).
  const headers: Record<string, string> = { Host: host };
  if (origin) headers.Origin = origin;
  return new NextRequest(`https://${host}/api/v1/projects`, { headers });
}

function setUp(tenant: TenantConfig): void {
  vi.mocked(resolveTenant).mockResolvedValue(tenant);
  vi.mocked(getCurrentUser).mockResolvedValue(null);
}

afterEach(() => {
  vi.clearAllMocks();
});

describe("authenticateRequest — CORS across a tenant's hosts (EBATT-682 S5)", () => {
  it("should admit the alias origin and fall through to session auth (401, not 403)", async () => {
    setUp(KERERU_ON_ALIAS);
    const result = await authenticateRequest(requestOn("kr.example", "https://kr.example"), ENV);
    expect(result.success).toBe(false);
    expect(!result.success && result.status).toBe(HTTP_UNAUTHORIZED);
    expect(getCurrentUser).toHaveBeenCalledTimes(1);
  });

  it("should admit the primary origin on the alias host (401, not 403)", async () => {
    setUp(KERERU_ON_ALIAS);
    const result = await authenticateRequest(requestOn("kr.example", "https://kereru.example"), ENV);
    expect(!result.success && result.status).toBe(HTTP_UNAUTHORIZED);
  });

  it("should refuse a foreign origin with 403 naming the served host, without reading the session", async () => {
    setUp(KERERU_ON_ALIAS);
    const result = await authenticateRequest(requestOn("kr.example", "https://ebatt.ai"), ENV);
    expect(!result.success && result.status).toBe(HTTP_FORBIDDEN);
    expect(!result.success && result.error).toBe(
      "Session authentication is only available from kr.example. Use an API key for programmatic access.",
    );
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  it("should name the served host in the 401 login URL when there is no Origin", async () => {
    setUp(KERERU_ON_ALIAS);
    const result = await authenticateRequest(requestOn("kr.example"), ENV);
    expect(!result.success && result.status).toBe(HTTP_UNAUTHORIZED);
    expect(!result.success && result.error).toContain("https://kr.example/auth/login");
  });

  it("should name ebatt.ai, not the unregistered Host, in the 403 message", async () => {
    setUp(EBATT_TENANT);
    const result = await authenticateRequest(
      requestOn(UNREGISTERED_HOST, `https://${UNREGISTERED_HOST}`), ENV,
    );
    expect(!result.success && result.status).toBe(HTTP_FORBIDDEN);
    expect(!result.success && result.error).toBe(
      "Session authentication is only available from ebatt.ai. Use an API key for programmatic access.",
    );
  });

  it("should name ebatt.ai, not the unregistered Host, in the 401 login URL", async () => {
    setUp(EBATT_TENANT);
    const result = await authenticateRequest(requestOn(UNREGISTERED_HOST), ENV);
    expect(!result.success && result.status).toBe(HTTP_UNAUTHORIZED);
    const message = !result.success ? result.error : "";
    expect(message).toContain("https://ebatt.ai/auth/login");
    expect(message).not.toContain(UNREGISTERED_HOST);
  });

  /**
   * EBATT-682 S6 (A16(b)): origins outside tenantAllowedOrigins are refused before the session is
   * read. "null" is the literal opaque `Origin: null` header; an absent Origin is 401 by design
   * (the case above) and the middleware is not changed (A16(c)).
   */
  const REFUSED_ORIGINS: ReadonlyArray<readonly [string, string, TenantConfig]> = [
    ["ebatt", "https://kereru.example", EBATT_TENANT],
    ["ebatt", "https://kr.example", EBATT_TENANT],
    ["kereru", "http://kr.example", KERERU_ON_ALIAS],
    ["kereru", "https://kr.example:8443", KERERU_ON_ALIAS],
    ["kereru", "https://evil-kr.example", KERERU_ON_ALIAS],
    ["kereru", "https://kr.example.evil.com", KERERU_ON_ALIAS],
    ["kereru", "null", KERERU_ON_ALIAS],
  ];

  it.each(REFUSED_ORIGINS)("should refuse the %s origin %s with 403", async (_label, origin, tenant) => {
    setUp(tenant);
    const result = await authenticateRequest(requestOn("kr.example", origin), ENV);
    expect(!result.success && result.status).toBe(HTTP_FORBIDDEN);
    expect(getCurrentUser).not.toHaveBeenCalled();
  });

  /** #1925: an http://localhost: origin is admitted only on a local request Host, never an alias. */
  it("should refuse an http://localhost: origin on the kr.example alias with 403", async () => {
    setUp(KERERU_ON_ALIAS);
    const result = await authenticateRequest(
      requestOn("kr.example", "http://localhost:3000"), ENV,
    );
    expect(!result.success && result.status).toBe(HTTP_FORBIDDEN);
    expect(getCurrentUser).not.toHaveBeenCalled();
  });
});
