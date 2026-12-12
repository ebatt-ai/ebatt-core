/**
 * EBATT-534 Sprint 3 — the /projects/[id] sign-in and ownership gate.
 *
 * Called by BOTH ./layout.tsx and ./page.tsx. The layout call decides the
 * response: a segment layout renders OUTSIDE that segment's loading.tsx
 * boundary, so the redirect() / notFound() below is thrown before anything
 * streams and is sent as a real 307 / 404 (#1138). The page call gets the same
 * result without a second D1 round: React cache() memoises per server request,
 * and the layout and page render in one request.
 *
 * Moved unchanged from page.tsx:45-67 at 2f99f8d6 (EBATT-211 Phase 2).
 *
 * EBATT-673: the ownership read is org-scoped (the acting org's visible projects), matching the
 * /api/v1/projects routes; the page's other reads stay creator-scoped.
 * EBATT-681: the ownership read and the quotes card read are org-scoped; the page's other reads
 * stay creator-scoped.
 */
import { cache } from "react";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { D1Database } from "@/lib/cloudflare-types";
import { getSession } from "@/lib/auth/session";
import { SESSION_CONFIG } from "@/lib/auth/types";
import { getProjectContext } from "@/lib/project-context/queries";
import { loadActorContext } from "@/lib/orgs/actor-context";
import { projectScope, type ProjectScope } from "@/lib/data/project-scope";
import type { ProjectContext } from "@/lib/project-context/types";

/** getSession's non-null result (src/lib/auth/session.ts:66-70). */
type SessionResult = NonNullable<Awaited<ReturnType<typeof getSession>>>;

/** What the gate hands the page once the caller is signed in and the acting org can see the project. */
export interface OwnedProject {
  db: D1Database;
  authResult: SessionResult;
  project: ProjectContext;
  /** The scope the gate used; page reads that must agree with the gate reuse it. */
  scope: ProjectScope;
}

/**
 * Throws NEXT_REDIRECT (no cookie / no session) or NEXT_NOT_FOUND (not visible
 * to the acting org, or missing). Memoised per server request by React cache().
 */
export const loadOwnedProject = cache(async (id: string): Promise<OwnedProject> => {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_CONFIG.COOKIE_NAME);
  if (!sessionCookie?.value) {
    redirect(`/auth/login?returnTo=%2Fprojects%2F${encodeURIComponent(id)}`);
  }

  const cfCtx = (globalThis as Record<symbol, Record<string, unknown>>)[
    Symbol.for("__cloudflare-context__")
  ];
  const db = (cfCtx?.env as { DB?: D1Database } | undefined)?.DB;
  if (!db) {
    throw new Error("DB binding missing — server context is not CloudFlare Workers");
  }

  const authResult = await getSession(sessionCookie.value, { DB: db });
  if (!authResult) {
    redirect(`/auth/login?returnTo=%2Fprojects%2F${encodeURIComponent(id)}`);
  }

  // EBATT-673: the gate is org-scoped like the API. loadActorContext fails closed; the page
  // renders its error boundary rather than silently falling back to the creator rule.
  const actor = await loadActorContext(
    db,
    authResult.user.id,
    authResult.tenantId,
    authResult.session.id,
  );
  const scope = projectScope({ userId: authResult.user.id, actor });
  const project = await getProjectContext(db, id, scope);
  if (!project) {
    notFound();
  }

  return { db, authResult, project, scope };
});
