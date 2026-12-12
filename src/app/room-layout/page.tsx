/**
 * Room Layout page — server component wrapper.
 * force-dynamic ensures no CDN caching (critical for auth-gated content).
 *
 * EBATT-255 Sprint 2: when LEGACY_2D_REDIRECTS_ENABLED flips true (post §9
 * parity gate), this route param-maps to /design-studio?view=plan, preserving
 * incoming params. Ships false this release — users see the deprecation banner
 * rendered by RoomLayoutClient and the page still renders normally.
 */
import { redirect } from "next/navigation";
import RoomLayoutClient from "./RoomLayoutClient";
import { LEGACY_2D_REDIRECTS_ENABLED } from "@/lib/config";
import { buildRedirectQuery } from "@/lib/routing/legacy-redirect";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Room Layout Designer | eBatt.ai",
  description: "Design battery room layouts with IEEE 484 and NEC 480 compliant clearances.",
};

export default async function RoomLayoutPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<React.ReactElement> {
  if (LEGACY_2D_REDIRECTS_ENABLED) {
    const qs = buildRedirectQuery(await props.searchParams, "plan", undefined);
    redirect(`/design-studio${qs}`);
  }
  return <RoomLayoutClient />;
}
