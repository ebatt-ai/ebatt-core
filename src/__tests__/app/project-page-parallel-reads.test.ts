/**
 * EBATT-498 Sprint 2 — `/projects/[id]` reads the project-scoped queries in ONE
 * round instead of one by one (seven then, eight since EBATT-719 Sprint 1).
 *
 * WHY THIS EXISTS. `src/app/projects/[id]/page.tsx` used to `await` the seven
 * mutually-independent D1 reads one after another, each wrapped in its own
 * `try/catch` fallback. Collapsing them into a single `Promise.all` is a pure
 * scheduling change, so nothing user-visible should move — which is exactly why
 * it needs a test that can see scheduling. T1 is that test.
 *
 * T1 is an ORDERING assertion, not a timing one: it drives the page with eight
 * never-settling deferreds and asserts all eight were invoked after a single
 * macrotask turn. There is no wall-clock threshold anywhere in this file, so it
 * cannot flake on a slow or fast machine. T2–T4 pin that each read kept its own
 * fallback, T5 that a `getPackagesByProject` rejection still propagates (the
 * unchanged 500 semantics), and T7 that nothing was hoisted above the ownership
 * gate.
 *
 * Node environment, no `@vitest-environment` pragma — the page is an async
 * server component, and with `esbuild.jsx: "automatic"` its return compiles to a
 * plain React element object that can be asserted on directly. Idiom copied from
 * `src/__tests__/expert/reply-page-gate.test.ts`.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const CLOUDFLARE_CONTEXT = Symbol.for("__cloudflare-context__");
const PROJECT_ID = "498e0000-0000-4000-8000-000000000001";
const USER_ID = "498e0000-0000-4000-8000-000000000002";
const TENANT_ID = "498e0000-0000-4000-8000-000000000003";
const SESSION_ID = "498e0000-0000-4000-8000-000000000004";

/** The eight project-scoped reads this sprint parallelises. */
const QUERY_NAMES = [
  "getPackagesByProject",
  "getQuotesByProject",
  "getDocumentsByProjectForCard",
  "getUpgradablePackageItems",
  "isWithinRegenerationWindow",
  "getCreditBalance",
  "getMostRecentExpertRequestForProject",
  "getSelectedBatteryReviewStatus",
] as const;
type QueryName = (typeof QUERY_NAMES)[number];

/**
 * Hoisted so the `vi.mock` factories below (vitest lifts them above the imports)
 * can close over them without a TDZ error.
 */
const mocks = vi.hoisted(() => ({
  cookieValue: "e2e-session" as string | undefined,
  redirectCalls: [] as string[],
  notFoundCalls: 0,
  getSession: vi.fn(),
  getProjectContext: vi.fn(),
  loadActorContext: vi.fn(),
  getPackagesByProject: vi.fn(),
  getQuotesByProject: vi.fn(),
  getDocumentsByProjectForCard: vi.fn(),
  getUpgradablePackageItems: vi.fn(),
  isWithinRegenerationWindow: vi.fn(),
  getCreditBalance: vi.fn(),
  getMostRecentExpertRequestForProject: vi.fn(),
  getSelectedBatteryReviewStatus: vi.fn(),
}));

/**
 * Both stubs THROW, and that is load-bearing. The real `redirect()` and
 * `notFound()` never return — they throw a digest-carrying error the framework
 * catches. A stub that merely recorded the call would let the page run on past
 * the gate at `page.tsx:65-67` with `project === null`, fire all seven queries
 * anyway, and make T6 fail for the wrong reason while looking like a genuine
 * regression. Same reasoning as `reply-page-gate.test.ts:41-47`.
 */
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
    mocks.redirectCalls.push(url);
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

vi.mock("server-only", () => ({}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (_name: string) =>
      mocks.cookieValue === undefined ? undefined : { value: mocks.cookieValue },
  }),
}));

vi.mock("@/lib/auth/session", () => ({
  getSession: (...args: unknown[]) => mocks.getSession(...args),
}));
vi.mock("@/lib/project-context/queries", () => ({
  getProjectContext: (...args: unknown[]) => mocks.getProjectContext(...args),
}));
vi.mock("@/lib/orgs/actor-context", () => ({
  loadActorContext: (...args: unknown[]) => mocks.loadActorContext(...args),
}));
vi.mock("@/lib/design-package/package-queries", () => ({
  getPackagesByProject: (...args: unknown[]) => mocks.getPackagesByProject(...args),
}));
vi.mock("@/lib/quotes/queries", () => ({
  getQuotesByProject: (...args: unknown[]) => mocks.getQuotesByProject(...args),
}));
vi.mock("@/lib/doc-register/queries", () => ({
  getDocumentsByProjectForCard: (...args: unknown[]) =>
    mocks.getDocumentsByProjectForCard(...args),
}));
vi.mock("@/lib/packages/queries", () => ({
  getUpgradablePackageItems: (...args: unknown[]) =>
    mocks.getUpgradablePackageItems(...args),
  isWithinRegenerationWindow: (...args: unknown[]) =>
    mocks.isWithinRegenerationWindow(...args),
}));
vi.mock("@/lib/credits/manager", () => ({
  getCreditBalance: (...args: unknown[]) => mocks.getCreditBalance(...args),
}));
vi.mock("@/lib/expert/queries", () => ({
  getMostRecentExpertRequestForProject: (...args: unknown[]) =>
    mocks.getMostRecentExpertRequestForProject(...args),
}));
vi.mock("@/lib/batteries/review-status-lookup", () => ({
  getSelectedBatteryReviewStatus: (...args: unknown[]) =>
    mocks.getSelectedBatteryReviewStatus(...args),
}));

/**
 * Never load the real client component: it is `"use client"` and pulls in the
 * whole eight-card tree. The page's returned element carries the props, so the
 * marker only has to exist.
 */
vi.mock("@/app/projects/[id]/ProjectPageClient", () => ({
  default: function ProjectPageClientMock(): null {
    return null;
  },
}));

// EBATT-895 Sprint 3: the page now imports the server-only brand module for generateMetadata.
vi.mock("@/lib/tenant/brand", () => ({
  getRequestTenantBrand: async () => ({
    tenantId: "ebatt",
    displayName: "eBatt.ai",
    productName: null,
    logoUrl: null,
    primaryColorHex: null,
  }),
  brandPageMetadata: (page: unknown) => page,
}));

import ProjectPage from "@/app/projects/[id]/page";
import { projectScope } from "@/lib/data/project-scope";
import type { ActorContext } from "@/lib/orgs/actor-context";

/** Only the fields `page.tsx:59-64` reads. */
const SESSION = {
  user: { id: USER_ID, email: "ebatt-498@ebatt.ai", role: "user" },
  session: { id: SESSION_ID },
  tenantId: TENANT_ID,
};
const ACTOR: ActorContext = {
  org: { id: "org_kereru", slug: "kereru", kind: "business", name: "Kereru Power" },
  membershipRole: "member",
  projectAccess: "team",
  canSeeCost: false,
  capabilities: [],
  isOperatorStaff: false,
};
const ACTOR_SCOPE = projectScope({ userId: USER_ID, actor: ACTOR });
const PROJECT = {
  id: PROJECT_ID,
  name: "EBATT-498 fixture project",
  selectedBattery: { batteryId: "812" },
};
let DB_PLACEHOLDER: unknown;
const PACKAGE = { id: "pkg-1", project_context_id: PROJECT_ID };
const QUOTE = { id: "quote-1" };
const DOC = { id: "doc-1" };
const EXPERT_REQUEST = { id: "expert-1", status: "answered" };

/** The props `page.tsx:155-165` hands to `ProjectPageClient`. */
interface ClientProps {
  project: unknown;
  packages: unknown[];
  quotes: unknown[];
  documents: unknown[];
  upgradableCount: number;
  regenerationWindow: { within: boolean; daysRemaining: number };
  creditsRemaining: number | null;
  expertRequest: unknown;
  batteryReviewStatus: string | null;
}

function callPage(): Promise<unknown> {
  return ProjectPage({
    params: Promise.resolve({ id: PROJECT_ID }),
  }) as Promise<unknown>;
}

async function renderProps(): Promise<ClientProps> {
  const element = (await callPage()) as { props: ClientProps };
  return element.props;
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Happy-path resolutions for all eight reads; individual cases override. */
function stubQueriesHappyPath(): void {
  mocks.getPackagesByProject.mockResolvedValue([PACKAGE]);
  mocks.getQuotesByProject.mockResolvedValue([QUOTE]);
  mocks.getDocumentsByProjectForCard.mockResolvedValue([DOC]);
  mocks.getUpgradablePackageItems.mockResolvedValue([{ id: "d1" }, { id: "d2" }]);
  mocks.isWithinRegenerationWindow.mockResolvedValue({ within: true, daysRemaining: 5 });
  mocks.getCreditBalance.mockResolvedValue({ total_credits: 42 });
  mocks.getMostRecentExpertRequestForProject.mockResolvedValue(EXPERT_REQUEST);
  mocks.getSelectedBatteryReviewStatus.mockResolvedValue("unreviewed");
}

beforeEach(() => {
  mocks.cookieValue = "e2e-session";
  mocks.redirectCalls.length = 0;
  mocks.notFoundCalls = 0;
  for (const name of [
    "getSession",
    "getProjectContext",
    "loadActorContext",
    ...QUERY_NAMES,
  ] as const) {
    mocks[name].mockReset();
  }
  mocks.getSession.mockResolvedValue(SESSION);
  mocks.getProjectContext.mockResolvedValue(PROJECT);
  mocks.loadActorContext.mockResolvedValue(ACTOR);
  stubQueriesHappyPath();
  // page.tsx:51-57 throws unless the Workers context exposes a DB binding.
  DB_PLACEHOLDER = {};
  (globalThis as unknown as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT] = {
    env: { DB: DB_PLACEHOLDER },
  };
});

afterEach(() => {
  // Delete rather than leave installed: the symbol is global and would leak a
  // fake Workers context into every other test file in the run.
  delete (globalThis as unknown as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT];
});

describe("EBATT-498 Sprint 2 — project page parallel reads", () => {
  it("T1: issues all eight project-scoped reads in one round", async () => {
    const invocations: QueryName[] = [];
    const settled = new Set<QueryName>();
    const gates = new Map<QueryName, Deferred<unknown>>();

    for (const name of QUERY_NAMES) {
      const gate = deferred<unknown>();
      gates.set(name, gate);
      void gate.promise.then(() => settled.add(name));
      mocks[name].mockImplementation(() => {
        invocations.push(name);
        return gate.promise;
      });
    }

    const pending = callPage();
    // A macrotask boundary drains the ENTIRE microtask queue, including the four
    // pre-gate awaits (params, cookies(), getSession, getProjectContext), all of
    // which are backed by already-resolved mocks. No wall-clock threshold is
    // involved, so this assertion cannot flake.
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect([...invocations].sort()).toEqual([...QUERY_NAMES].sort());
    expect([...settled]).toEqual([]);

    // Release the deferreds so the page settles and no pending promise leaks
    // into the next case.
    gates.get("getPackagesByProject")!.resolve([PACKAGE]);
    gates.get("getQuotesByProject")!.resolve([QUOTE]);
    gates.get("getDocumentsByProjectForCard")!.resolve([DOC]);
    gates.get("getUpgradablePackageItems")!.resolve([]);
    gates.get("isWithinRegenerationWindow")!.resolve({ within: false, daysRemaining: 0 });
    gates.get("getCreditBalance")!.resolve({ total_credits: 1 });
    gates.get("getMostRecentExpertRequestForProject")!.resolve(null);
    gates.get("getSelectedBatteryReviewStatus")!.resolve("unreviewed");
    await pending;
  });

  it("T2: a getQuotesByProject rejection degrades to [] without touching the other seven", async () => {
    mocks.getQuotesByProject.mockRejectedValue(new Error("quotes D1 unavailable"));

    const props = await renderProps();

    expect(props.quotes).toEqual([]);
    expect(props.packages).toEqual([PACKAGE]);
    expect(props.documents).toEqual([DOC]);
    expect(props.upgradableCount).toBe(2);
    expect(props.regenerationWindow).toEqual({ within: true, daysRemaining: 5 });
    expect(props.creditsRemaining).toBe(42);
    expect(props.expertRequest).toEqual(EXPERT_REQUEST);
  });

  it("T3: three simultaneous rejections each degrade to their own fallback", async () => {
    mocks.getDocumentsByProjectForCard.mockRejectedValue(new Error("docs down"));
    mocks.getUpgradablePackageItems.mockRejectedValue(new Error("upgrades down"));
    mocks.getMostRecentExpertRequestForProject.mockRejectedValue(new Error("expert down"));

    const props = await renderProps();

    expect(props.documents).toEqual([]);
    expect(props.upgradableCount).toBe(0);
    expect(props.expertRequest).toBeNull();
    expect(props.quotes).toEqual([QUOTE]);
    expect(props.packages).toEqual([PACKAGE]);
  });

  it("T4: EBATT-BUGFIX-357 — a known 0 balance stays 0; error and null both mean unknown", async () => {
    mocks.getCreditBalance.mockResolvedValue({ total_credits: 0 });
    expect((await renderProps()).creditsRemaining).toBe(0);

    mocks.getCreditBalance.mockRejectedValue(new Error("credits D1 unavailable"));
    expect((await renderProps()).creditsRemaining).toBeNull();

    mocks.getCreditBalance.mockResolvedValue(null);
    expect((await renderProps()).creditsRemaining).toBeNull();
  });

  it("T5: a getPackagesByProject rejection still fails the render (unchanged 500 semantics)", async () => {
    mocks.getPackagesByProject.mockRejectedValue(new Error("packages D1 unavailable"));

    await expect(callPage()).rejects.toThrow("packages D1 unavailable");
  });

  it("T6: the gate loads the ActorContext and reads the org scope", async () => {
    await renderProps();
    expect(mocks.loadActorContext).toHaveBeenCalledTimes(1);
    expect(mocks.loadActorContext).toHaveBeenCalledWith(DB_PLACEHOLDER, USER_ID, TENANT_ID, SESSION_ID);
    expect(mocks.getProjectContext).toHaveBeenCalledWith(DB_PLACEHOLDER, PROJECT_ID, ACTOR_SCOPE);
  });

  it("T7: no project-scoped read runs when the ownership gate denies", async () => {
    mocks.getProjectContext.mockResolvedValue(null);

    await expect(callPage()).rejects.toMatchObject({ digest: "NEXT_NOT_FOUND" });

    expect(mocks.notFoundCalls).toBe(1);
    for (const name of QUERY_NAMES) {
      expect(mocks[name], `${name} must not run for a non-owner`).not.toHaveBeenCalled();
    }
  });

  it("T8: the quotes card read reuses the loader's scope, not the bare user id", async () => {
    await renderProps();

    expect(mocks.getQuotesByProject).toHaveBeenCalledTimes(1);
    expect(mocks.getQuotesByProject).toHaveBeenCalledWith(
      DB_PLACEHOLDER,
      PROJECT_ID,
      ACTOR_SCOPE,
    );
    expect(mocks.getQuotesByProject.mock.calls[0][2]).toBe(
      mocks.getProjectContext.mock.calls[0][2],
    );
  });

  it("T9: the battery review status is read once for the project's tenant and selected battery", async () => {
    await renderProps();

    expect(mocks.getSelectedBatteryReviewStatus).toHaveBeenCalledTimes(1);
    expect(mocks.getSelectedBatteryReviewStatus).toHaveBeenCalledWith(
      { DB: DB_PLACEHOLDER },
      TENANT_ID,
      "812",
    );
  });

  it("T10: a rejecting battery review read degrades to no line without failing the page", async () => {
    mocks.getSelectedBatteryReviewStatus.mockRejectedValue(new Error("batteries D1 unavailable"));

    const props = await renderProps();

    expect(props.batteryReviewStatus).toBeNull();
    expect(props.packages).toEqual([PACKAGE]);
    expect(props.quotes).toEqual([QUOTE]);
    expect(props.documents).toEqual([DOC]);
    expect(props.expertRequest).toEqual(EXPERT_REQUEST);
  });
});
