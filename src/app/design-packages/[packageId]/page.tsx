/**
 * Design package detail — server wrapper (EBATT-211 Phase 1).
 * Auth-gates via ebatt_session cookie → resolves userId via getSession() →
 * verifies ownership via getPackageOwnerUserId() → hands mapped package + items
 * to the client component.
 *
 * force-dynamic avoids opennextjs-cloudflare CDN 1-year caching of auth-gated pages.
 * Non-owner access returns notFound() (404) — no information leak.
 */
import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import type { D1Database } from "@/lib/cloudflare-types";
import { getSession } from "@/lib/auth/session";
import { SESSION_CONFIG } from "@/lib/auth/types";
import {
  getPackageById,
  getPackageItems,
  getPackageOwnerUserId,
} from "@/lib/design-package/package-queries";
import { pageMetadata } from "@/lib/seo/metadata";
import DesignPackageDetailClient from "./DesignPackageDetailClient";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  return pageMetadata({
    title: "Design Package | eBatt.ai",
    description:
      "Design document package detail — download and refresh generated reports.",
    index: false,
  });
}

export default async function DesignPackageDetailPage(props: {
  params: Promise<{ packageId: string }>;
}): Promise<React.ReactElement> {
  const { packageId } = await props.params;

  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(SESSION_CONFIG.COOKIE_NAME);
  if (!sessionCookie?.value) {
    redirect(
      `/auth/login?returnTo=%2Fdesign-packages%2F${encodeURIComponent(packageId)}`,
    );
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
    redirect(
      `/auth/login?returnTo=%2Fdesign-packages%2F${encodeURIComponent(packageId)}`,
    );
  }

  const ownerId = await getPackageOwnerUserId(db, packageId);
  if (!ownerId || ownerId !== authResult.user.id) {
    notFound();
  }

  const pkg = await getPackageById(db, packageId);
  if (!pkg) {
    notFound();
  }
  const items = await getPackageItems(db, packageId);

  return <DesignPackageDetailClient package={pkg} items={items} />;
}
