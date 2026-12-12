/**
 * Vendor portal — listings dashboard server wrapper (EBATT-228b Sprint 2).
 * Auth-gates via ebatt_mfr_session cookie → resolves manufacturerId →
 * server-side prefetches listings + services + lead count (no REST hop).
 *
 * force-dynamic avoids opennextjs-cloudflare CDN caching of auth-gated pages.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { D1Database } from "@/lib/cloudflare-types";
import {
  getManufacturerSession,
  MFR_SESSION_CONFIG,
} from "@/lib/manufacturer-auth/session";
import { listListings } from "@/lib/vendor-listings/listings-queries";
import {
  countLeadsForVendor,
  listLeadSummariesForVendor,
  listServices,
} from "@/lib/vendor-listings/services-queries";
import ListingsClient from "./ListingsClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "My Listings | eBatt.ai",
  description: "Manage your vendor listings and services.",
  robots: { index: false, follow: false },
};

export default async function ManufacturerListingsPage(): Promise<React.ReactElement> {
  const cookieStore = await cookies();
  const sessionCookie = cookieStore.get(MFR_SESSION_CONFIG.COOKIE_NAME);
  if (!sessionCookie?.value) redirect("/manufacturer/login");

  const cfCtx = (globalThis as Record<symbol, Record<string, unknown>>)[
    Symbol.for("__cloudflare-context__")
  ];
  const db = (cfCtx?.env as { DB?: D1Database } | undefined)?.DB;
  if (!db) throw new Error("DB binding missing — server context is not CloudFlare Workers");

  const session = await getManufacturerSession(sessionCookie.value, { DB: db });
  if (!session) redirect("/manufacturer/login");

  const manufacturerId = session.user.manufacturerId;
  const [initialListings, initialServices, initialLeads] = await Promise.all([
    listListings(db, manufacturerId, { limit: 50 }),
    listServices(db, manufacturerId, { availableOnly: false, limit: 50 }),
    listLeadSummariesForVendor(db, manufacturerId, 50, 0),
  ]);

  return (
    <ListingsClient
      manufacturerId={manufacturerId}
      initialListings={initialListings}
      initialServices={initialServices}
      initialLeads={initialLeads}
    />
  );
}
