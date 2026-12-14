/**
 * EBATT-899 Sprint 1 — `/credits` answers 404 on a waived site before it reads a cookie.
 *
 * T1-8 … T1-10 pin SPEC §4.5 / Sprint 1 Phase 3: `getRequestTenantBrand()` then `notFound()` run
 * before `cookies()`, and the default tenant keeps today's session-cookie redirect and client page.
 * `notFound`/`redirect` are throwing stubs like the real Next helpers (see
 * `src/__tests__/app/project-route-gate.test.ts:35-47`).
 */
import type { ReactElement } from "react";
import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  brand: { tenantId: "ebatt", settings: undefined } as {
    tenantId: string;
    settings?: { creditsWaived: boolean };
  },
  cookieValue: "ra899-session" as string | undefined,
  cookiesCalls: 0,
  notFoundCalls: 0,
  redirects: [] as string[],
}));

vi.mock("server-only", () => ({}));

vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirects.push(url);
    const err = new Error(`NEXT_REDIRECT: ${url}`) as Error & { digest?: string };
    err.digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  },
  notFound: (): never => {
    mocks.notFoundCalls += 1;
    const err = new Error("NEXT_NOT_FOUND") as Error & { digest?: string };
    err.digest = "NEXT_NOT_FOUND";
    throw err;
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => {
    mocks.cookiesCalls += 1;
    return {
      get: (_name: string) =>
        mocks.cookieValue === undefined ? undefined : { value: mocks.cookieValue },
    };
  },
}));

vi.mock("@/lib/tenant/brand", () => ({
  getRequestTenantBrand: async () => mocks.brand,
}));

vi.mock("@/app/credits/CreditsPageClient", () => ({
  default: () => null,
}));

import CreditsPage, { generateMetadata } from "@/app/credits/page";
import CreditsPageClient from "@/app/credits/CreditsPageClient";

beforeEach(() => {
  mocks.brand = { tenantId: "ebatt", settings: undefined };
  mocks.cookieValue = "ra899-session";
  mocks.cookiesCalls = 0;
  mocks.notFoundCalls = 0;
  mocks.redirects = [];
});

describe("/credits — EBATT-899 waived site", () => {
  it("T1-8: a waived brand calls notFound() before reading cookies", async () => {
    mocks.brand = { tenantId: "ra-bs-ui", settings: { creditsWaived: true } };

    await expect(CreditsPage()).rejects.toThrow("NEXT_NOT_FOUND");

    expect(mocks.notFoundCalls).toBe(1);
    expect(mocks.cookiesCalls).toBe(0);
    expect(mocks.redirects).toEqual([]);
  });

  it("T1-9: the default brand with a session cookie returns CreditsPageClient", async () => {
    const page = (await CreditsPage()) as ReactElement;

    expect(page.type).toBe(CreditsPageClient);
    expect(mocks.cookiesCalls).toBe(1);
    expect(mocks.redirects).toEqual([]);
  });

  it("T1-10: the default brand without a cookie redirects to login", async () => {
    mocks.cookieValue = undefined;

    await expect(CreditsPage()).rejects.toThrow("NEXT_REDIRECT");

    expect(mocks.redirects).toEqual(["/auth/login?returnTo=%2Fcredits"]);
  });

  it("T1-11: keeps today's title/description and declares noindex, nofollow with no canonical (EBATT-995)", async () => {
    const metadata = await generateMetadata();

    expect(metadata.title).toBe("Buy Credits | eBatt.ai");
    expect(metadata.description).toBe(
      "Purchase report credits to unlock professional IEEE 485 and EN 50272-2 PDF reports and design packages.",
    );
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });
});
