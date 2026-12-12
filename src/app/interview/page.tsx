/**
 * The `/interview` page (EBATT-716 Sprint 3, SPEC §4.5). Server component: it resolves the request
 * tenant from the Host header and renders the client entry states on the home site only.
 *
 * A partner tenant host answers 404 rather than its own copy of a home-site page; the host gate is
 * the shipped admin-13 pattern, and `notFound()` discloses nothing. The page reads no session and
 * imports no bank, tag, consent, feedback, AI or comms module, so its server HTML cannot carry a
 * question text (SPEC §7; leg RA-716h asserts it). It is `noindex` and deliberately absent from the
 * sitemap: it is reached from an invitation email, not from search.
 *
 * This page calls neither admin guard function, so the admin-route census does not count it; its
 * comments must not spell the platform-role guard followed by a paren, because that census reads
 * comments too (src/__tests__/admin-route-census.test.ts:17-21).
 */
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import type { D1Database, KVNamespace } from "@/lib/cloudflare-types";
import { getCloudflareEnv } from "@/lib/cloudflare-env";
import { DEFAULT_TENANT_ID, resolveTenantFromHost } from "@/lib/api/tenant";
import InterviewClient from "@/components/interview/InterviewClient";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Interview | eBatt.ai",
  robots: { index: false, follow: false },
};

export default async function InterviewPage(): Promise<React.ReactElement> {
  const env = getCloudflareEnv<{ DB?: D1Database; AI_CACHE?: KVNamespace }>();
  const db = env?.DB;
  if (!db) {
    throw new Error("DB binding missing — server context is not CloudFlare Workers");
  }
  const tenant = await resolveTenantFromHost((await headers()).get("host"), {
    DB: db,
    AI_CACHE: env?.AI_CACHE,
  });
  if (tenant.id !== DEFAULT_TENANT_ID) notFound();
  return (
    <div className="interview-surface">
      <InterviewClient />
    </div>
  );
}
