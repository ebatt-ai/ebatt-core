/**
 * H2 Zones page — server component wrapper.
 * force-dynamic ensures no CDN caching (critical for auth-gated content).
 *
 * EBATT-255 Sprint 2: when LEGACY_2D_REDIRECTS_ENABLED flips true (post §9
 * parity gate), this route param-maps to /design-studio?panel=safety, preserving
 * incoming params. Ships false this release — users see the deprecation banner
 * rendered by H2ZonesClient and the page still renders normally.
 */
import { redirect } from "next/navigation";
import H2ZonesClient from "./H2ZonesClient";
import { LEGACY_2D_REDIRECTS_ENABLED } from "@/lib/config";
import { buildRedirectQuery } from "@/lib/routing/legacy-redirect";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "H2 Zone Visualization | eBatt.ai",
  description: "Visualize hydrogen concentration zones in battery rooms per EN 50272-2.",
};

export default async function H2ZonesPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.ReactElement> {
  if (LEGACY_2D_REDIRECTS_ENABLED) {
    const qs = buildRedirectQuery(await props.searchParams, undefined, "safety");
    redirect(`/design-studio${qs}`);
  }
  return <H2ZonesClient />;
}
