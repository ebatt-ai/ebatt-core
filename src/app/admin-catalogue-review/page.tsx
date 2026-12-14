/**
 * EBATT-714 Sprint 4 (spec §4.6): the catalogue review console (server wrapper). Gated
 * server-side: no session or one getSession() cannot resolve → login with returnTo; a caller
 * below "admin" or an admin outside the operator organisation → notFound(), as the queue API
 * gates (§4.5). getSession() is tenant-filtered by the Host header. force-dynamic, no CDN cache.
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
import CatalogueReviewClient from "./CatalogueReviewClient";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Catalogue Review | eBatt.ai",
    description: "Operator review queue for the catalogue registry.",
    index: false,
  });
}

const LOGIN_REDIRECT = "/auth/login?returnTo=%2Fadmin-catalogue-review";

export default async function CatalogueReviewPage(): Promise<React.ReactElement> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_CONFIG.COOKIE_NAME);
  if (!sessionCookie?.value) { redirect(LOGIN_REDIRECT); }

  const env = getCloudflareEnv<{ DB?: D1Database; AI_CACHE?: KVNamespace }>();
  const db = env?.DB;
  if (!db) {
    throw new Error("DB binding missing — server context is not CloudFlare Workers");
  }

  const tenant = await resolveTenantFromHost((await headers()).get("host"), { DB: db, AI_CACHE: env?.AI_CACHE });
  const authResult = await getSession(sessionCookie.value, { DB: db }, tenant.id);
  if (!authResult) { redirect(LOGIN_REDIRECT); }

  const platformContext = {
    role: authResult.user.role,
    actor: await loadActorContext(db, authResult.user.id, tenant.id),
  };
  if (!requirePlatformRole(platformContext, "admin").authorized) { notFound(); }

  return <CatalogueReviewClient />;
}
