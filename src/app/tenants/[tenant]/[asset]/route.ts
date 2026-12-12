/**
 * EBATT-960: a tenant's logo, icon and web-app manifest are operator data in R2
 * (LOGO_STORAGE, keys `tenants/<tenant>/<asset>`), served at the unchanged public paths.
 * Unknown tenants and asset names, and missing objects, are 404. A missing binding or a failed
 * R2 read is 503, never a 500 (A8). Every response carries a sandboxing CSP and nosniff.
 */
import type { NextRequest } from "next/server";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import type { R2Bucket } from "@/lib/cloudflare-types";

export const dynamic = "force-dynamic";

interface Env { LOGO_STORAGE?: R2Bucket }
interface RouteParams { params: Promise<{ tenant: string; asset: string }> }

const TENANT_ID = /^[a-z0-9][a-z0-9-]{0,62}$/;
const ASSET_TYPES: ReadonlyMap<string, string> = new Map([
  ["logo.svg", "image/svg+xml"],
  ["icon.svg", "image/svg+xml"],
  ["manifest.json", "application/manifest+json"],
]);
const HARDENING: Record<string, string> = {
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
};

export async function GET(_request: NextRequest, { params }: RouteParams): Promise<Response> {
  const { tenant, asset } = await params;
  const contentType = ASSET_TYPES.get(asset);
  if (!TENANT_ID.test(tenant) || contentType === undefined) return notFound();

  const bucket = getCloudflareEnv<Env>()?.LOGO_STORAGE;
  if (!bucket) return new Response(null, { status: 503, headers: HARDENING });

  try {
    const object = await bucket.get(`tenants/${tenant}/${asset}`);
    if (object === null) return notFound();
    return new Response(object.body, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=300, must-revalidate",
        ...HARDENING,
      },
    });
  } catch (error) {
    console.error(JSON.stringify({
      event: "tenant_asset_read_failed",
      tenant,
      asset,
      errorName: error instanceof Error ? error.name : "unknown",
    }));
    return new Response(null, { status: 503, headers: HARDENING });
  }
}

function notFound(): Response {
  return new Response(null, { status: 404, headers: HARDENING });
}
