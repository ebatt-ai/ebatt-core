/**
 * EBATT-242 Sprint 3 — Atlas review admin page (server wrapper).
 * EBATT-566 (#1291): gated server-side before the shell renders. No ebatt_session
 * cookie, or one getSession() cannot resolve → login with returnTo. A role below
 * "super_admin" → notFound(), so the surface is not disclosed. "super_admin" is
 * the threshold GET /api/v1/admin/atlas/review applies
 * (src/app/api/v1/admin/atlas/review/route.ts:49). EBATT-657 (D2/A7): the gate
 * is `requirePlatformRole` against the session user plus
 * `loadActorContext(db, user.id, tenant.id)`, mirroring
 * src/lib/api/auth-middleware.ts:174 — the old role-only gate let a super_admin
 * outside the operator organisation render the shell, so a non-member now gets
 * notFound() exactly as a role below the threshold does.
 * EBATT-584 (#1301): getSession() is filtered by the tenant the Host header
 * resolves to, as authenticateRequest filters the API (auth-middleware.ts:109),
 * so a session of another tenant gets the login redirect a missing one gets.
 * force-dynamic ensures no CDN caching (critical for auth-gated content).
 */
import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { getSession } from "@/lib/auth/session";
import { SESSION_CONFIG } from "@/lib/auth/types";
import { requirePlatformRole } from "@/lib/api/authorization";
import { loadActorContext } from "@/lib/orgs/actor-context";
import { resolveTenantFromHost } from "@/lib/api/tenant";
import { pageMetadata } from "@/lib/seo/metadata";
import AtlasReviewClient from "./AtlasReviewClient";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Atlas Review | eBatt.ai",
    description: "Super-admin review queue for Atlas manufacturers under review.",
    index: false,
  });
}

const LOGIN_REDIRECT = "/auth/login?returnTo=%2Fadmin-atlas-7";

export default async function AtlasReviewPage(): Promise<React.ReactElement> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_CONFIG.COOKIE_NAME);
  if (!sessionCookie?.value) {
    redirect(LOGIN_REDIRECT);
  }

  const env = getCloudflareEnv<{ DB?: D1Database; AI_CACHE?: KVNamespace }>();
  const db = env?.DB;
  if (!db) {
    throw new Error("DB binding missing — server context is not CloudFlare Workers");
  }

  const tenant = await resolveTenantFromHost((await headers()).get("host"), {
    DB: db,
    AI_CACHE: env?.AI_CACHE,
  });
  const authResult = await getSession(sessionCookie.value, { DB: db }, tenant.id);
  if (!authResult) {
    redirect(LOGIN_REDIRECT);
  }

  // D2 / ADR-044 rule 3: the page fronts a super_admin-floor API, so it reads the same
  // operator-org fact the API guard reads. A caller who is not operator staff gets
  // notFound(), exactly as one below the role threshold does.
  const platformContext = {
    role: authResult.user.role,
    actor: await loadActorContext(db, authResult.user.id, tenant.id),
  };
  if (!requirePlatformRole(platformContext, "super_admin").authorized) {
    notFound();
  }

  return <AtlasReviewClient />;
}
