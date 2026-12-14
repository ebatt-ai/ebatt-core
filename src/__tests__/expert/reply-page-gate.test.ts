/**
 * EBATT-355 Sprint 4 — role gate matrix for the expert reply DETAIL page
 * (`src/app/expert-queue/[id]/page.tsx`).
 *
 * WHY THIS EXISTS. Three of the four gates on the expert surface implement the
 * EBATT-287 allowlist "expert OR super_admin, and explicitly NOT admin":
 * `src/app/expert-queue/page.tsx:47`, `requireExpertOrSuperAdmin()` on both
 * `/api/v1/expert-queue` routes, and `canSeeExpertQueue` in `CosmicHeader`. The
 * detail page did not — it gated on `role !== "expert"`, so a `super_admin` who
 * could see the nav entry, load the queue and claim a request was silently
 * bounced to `/` on opening it. This suite pins all four gates to one matrix.
 *
 * HOW IT WORKS. `page.tsx` is an App Router **server component** — an async
 * function returning JSX. With `esbuild.jsx: "automatic"` (vitest.config.ts:23-25)
 * that return compiles to a plain React element object, so the page can be
 * invoked directly and asserted on `.type` / `.props` with nothing rendered and
 * `environment: "node"` untouched. Four module mocks + the Workers context symbol
 * are what make the call reachable; see each `vi.mock` below.
 *
 * NOTE: this is the first test in the repo to execute an App Router server
 * component under vitest (the prior closest, `h2-zones-page.test.ts`, only
 * `readFileSync`s the source). The pattern is reusable for other gated pages.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { UserRole } from "@/lib/auth/types";

const CLOUDFLARE_CONTEXT = Symbol.for("__cloudflare-context__");
const LOGIN_REDIRECT = "/auth/login?returnTo=%2Fexpert-queue";
const REQUEST_ID = "355e0000-0000-4000-8000-000000000001";

/**
 * Hoisted so the `vi.mock` factories below (which vitest lifts above the
 * imports) can close over them without a TDZ error.
 */
const mocks = vi.hoisted(() => ({
  redirectCalls: [] as string[],
  /** `undefined` models "no ebatt_session cookie present" (case 5). */
  cookieValue: undefined as string | undefined,
  getSession: vi.fn(),
}));

/**
 * The real `redirect()` NEVER returns — it throws a NEXT_REDIRECT error that the
 * framework catches. A stub that merely records the call would let the page run
 * on past the gate and reach the JSX return, which would make every denied case
 * silently "pass". Throwing is what makes the denial observable.
 */
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirectCalls.push(url);
    const err = new Error(`NEXT_REDIRECT: ${url}`) as Error & { digest?: string };
    err.digest = `NEXT_REDIRECT;replace;${url};307;`;
    throw err;
  },
}));

vi.mock("server-only", () => ({}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (_name: string) =>
      mocks.cookieValue === undefined ? undefined : { value: mocks.cookieValue },
  }),
  headers: vi.fn(),
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: (...args: unknown[]) => mocks.getSession(...args),
}));

/**
 * Never load the real client component: it is `"use client"` and pulls in the
 * reply/PDF hook tree. The mock stands in as the "page rendered" sentinel.
 */
vi.mock("@/app/expert-queue/[id]/ExpertReplyClient", () => ({
  default: function ExpertReplyClientMock(): null {
    return null;
  },
}));

import ExpertReplyPage, { generateMetadata } from "@/app/expert-queue/[id]/page";

/** Minimal `getSession()` return shape — only `.user.role` and the name fields
 *  are read by the page (`page.tsx:52-59`). */
function sessionFor(role: UserRole): { user: Record<string, unknown> } {
  return {
    user: {
      id: "355e0000-0000-4000-8000-000000000002",
      email: "gate-matrix@ebatt.ai",
      first_name: "Gate",
      last_name: "Matrix",
      role,
    },
  };
}

function callPage(): Promise<unknown> {
  return ExpertReplyPage({ params: Promise.resolve({ id: REQUEST_ID }) }) as Promise<unknown>;
}

/** Asserts the page bounced via `redirect(target)` rather than returning JSX. */
async function expectRedirectTo(target: string): Promise<void> {
  await expect(callPage()).rejects.toMatchObject({
    digest: expect.stringContaining("NEXT_REDIRECT"),
  });
  expect(mocks.redirectCalls.at(-1)).toBe(target);
}

beforeEach(() => {
  mocks.redirectCalls.length = 0;
  mocks.cookieValue = "e2e-session";
  mocks.getSession.mockReset();
  // page.tsx:43-45 throws unless the Workers context exposes a DB binding.
  (globalThis as unknown as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT] = {
    env: { DB: {} },
  };
});

afterEach(() => {
  // Delete rather than leave installed: the symbol is global and would leak
  // a fake Workers context into every other test file in the run.
  delete (globalThis as unknown as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT];
});

describe("expert reply detail page — EBATT-287 role allowlist", () => {
  it("case 1: allows role 'expert' and renders the reply client", async () => {
    mocks.getSession.mockResolvedValue(sessionFor("expert"));

    const result = (await callPage()) as {
      props: { requestId: string; expert: { name: string; role: UserRole } };
    };

    expect(mocks.redirectCalls).toEqual([]);
    expect(result.props.requestId).toBe(REQUEST_ID);
    expect(result.props.expert.role).toBe("expert");
    expect(result.props.expert.name).toBe("Gate Matrix");
  });

  it("case 2: allows role 'super_admin' (the EBATT-355 Sprint 4 regression)", async () => {
    mocks.getSession.mockResolvedValue(sessionFor("super_admin"));

    const result = (await callPage()) as {
      props: { requestId: string; expert: { role: UserRole } };
    };

    expect(mocks.redirectCalls).toEqual([]);
    expect(result.props.requestId).toBe(REQUEST_ID);
    expect(result.props.expert.role).toBe("super_admin");
  });

  it("case 3: denies role 'admin' — allowlist, not a hierarchy minimum", async () => {
    mocks.getSession.mockResolvedValue(sessionFor("admin"));

    await expectRedirectTo("/");
  });

  it.each<UserRole>(["user", "recipient"])(
    "case 4: denies role '%s'",
    async (role) => {
      mocks.getSession.mockResolvedValue(sessionFor(role));

      await expectRedirectTo("/");
    },
  );

  it("case 5: redirects to login when no session cookie is present", async () => {
    mocks.cookieValue = undefined;

    await expectRedirectTo(LOGIN_REDIRECT);
    // The gate short-circuits before any DB work.
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("case 5b: redirects to login when the cookie resolves to no session", async () => {
    mocks.getSession.mockResolvedValue(null);

    await expectRedirectTo(LOGIN_REDIRECT);
    expect(mocks.getSession).toHaveBeenCalledOnce();
  });

  it("case 6: declares noindex/nofollow, no canonical, and the unchanged title (EBATT-995)", async () => {
    const metadata = await generateMetadata();

    expect(metadata.robots).toEqual({ index: false, follow: false });
    expect(metadata.alternates).toBeUndefined();
    expect(metadata.title).toBe("Expert Reply | eBatt.ai");
    expect(metadata.description).toBe("Compose and submit an expert reply.");
  });
});
