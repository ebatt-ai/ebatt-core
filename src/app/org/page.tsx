/**
 * Organisation administration page — server wrapper (EBATT-669 Sprint 6).
 * force-dynamic avoids opennextjs-cloudflare CDN caching of an auth-gated page.
 * The cookie presence check is a UX shortcut only — authorisation is enforced by
 * /api/v1/orgs/current/members and /api/v1/orgs/current/invitations.
 */
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import OrgMembersClient from "@/components/orgs/OrgMembersClient";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Organisation | eBatt.ai",
  description: "Members and invitations of your organisation.",
};

export default async function OrgPage(): Promise<React.ReactElement> {
  const cookieStore = await cookies();
  if (!cookieStore.get("ebatt_session")) {
    redirect("/auth/login?returnTo=%2Forg");
  }
  return <OrgMembersClient />;
}
