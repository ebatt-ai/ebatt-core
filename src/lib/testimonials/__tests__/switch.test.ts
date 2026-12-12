/**
 * EBATT-966 Sprint 1 — the testimonial switch and the home-tenant gate (SPEC §8.1 cases 1–3).
 * The tenant resolver is mocked: the gate's contract is the exact-string switch, the comparison
 * to DEFAULT_TENANT_ID and the Host header it hands the resolver, not the D1 lookup behind it.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import type { D1Database } from "@/lib/cloudflare-types";

const { resolveTenantFromHost, authenticateRequest } = vi.hoisted(() => ({
  resolveTenantFromHost: vi.fn(),
  authenticateRequest: vi.fn(),
}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  resolveTenantFromHost,
}));

vi.mock("@/lib/api/auth-middleware", () => ({ authenticateRequest }));

import {
  isTestimonialsEnabled,
  isTestimonialsHomeTenant,
  TESTIMONIALS_ENABLED_ENV,
  type TestimonialEnv,
} from "../switch";

const ENV = { DB: {} as D1Database } satisfies TestimonialEnv;
const ORIGINAL = process.env[TESTIMONIALS_ENABLED_ENV];

afterEach(() => {
  resolveTenantFromHost.mockReset();
  authenticateRequest.mockClear();
  if (ORIGINAL === undefined) delete process.env[TESTIMONIALS_ENABLED_ENV];
  else process.env[TESTIMONIALS_ENABLED_ENV] = ORIGINAL;
});

describe("isTestimonialsEnabled", () => {
  it("is true only for the exact string \"true\"", () => {
    for (const value of [undefined, "TRUE", "1", ""]) {
      if (value === undefined) delete process.env[TESTIMONIALS_ENABLED_ENV];
      else process.env[TESTIMONIALS_ENABLED_ENV] = value;
      expect(isTestimonialsEnabled(), `value ${JSON.stringify(value)}`).toBe(false);
    }

    process.env[TESTIMONIALS_ENABLED_ENV] = "true";
    expect(isTestimonialsEnabled()).toBe(true);
  });
});

describe("isTestimonialsHomeTenant", () => {
  it("is true for the resolved ebatt id and false for a branded id", async () => {
    const request = new Request("https://ebatt.ai/", { headers: { Host: "ebatt.ai" } });

    resolveTenantFromHost.mockResolvedValueOnce({ id: "ebatt" });
    await expect(isTestimonialsHomeTenant(request, ENV)).resolves.toBe(true);

    resolveTenantFromHost.mockResolvedValueOnce({ id: "branded" });
    await expect(isTestimonialsHomeTenant(request, ENV)).resolves.toBe(false);
  });

  it("passes the request's Host header to the resolver and never reads a session", async () => {
    const request = new Request("https://acme.example/", {
      headers: { Host: "acme.example" },
    });
    resolveTenantFromHost.mockResolvedValueOnce({ id: "branded" });

    await isTestimonialsHomeTenant(request, ENV);

    expect(resolveTenantFromHost).toHaveBeenCalledTimes(1);
    expect(resolveTenantFromHost).toHaveBeenCalledWith("acme.example", ENV);
    expect(authenticateRequest).not.toHaveBeenCalled();
  });
});
