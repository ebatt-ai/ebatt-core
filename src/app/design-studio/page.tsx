/**
 * Design Studio — the consolidated 3D battery room design surface (EBATT-255).
 * Server component wrapper around the studio client. force-dynamic ensures no
 * CDN caching (critical for auth-gated content).
 *
 * Deep links: ?view=plan opens the orthographic plan camera (legacy /room-layout),
 * ?panel=safety pre-selects the Safety sidebar tab (legacy /h2-zones),
 * ?panel=drawings focuses the Outputs/Drawings area once a layout exists (EBATT-322 S3).
 *
 * The Equipment rack segment is gated here, on the server, by the rectifier_module
 * rows the site shows (site view, EBATT-688); the gate fails closed.
 */
import type { Metadata } from "next";
import { headers } from "next/headers";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { resolveTenantFromHost, tenantCatalogScope } from "@/lib/api/tenant";
import { listComponents } from "@/lib/components/queries";
import { listComponentsQuerySchema } from "@/lib/components/schemas";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { pageMetadata } from "@/lib/seo/metadata";
import { getRequestTenantBrand } from "@/lib/tenant/brand";
import RoomLayout3DClient from "../room-layout-3d/RoomLayout3DClient";

export const dynamic = "force-dynamic";

// DSC-PW-S1 (EBATT-585): "Design Studio | <product name>" for a branded tenant; eBatt title unchanged.
// EBATT-995 (A2): public and indexable; its canonical is the answering origin plus /design-studio.
export async function generateMetadata(): Promise<Metadata> {
  const brand = await getRequestTenantBrand();
  return {
    ...(await pageMetadata({ path: "/design-studio" })),
    title: `Design Studio | ${brand.productName ?? "eBatt.ai"}`,
    description:
      "3D battery room design studio — arrangement optimization, hydrogen safety, ventilation, and engineering drawings.",
  };
}

/** DSC-P4-S3 (EBATT-599) launch gate: the Equipment segment renders iff the request's tenant sees
 *  ≥ 1 rectifier_module row of any review status, the exact filter of
 *  GET /api/v1/components?type=rectifier_module (its schema supplies the defaults). Fails closed and
 *  logged: no bindings, a lookup error or a D1 error hide the segment and never fail the page. */
async function equipmentModeAvailable(): Promise<boolean> {
  // Outside the try: during prerender headers() throws Next's dynamic-usage signal, which must propagate.
  const host = (await headers()).get("host");
  try {
    const env = getCloudflareEnv<{ DB?: D1Database; AI_CACHE?: KVNamespace }>();
    if (!env?.DB) return false; // `next dev`: no bindings
    const tenant = await resolveTenantFromHost(host, { DB: env.DB, AI_CACHE: env.AI_CACHE });
    const q = listComponentsQuerySchema.parse({ type: "rectifier_module" });
    const rows = await listComponents(
      env.DB, tenant.id,
      { type: q.type, sector: q.sector, reviewStatus: q.review_status, series: q.series },
      tenantCatalogScope(tenant), "site",
    );
    return rows.length > 0;
  } catch (error) {
    console.error(JSON.stringify({
      event: "equipment_mode_gate_failed",
      error: error instanceof Error ? error.message : String(error),
    }));
    return false;
  }
}

// Next.js 15 App Router passes searchParams to server components as a Promise.
export default async function DesignStudioPage(props: {
  searchParams: Promise<{ view?: string; panel?: string }>;
}): Promise<React.ReactElement> {
  const sp = await props.searchParams;
  const initialView = sp.view === "plan" ? "plan" : undefined;
  const initialPanel =
    sp.panel === "safety" ? "safety" : sp.panel === "drawings" ? "drawings" : undefined;
  const equipmentModeEnabled = await equipmentModeAvailable();
  return (
    <RoomLayout3DClient
      initialView={initialView}
      initialPanel={initialPanel}
      equipmentModeEnabled={equipmentModeEnabled}
    />
  );
}
