/**
 * Expert Reply detail — server wrapper (EBATT-269 Sprint 3).
 * Auth-gates via ebatt_session cookie → resolves session via getSession() →
 * redirects non-experts. Mirror of src/app/expert-queue/page.tsx.
 *
 * The expert identity ({name, role}) for the EXPERT_ADVICE PDF footer is NOT in
 * the /api/v1/expert-queue list response, so it is resolved here from
 * authResult.user and passed down as a prop. The client component fetches the
 * claimed request from the list GET and submits the reply via the Sprint-2
 * useSubmitExpertReply hook (which renders the PDF client-side).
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
import ExpertReplyClient from "./ExpertReplyClient";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Expert Reply | eBatt.ai",
    description: "Compose and submit an expert reply.",
    index: false,
  });
}

export default async function ExpertReplyPage(props: {
  params: Promise<{ id: string }>;
}): Promise<React.ReactElement> {
  const { id } = await props.params;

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

  // EBATT-287 allowlist parity (EBATT-355 Sprint 4): expert OR super_admin —
  // matching src/app/expert-queue/page.tsx:47, requireExpertOrSuperAdmin() on
  // both /api/v1/expert-queue routes, and canSeeExpertQueue in
  // src/components/layout/CosmicHeader.tsx. `admin` stays DENIED: this is an
  // allowlist, not a hierarchy minimum (authorization.ts:139-141).
  if (!isExpertQueueRole(authResult.user.role)) {
    redirect("/");
  }

  const { user } = authResult;
  const expertName =
    [user.first_name, user.last_name].filter(Boolean).join(" ").trim() ||
    user.email;

  return (
    <ExpertReplyClient
      requestId={id}
      expert={{ name: expertName, role: user.role }}
    />
  );
}
