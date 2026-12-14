/**
 * Admin dashboard page — server component wrapper.
 * EBATT-566 (#1291): gated server-side before the shell renders. No ebatt_session
 * cookie, or one getSession() cannot resolve → login with returnTo. A role below
 * "admin" → notFound(), so the surface is not disclosed. "admin" is the threshold
 * GET /api/v1/admin/users applies (route.ts:42), via the same requireRole().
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
import { requireRole } from "@/lib/api/authorization";
import { resolveTenantFromHost } from "@/lib/api/tenant";
import { pageMetadata } from "@/lib/seo/metadata";
import AdminDashboardClient from "./AdminDashboardClient";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Admin Dashboard | eBatt.ai",
    description: "User management and administration.",
    index: false,
  });
}

const LOGIN_REDIRECT = "/auth/login?returnTo=%2Fadmin-13";

export default async function AdminPage(): Promise<React.ReactElement> {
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

  if (!requireRole({ role: authResult.user.role }, "admin").authorized) {
    notFound();
  }

  return <AdminDashboardClient />;
}
