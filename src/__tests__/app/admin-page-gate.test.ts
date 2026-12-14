/**
 * EBATT-566 Sprint 3 (#1291) — server-side gate matrix for the admin shells
 * `src/app/admin-13/page.tsx` (minimum `admin`) and
 * `src/app/admin-atlas-7/page.tsx` (minimum `super_admin`).
 *
 * Each page decides before any shell renders: no `ebatt_session` cookie, or one
 * `getSession()` cannot resolve → login redirect with `returnTo`; a role below
 * the threshold of the API the page fronts → `notFound()`. The pages are invoked
 * directly, as in `src/__tests__/expert/reply-page-gate.test.ts`: with
 * `esbuild.jsx: "automatic"` the return value is a plain React element, so
 * `.type` is asserted with nothing rendered.
 *
 * The REAL `requireRole` (`@/lib/api/authorization`) and `getCloudflareEnv`
 * (`@/lib/cloudflare-env`) run. The admit lists below are explicit literals,
 * never derived from `ROLE_HIERARCHY`, so a changed threshold fails this suite.
 *
 * EBATT-584 (#1301): `getSession()` is also filtered by the tenant the Host
 * header resolves to (`resolveTenantFromHost`, mocked here), so a session of
 * another tenant gets the login redirect — see the "tenant filter" block.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { UserRole } from "@/lib/auth/types";

const CLOUDFLARE_CONTEXT = Symbol.for("__cloudflare-context__");
const NOT_FOUND_DIGEST = "NEXT_HTTP_ERROR_FALLBACK;404";
const SESSION_COOKIE = "566-cookie";
/** Identity-checked: `getSession` must receive this exact binding object. */
const DB_SENTINEL = Object.freeze({});
/** EBATT-584: identity-checked KV binding handed to the tenant resolver. */
const KV_SENTINEL = Object.freeze({});
/** What the resolver stub returns by default — the tenant `localhost` and `ebatt.ai` map to. */
const RESOLVED_TENANT = "ebatt";
const OTHER_TENANT = "ethospower";
const ALL_ROLES: UserRole[] = ["recipient", "user", "expert", "admin", "super_admin"];

/**
 * Hoisted so the `vi.mock` factories below (which vitest lifts above the
 * imports) can close over them without a TDZ error.
 */
const mocks = vi.hoisted(() => ({
  redirectCalls: [] as string[],
  /** `undefined` models "no ebatt_session cookie present". */
  cookieValue: undefined as string | undefined,
  /** `undefined` models a request with no Host header. */
  host: undefined as string | undefined,
  getSession: vi.fn(),
  resolveTenantFromHost: vi.fn(),
  loadActorContext: vi.fn(),
}));

/**
 * The real `redirect()` / `notFound()` NEVER return — they throw errors the
 * framework turns into a 307 / 404. Stubs that only recorded the call would let
 * the page fall through to the client render, and every denied case would pass
 * vacuously.
 */
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirectCalls.push(url);
    const err = new Error(`NEXT_REDIRECT: ${url}`) as Error & { digest?: string };
    err.digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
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
  headers: async () => new Headers(mocks.host === undefined ? {} : { host: mocks.host }),
}));

// EBATT-995 Sprint 5: both pages' generateMetadata calls @/lib/seo/metadata, which imports
// "server-only" and, transitively through @/lib/tenant/brand, four more named exports of
// @/lib/api/tenant. Those exports must exist for the module graph to link; the pages pass
// `index: false` with no path, so pageMetadata never calls them.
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

// EBATT-657 (D2/A7): the /admin-atlas-7 page reads the operator-org fact. Mocked so
// the page test never runs a real D1 read against the DB_SENTINEL binding.
vi.mock("@/lib/orgs/actor-context", () => ({
  loadActorContext: (...args: unknown[]) => mocks.loadActorContext(...args),
}));

/** Sentinels for the client components, so `.type` identifies the rendered branch. */
vi.mock("@/app/admin-13/AdminDashboardClient", () => ({
  default: function AdminDashboardClientMock(): null {
    return null;
  },
}));

vi.mock("@/app/admin-atlas-7/AtlasReviewClient", () => ({
  default: function AtlasReviewClientMock(): null {
    return null;
  },
}));

import AdminDashboardClientMock from "@/app/admin-13/AdminDashboardClient";
import AtlasReviewClientMock from "@/app/admin-atlas-7/AtlasReviewClient";
import AdminPage, { generateMetadata as adminMetadata } from "@/app/admin-13/page";
import AtlasReviewPage, { generateMetadata as atlasMetadata } from "@/app/admin-atlas-7/page";

/** EBATT-657: the neutral operator ActorContext the page's guard reads. */
const OPERATOR_ACTOR = {
  org: null,
  membershipRole: null,
  projectAccess: null,
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: true,
};

interface PageRow {
  name: string;
  Page: () => Promise<React.ReactElement>;
  Sentinel: unknown;
  login: string;
  admits: UserRole[];
}

const PAGES: PageRow[] = [
  {
    name: "/admin-13",
    Page: AdminPage,
    Sentinel: AdminDashboardClientMock,
    login: "/auth/login?returnTo=%2Fadmin-13",
    admits: ["admin", "super_admin"],
  },
  {
    name: "/admin-atlas-7",
    Page: AtlasReviewPage,
    Sentinel: AtlasReviewClientMock,
    login: "/auth/login?returnTo=%2Fadmin-atlas-7",
    admits: ["super_admin"],
  },
];

function setCloudflareEnv(env: Record<string, unknown>): void {
  (globalThis as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT] = { env };
}

beforeEach(() => {
  mocks.redirectCalls.length = 0;
  mocks.cookieValue = undefined;
  mocks.host = "ebatt.ai";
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

describe.each(PAGES)("EBATT-566 $name page — server-side gate", ({ Page, Sentinel, login, admits }) => {
  it("should redirect to login without reading D1 when no session cookie is present", async () => {
    await expect(Page()).rejects.toThrow(`NEXT_REDIRECT: ${login}`);
    expect(mocks.getSession).not.toHaveBeenCalled();
    expect(mocks.redirectCalls).toEqual([login]);
  });

  it("should redirect to login when getSession cannot resolve the cookie", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockResolvedValue(null);
    await expect(Page()).rejects.toThrow(`NEXT_REDIRECT: ${login}`);
    expect(mocks.getSession).toHaveBeenCalledWith(SESSION_COOKIE, { DB: DB_SENTINEL }, RESOLVED_TENANT);
    expect(mocks.getSession.mock.calls[0][1].DB).toBe(DB_SENTINEL);
  });

  it.each(ALL_ROLES)("should admit or 404 role %s per the explicit admit list", async (role) => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockResolvedValue({ user: { id: "page-user-1", role }, session: {}, tenantId: "t" });
    if (admits.includes(role)) {
      const element = await Page();
      expect(element.type).toBe(Sentinel);
    } else {
      await expect(Page()).rejects.toThrow(NOT_FOUND_DIGEST);
    }
    expect(mocks.redirectCalls).toEqual([]);
  });

  it("should fail closed when the D1 binding is missing", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    setCloudflareEnv({});
    await expect(Page()).rejects.toThrow(/DB binding missing/);
    expect(mocks.getSession).not.toHaveBeenCalled();
  });
});

type SessionStub = (
  _id: string,
  _env: unknown,
  expectedTenantId?: string,
) => Promise<
  | {
      user: { id: string; role: UserRole };
      session: Record<string, never>;
      tenantId: string;
    }
  | null
>;

/**
 * EBATT-584 (#1301). This getSession() stand-in models the real query
 * (src/lib/auth/session.ts:74,101,132): the `s.tenant_id = ?` clause applies only
 * when a truthy expectedTenantId is passed. A page that drops the tenant argument
 * therefore admits the other tenant's super_admin, and these cases fail.
 */
function sessionOf(sessionTenant: string, role: UserRole): SessionStub {
  return async (_id, _env, expectedTenantId) =>
    !expectedTenantId || expectedTenantId === sessionTenant
      ? { user: { id: "page-user-1", role }, session: {}, tenantId: sessionTenant }
      : null;
}

describe.each(PAGES)("EBATT-584 $name page — tenant filter", ({ Page, Sentinel, login, admits }) => {
  it("should resolve the tenant from the Host header with the page's D1 and KV bindings", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    setCloudflareEnv({ DB: DB_SENTINEL, AI_CACHE: KV_SENTINEL });
    mocks.getSession.mockImplementation(sessionOf(RESOLVED_TENANT, admits[0]));
    const element = await Page();
    expect(element.type).toBe(Sentinel);
    expect(mocks.resolveTenantFromHost).toHaveBeenCalledTimes(1);
    const [host, env] = mocks.resolveTenantFromHost.mock.calls[0];
    expect(host).toBe("ebatt.ai");
    expect(env.DB).toBe(DB_SENTINEL);
    expect(env.AI_CACHE).toBe(KV_SENTINEL);
    expect(mocks.getSession).toHaveBeenCalledWith(SESSION_COOKIE, { DB: DB_SENTINEL }, RESOLVED_TENANT);
  });

  it("should redirect a super_admin session of another tenant to login, as a missing session", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockImplementation(sessionOf(OTHER_TENANT, "super_admin"));
    await expect(Page()).rejects.toThrow(`NEXT_REDIRECT: ${login}`);
    expect(mocks.redirectCalls).toEqual([login]);
  });

  it("should filter by the tenant the host resolves to, not a constant", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.host = "ebatt.ethospower.ai";
    mocks.resolveTenantFromHost.mockResolvedValue({ id: OTHER_TENANT });
    mocks.getSession.mockImplementation(sessionOf(RESOLVED_TENANT, "super_admin"));
    await expect(Page()).rejects.toThrow(`NEXT_REDIRECT: ${login}`);
    expect(mocks.resolveTenantFromHost.mock.calls[0][0]).toBe("ebatt.ethospower.ai");
    expect(mocks.getSession.mock.calls[0][2]).toBe(OTHER_TENANT);
  });

  it("should pass a missing Host header to the resolver as null", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.host = undefined;
    mocks.getSession.mockImplementation(sessionOf(RESOLVED_TENANT, admits[0]));
    await Page();
    expect(mocks.resolveTenantFromHost.mock.calls[0][0]).toBeNull();
  });

  it("should not resolve the tenant when no session cookie is present", async () => {
    await expect(Page()).rejects.toThrow(`NEXT_REDIRECT: ${login}`);
    expect(mocks.resolveTenantFromHost).not.toHaveBeenCalled();
  });

  it("should not resolve the tenant when the D1 binding is missing", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    setCloudflareEnv({});
    await expect(Page()).rejects.toThrow(/DB binding missing/);
    expect(mocks.resolveTenantFromHost).not.toHaveBeenCalled();
  });
});

describe("EBATT-657 /admin-atlas-7 — operator-org gate (D2/A7)", () => {
  const NOT_OPERATOR = { ...OPERATOR_ACTOR, isOperatorStaff: false };

  it("should 404 a super_admin outside the operator organisation", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockResolvedValue({
      user: { id: "page-user-1", role: "super_admin" },
      session: {},
      tenantId: "t",
    });
    mocks.loadActorContext.mockResolvedValue(NOT_OPERATOR);
    await expect(AtlasReviewPage()).rejects.toThrow(NOT_FOUND_DIGEST);
  });

  it("should admit an operator super_admin and read the actor with the page's DB, user and tenant", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockResolvedValue({
      user: { id: "page-user-1", role: "super_admin" },
      session: {},
      tenantId: "t",
    });
    const element = await AtlasReviewPage();
    expect(element.type).toBe(AtlasReviewClientMock);
    expect(mocks.loadActorContext).toHaveBeenCalledWith(
      DB_SENTINEL,
      "page-user-1",
      RESOLVED_TENANT,
    );
  });

  it("should 404 an operator admin who is not a super_admin (A7)", async () => {
    mocks.cookieValue = SESSION_COOKIE;
    mocks.getSession.mockResolvedValue({
      user: { id: "page-user-1", role: "admin" },
      session: {},
      tenantId: "t",
    });
    await expect(AtlasReviewPage()).rejects.toThrow(NOT_FOUND_DIGEST);
  });
});

describe.each([
  { name: "/admin-13", load: adminMetadata, title: "Admin Dashboard | eBatt.ai", description: "User management and administration." },
  { name: "/admin-atlas-7", load: atlasMetadata, title: "Atlas Review | eBatt.ai", description: "Super-admin review queue for Atlas manufacturers under review." },
])("EBATT-995 Sprint 5 $name generateMetadata", ({ load, title, description }) => {
  it("should keep today's title/description and declare noindex, nofollow with no canonical", async () => {
    const metadata = await load();
    expect(metadata.title).toBe(title);
    expect(metadata.description).toBe(description);
    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
  });
});
