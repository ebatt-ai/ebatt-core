/**
 * EBATT-534 Sprint 3 — the `/projects/[id]` sign-in and ownership gate runs in
 * the segment layout (`src/app/projects/[id]/layout.tsx`) through the shared
 * loader `load-owned-project.ts`, so a later `loading.tsx` cannot stream a 200
 * ahead of the 404 / 307 (#1138).
 *
 * `cache()` from `react` is a passthrough in vitest: the resolver loads React's
 * client build (`react.development.js:893-897`), not the `react-server` one. So
 * every case below calls the gate afresh. Request-level dedupe between the
 * layout and the page is a runtime property this suite does not cover.
 *
 * Node environment, no pragma. Mocks and throwing navigation stubs copied from
 * `project-page-parallel-reads.test.ts:47-98`, trimmed to the modules the
 * loader imports.
 */
import { createElement } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const CLOUDFLARE_CONTEXT = Symbol.for("__cloudflare-context__");
const PROJECT_ID = "534e0000-0000-4000-8000-000000000003";
const USER_ID = "534e0000-0000-4000-8000-000000000004";
const TENANT_ID = "534e0000-0000-4000-8000-000000000005";
const SESSION_ID = "534e0000-0000-4000-8000-000000000006";
const REDIRECT_DIGEST = `NEXT_REDIRECT;replace;/auth/login?returnTo=%2Fprojects%2F${PROJECT_ID};307;`;

const mocks = vi.hoisted(() => ({
  cookieValue: "e2e-session" as string | undefined,
  notFoundCalls: 0,
  getSession: vi.fn(),
  getProjectContext: vi.fn(),
  loadActorContext: vi.fn(),
}));

/** Both stubs THROW, like the real ones — see parallel-reads test :62-68. */
vi.mock("next/navigation", () => ({
  redirect: (url: string): never => {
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

import ProjectLayout from "@/app/projects/[id]/layout";
import { loadOwnedProject } from "@/app/projects/[id]/load-owned-project";
import { projectScope } from "@/lib/data/project-scope";
import type { ActorContext } from "@/lib/orgs/actor-context";

/** Named so G4/G5 can assert the binding is passed through by identity. */
const DB = {};
const SESSION = {
  user: { id: USER_ID, email: "ebatt-534@ebatt.ai", role: "user" },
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
const PROJECT = { id: PROJECT_ID, name: "EBATT-534 fixture project" };
const CHILD = createElement("span", null, "child");

function callLayout(): Promise<unknown> {
  return ProjectLayout({
    children: CHILD,
    params: Promise.resolve({ id: PROJECT_ID }),
  }) as Promise<unknown>;
}

beforeEach(() => {
  mocks.cookieValue = "e2e-session";
  mocks.notFoundCalls = 0;
  mocks.getSession.mockReset().mockResolvedValue(SESSION);
  mocks.getProjectContext.mockReset().mockResolvedValue(PROJECT);
  mocks.loadActorContext.mockReset().mockResolvedValue(ACTOR);
  (globalThis as unknown as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT] = {
    env: { DB },
  };
});

afterEach(() => {
  // The symbol is global; leaving it would leak a fake Workers context.
  delete (globalThis as unknown as Record<symbol, unknown>)[CLOUDFLARE_CONTEXT];
});

describe("EBATT-534 Sprint 3 — /projects/[id] gate runs in the segment layout", () => {
  it("G1: redirects a request with no session cookie to login before reading the session", async () => {
    mocks.cookieValue = undefined;
    await expect(callLayout()).rejects.toMatchObject({ digest: REDIRECT_DIGEST });
    expect(mocks.getSession).not.toHaveBeenCalled();
  });

  it("G2: redirects to login when the session cookie resolves to no session", async () => {
    mocks.getSession.mockResolvedValue(null);
    await expect(callLayout()).rejects.toMatchObject({ digest: REDIRECT_DIGEST });
    expect(mocks.getProjectContext).not.toHaveBeenCalled();
  });

  it("G3: answers not-found when the project is missing or owned by another user", async () => {
    mocks.getProjectContext.mockResolvedValue(null);
    await expect(callLayout()).rejects.toMatchObject({ digest: "NEXT_NOT_FOUND" });
    expect(mocks.notFoundCalls).toBe(1);
  });

  it("G4: renders the page children unchanged for the owner", async () => {
    const element = (await callLayout()) as { props: { children: unknown } };
    expect(element.props.children).toBe(CHILD);
    expect(mocks.getProjectContext).toHaveBeenCalledWith(DB, PROJECT_ID, ACTOR_SCOPE);
  });

  it("G5: hands the page the DB binding, session, project and scope for the owner", async () => {
    const owned = await loadOwnedProject(PROJECT_ID);
    expect(owned).toEqual({
      db: DB,
      authResult: SESSION,
      project: PROJECT,
      scope: ACTOR_SCOPE,
    });
    expect(owned.db).toBe(DB);
  });

  it("G9: returns the same scope object it passed to the ownership read", async () => {
    const owned = await loadOwnedProject(PROJECT_ID);
    expect(owned.scope).toEqual(ACTOR_SCOPE);
    expect(owned.scope).toBe(mocks.getProjectContext.mock.calls[0][2]);
  });

  it("G6: loads the ActorContext with the session tenant and id, then reads the org scope", async () => {
    await loadOwnedProject(PROJECT_ID);
    expect(mocks.loadActorContext).toHaveBeenCalledTimes(1);
    expect(mocks.loadActorContext).toHaveBeenCalledWith(DB, USER_ID, TENANT_ID, SESSION_ID);
    expect(mocks.getProjectContext).toHaveBeenCalledWith(DB, PROJECT_ID, ACTOR_SCOPE);
  });

  it("G7: an actor-context rejection propagates and never reads the project", async () => {
    mocks.loadActorContext.mockRejectedValue(new Error("actor D1 unavailable"));
    await expect(callLayout()).rejects.toThrow("actor D1 unavailable");
    expect(mocks.getProjectContext).not.toHaveBeenCalled();
  });

  it("G8: a project the acting org cannot see still answers not-found", async () => {
    mocks.getProjectContext.mockResolvedValue(null);
    await expect(callLayout()).rejects.toMatchObject({ digest: "NEXT_NOT_FOUND" });
    expect(mocks.notFoundCalls).toBe(1);
  });
});
