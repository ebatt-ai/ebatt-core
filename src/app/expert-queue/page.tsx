/**
 * Expert Queue server wrapper (EBATT-225 Sprint 4).
 * Auth-gates via ebatt_session cookie → resolves session via getSession() →
 * redirects callers who are not `expert` or `super_admin` (EBATT-287 widening;
 * allowlist, not a hierarchy minimum). The client component fetches
 * /api/v1/expert-queue on mount (mirror of CreditsPageClient pattern).
 *
 * force-dynamic avoids opennextjs-cloudflare CDN 1-year caching of auth-gated pages.
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { D1Database } from "@/lib/cloudflare-types";
import { getSession } from "@/lib/auth/session";
import { SESSION_CONFIG } from "@/lib/auth/types";
import { isExpertQueueRole } from "@/lib/api/authorization";
import { pageMetadata } from "@/lib/seo/metadata";
import ExpertQueueClient from "./ExpertQueueClient";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Expert Queue | eBatt.ai",
    description: "Consultant dashboard.",
    index: false,
  });
}

export default async function ExpertQueuePage(): Promise<React.ReactElement> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_CONFIG.COOKIE_NAME);
  if (!sessionCookie?.value) {
    redirect("/auth/login?returnTo=%2Fexpert-queue");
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
    redirect("/auth/login?returnTo=%2Fexpert-queue");
  }

  // EBATT-287: allowlist (expert OR super_admin), not a hierarchy minimum —
  // admin stays denied even though it outranks expert in ROLE_HIERARCHY.
  if (!isExpertQueueRole(authResult.user.role)) {
    redirect("/");
  }

  return <ExpertQueueClient />;
}
