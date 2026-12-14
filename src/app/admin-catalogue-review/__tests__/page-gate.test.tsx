/**
 * EBATT-714 Sprint 4 — server-side gate matrix for `src/app/admin-catalogue-review/page.tsx`
 * (minimum `admin`, plus operator-staff membership; the same gate the queue API applies).
 *
 * The page is invoked directly, as in `src/__tests__/app/admin-page-gate.test.ts`: with
 * `esbuild.jsx: "automatic"` the return value is a plain React element, so `.type` is asserted with
 * nothing rendered. The REAL `requirePlatformRole` (`@/lib/api/authorization`) and
 * `getCloudflareEnv` run; only `next/navigation`, `next/headers`, the tenant/session/actor
 * helpers and the client component are stubbed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CLOUDFLARE_CONTEXT = Symbol.for("__cloudflare-context__");
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";
const SESSION_COOKIE = "714-cookie";
const LOGIN = "/auth/login?returnTo=%2Fadmin-catalogue-review";
/** Identity-checked: `getSession` must receive this exact binding object. */
const DB_SENTINEL = Object.freeze({});
const RESOLVED_TENANT = "ebatt";

const mocks = vi.hoisted(() => ({
  redirectCalls: [] as string[],
  cookieValue: undefined as string | undefined,
  getSession: vi.fn(),
  resolveTenantFromHost: vi.fn(),
  loadActorContext: vi.fn(),
}));

/** The real redirect()/notFound() never return; a recording stub would pass every denied case. */
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirectCalls.push(url);
    throw new Error(`NEXT_REDIRECT: ${url}`);
  },
  notFound: (): never => {
    const err = new Error(NOT_FOUND_DIGEST) as Error & { digest?: string };
    err.digest = NOT_FOUND_DIGEST;
    throw err;
  },
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (_name: string) =>
      mocks.cookieValue === undefined ? undefined : { value: mocks.cookieValue },
  }),
  headers: async () => new Headers({ host: "ebatt.ai" }),
}));

// EBATT-995 Sprint 5: generateMetadata calls @/lib/seo/metadata, which imports "server-only" and,
// transitively through @/lib/tenant/brand, four more named exports of @/lib/api/tenant. Those
// exports must exist for the module graph to link; the page passes `index: false` with no path,
// so pageMetadata never calls them.
vi.mock("server-only", () => ({}));

vi.mock("@/lib/api/tenant", () => ({
  DEFAULT_TENANT_ID: "ebatt",
  isSafeLogoUrl: () => false,
  tenantBrandFields: () => ({}),
  tenantSiteSettings: () => ({}),
  resolveTenantFromHost: (...args: unknown[]) => mocks.resolveTenantFromHost(...args),
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: (...args: unknown[]) => mocks.getSession(...args),
}));

vi.mock("@/lib/orgs/actor-context", () => ({
  loadActorContext: (...args: unknown[]) => mocks.loadActorContext(...args),
}));

vi.mock("@/app/admin-catalogue-review/CatalogueReviewClient", () => ({
  default: function CatalogueReviewClientMock(): null {
    return null;
  },
}));

import CatalogueReviewClientMock from "@/app/admin-catalogue-review/CatalogueReviewClient";
import CatalogueReviewPage, { generateMetadata } from "@/app/admin-catalogue-review/page";

const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};
const NOT_OPERATOR_ACTOR = { ...OPERATOR_ACTOR, isOperatorStaff: false };

function setCloudflareEnv(env: Record<string, unknown>): void {
  (globalThis as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT] = { env };
}

function sessionOf(role: string): void {
  mocks.cookieValue = SESSION_COOKIE;
  mocks.getSession.mockResolvedValue({ user: { id: "page-user-1", role }, session: {}, tenantId: "t" });
}

beforeEach(() => {
  mocks.redirectCalls.length = 0;
  mocks.cookieValue = undefined;
  mocks.getSession.mockReset();
  mocks.resolveTenantFromHost.mockReset();
  mocks.resolveTenantFromHost.mockResolvedValue({ id: RESOLVED_TENANT });
  mocks.loadActorContext.mockReset();
  mocks.loadActorContext.mockResolvedValue(OPERATOR_ACTOR);
  setCloudflareEnv({ DB: DB_SENTINEL });
});

afterEach(() => {
  delete (globalThis as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT];
});

describe("EBATT-714 /admin-catalogue-review page — server-side gate", () => {
  it("should redirect to login without reading D1 when no session cookie is present", async () => {
    await expect(CatalogueReviewPage()).rejects.toThrow(`NEXT_REDIRECT: ${LOGIN}`);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.redirectCalls).toEqual([LOGIN]);
  });

  it("should redirect to login when getSession cannot resolve the cookie", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockResolvedValue(null);
    await expect(CatalogueReviewPage()).rejects.toThrow(`NEXT_REDIRECT: ${LOGIN}`);
    expect(mocks.getSession).toHaveBeenCalledWith(SESSION_COOKIE, { DB: DB_SENTINEL }, RESOLVED_TENANT);
    expect(mocks.getSession.mock.calls[0][1].DB).toBe(DB_SENTINEL);
  });

  it("should 404 a role below admin, even when the caller is operator staff", async () => {
    sessionOf("user");
    await expect(CatalogueReviewPage()).rejects.toThrow(NOT_FOUND_DIGEST);
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("should 404 an admin outside the operator organisation", async () => {
    sessionOf("admin");
    mocks.loadActorContext.mockResolvedValue(NOT_OPERATOR_ACTOR);
    await expect(CatalogueReviewPage()).rejects.toThrow(NOT_FOUND_DIGEST);
  });

  it("should admit an operator admin and read the actor with the page's DB, user and tenant", async () => {
    sessionOf("admin");
    const element = await CatalogueReviewPage();
    expect(element.type).toBe(CatalogueReviewClientMock);
    expect(mocks.loadActorContext).toHaveBeenCalledWith(DB_SENTINEL, "page-user-1", RESOLVED_TENANT);
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("should admit an operator super_admin (the level is a floor)", async () => {
    sessionOf("super_admin");
    const element = await CatalogueReviewPage();
    expect(element.type).toBe(CatalogueReviewClientMock);
  });

  it("should fail closed when the D1 binding is missing", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    setCloudflareEnv({});
    await expect(CatalogueReviewPage()).rejects.toThrow(/DB binding missing/);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("should keep today's metadata and declare noindex, nofollow with no canonical (EBATT-995)", async () => {
    const metadata = await generateMetadata();
    expect(metadata.title).toBe("Catalogue Review | eBatt.ai");
    expect(metadata.description).toBe("Operator review queue for the catalogue registry.");
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });
});
