/**
 * Legacy 3D Room Layout route — redirects to /design-studio (EBATT-255 Sprint 1).
 * Query params (projectId, intent, …) are preserved verbatim so existing bookmarks
 * and AI auto-invoke deep links keep working. force-dynamic so the redirect is never
 * statically cached.
 */
import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

/** Preserve query params: drops empties, takes the first of array values. */
function toQueryString(
  sp: Record<string, string | string[] | undefined>,
): string {
  const params = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    if (typeof v === "string") params.set(k, v);
    else if (Array.isArray(v) && v[0] != null) params.set(k, v[0]);
  }
  const s = params.toString();
  return s ? `?${s}` : "";
}

export default async function RoomLayout3DPage(props: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}): Promise<never> {
  const qs = toQueryString(await props.searchParams);
  redirect(`/design-studio${qs}`);
}
